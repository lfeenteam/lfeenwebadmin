import { Component, DestroyRef, ElementRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { A11yModule } from '@angular/cdk/a11y';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MatMenuModule } from '@angular/material/menu';
import { ToastrService } from 'ngx-toastr';
// The admin's localized calendar (Arabic months and weekdays, RTL), as in the dashboard's period filter.
import { SingleDateCalendarComponent } from '../../../../pages-d3/all-bookings/components/single-date-calendar/single-date-calendar.component';
import { Subscription } from 'rxjs';
import { map } from 'rxjs/operators';
import { hasPermission } from 'src/app/guards/page-access';
import { LoginService } from '../../../../services/login/login.service';
import { RIDE_PRICING_RULES, RidePricingOption, RidePricingRule, RidePricingRuleCreate, RidePricingRuleState } from '../../interfaces/ride-pricing.model';
import { RIDE_PRICING_LOCAL_DATA, RidePricingApi } from '../../services/ride-pricing.service';
import { RidePricingErrorTarget, parseRidePricingError } from '../../utils/ride-pricing-errors';
import { fareHalalas, halalasToRiyals, riyalsToHalalas, ruleState, sortRules, startOf } from '../../utils/ride-pricing-normalize';
import { RideRiyalComponent } from '../../components/ride-riyal.component';

type PageStatus = 'loading' | 'ready' | 'unavailable' | 'forbidden' | 'error';
type AmountField = 'base' | 'perKm' | 'perMinute' | 'minimum';
type ListFilter = 'all' | 'priced' | 'unpriced';
type FormError = Exclude<RidePricingErrorTarget, 'unavailable' | 'forbidden'>;

interface FormState {
  zone: string;
  category: string;
  base: string;
  perKm: string;
  perMinute: string;
  minimum: string;
  when: 'now' | 'later';
  /** "yyyy-MM-ddTHH:mm" from the calendar + time menu, read as Riyadh time. */
  at: string;
}

const AMOUNTS: AmountField[] = ['base', 'perKm', 'perMinute', 'minimum'];
const RIYADH_OFFSET_MS = 3 * 3600_000;

/**
 * TAS-3596: Lfeen Ride trip prices (sidebar key ride-pricing). For the chosen zone: each
 * category's current version (with an example trip's price and any version waiting to start), then
 * the chosen category's history, newest first, each amount compared with the version before. A new
 * version is added from a side panel with a live preview of the price; versions are never edited or
 * deleted. RidePricing.View opens the page; RidePricing.Manage adds versions.
 */
@Component({
  selector: 'app-ride-pricing',
  standalone: true,
  imports: [A11yModule, TranslateModule, TablerIconsModule, MatMenuModule, SingleDateCalendarComponent, RideRiyalComponent],
  templateUrl: './ride-pricing.component.html',
  styleUrl: './ride-pricing.component.scss',
})
export class RidePricingComponent implements OnInit {
  private api = inject(RidePricingApi);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly localData = RIDE_PRICING_LOCAL_DATA;
  readonly amounts = AMOUNTS;
  readonly exampleTrip = { km: RIDE_PRICING_RULES.exampleKm, min: RIDE_PRICING_RULES.exampleMinutes };

  readonly status = signal<PageStatus>('loading');
  readonly rules = signal<RidePricingRule[]>([]);
  readonly zoneOptions = signal<RidePricingOption[]>([]);
  readonly categoryOptions = signal<RidePricingOption[]>([]);
  readonly now = signal(Date.now());

  private readonly urlParams = toSignal(this.route.queryParamMap);
  /** The page language as a signal, so texts worked out in computed() (dates, change lines) follow a language change. */
  private readonly lang = toSignal(this.translate.onLangChange.pipe(map((e) => e.lang)), { initialValue: this.translate.currentLang });
  /** The row's "open" arrow by language (points left in Arabic, right in English); see the trips list. */
  readonly forwardIcon = computed(() => (this.lang() === 'en' ? 'chevron-right' : 'chevron-left'));

  readonly canManage = computed(() => this.localData || hasPermission(this.login.permissions(), 'RidePricing.Manage'));

  /** Zones: those with names, plus any code found only in the versions. */
  readonly zones = computed(() => mergeOptions(this.zoneOptions(), this.rules().map((r) => r.zoneCode)));
  /**
   * Every category of the platform (categories apply in every zone), so one with no prices here
   * shows as "not priced": riders can't book it in this zone until it has prices. A category
   * stopped from the zones page is left out unless it still has versions in this zone.
   */
  readonly categories = computed(() => {
    const priced = new Set(this.rules().map((r) => r.categoryKey));
    const named = this.categoryOptions().filter((c) => c.isActive !== false || priced.has(c.code));
    return mergeOptions(named, [...priced]);
  });

  /** The zone in the URL, else the first one. */
  readonly zone = computed(() => {
    const wanted = this.urlParams()?.get('zone');
    const list = this.zones();
    return list.find((z) => z.code === wanted)?.code ?? list[0]?.code ?? '';
  });

  /** A zone's versions are on their way (the list dims meanwhile). */
  readonly rulesLoading = signal(false);

  readonly category = computed(() => {
    const wanted = this.urlParams()?.get('category');
    const list = this.categories();
    return list.find((c) => c.code === wanted)?.code ?? list[0]?.code ?? '';
  });

  /** The list's example trip (the − / + steppers); every row's price follows it. */
  readonly tripKm = signal(RIDE_PRICING_RULES.exampleKm);
  readonly tripMin = signal(RIDE_PRICING_RULES.exampleMinutes);
  /** The list's filter: every category, only priced ones, or only those without prices. */
  readonly show = signal<ListFilter>('all');
  readonly listFilters: ListFilter[] = ['all', 'priced', 'unpriced'];

  /** The category whose side panel is open (?category=); null = closed. */
  readonly panelCode = computed(() => this.urlParams()?.get('category') ?? null);

  /** The chosen zone's categories: current version, next scheduled one, and the example trip's price. */
  readonly currentRows = computed(() => {
    const zone = this.zone();
    const now = this.now();
    const km = this.tripKm();
    const min = this.tripMin();
    return this.categories().map((c) => {
      const versions = this.rules().filter((r) => r.zoneCode === zone && r.categoryKey === c.code);
      const current = versions.find((r) => ruleState(r, now) === 'current') ?? null;
      const next = sortRules(versions.filter((r) => ruleState(r, now) === 'scheduled')).pop() ?? null;
      return {
        option: c,
        current,
        next,
        example: current ? fareHalalas(current, km, min) : null,
        kind: (!current ? 'none' : next ? 'next' : 'live') as 'none' | 'next' | 'live',
        on: c.code === this.panelCode(),
      };
    });
  });

  readonly visibleRows = computed(() => {
    const show = this.show();
    return this.currentRows().filter((r) => (show === 'priced' ? !!r.current : show === 'unpriced' ? !r.current : true));
  });

  readonly filterCounts = computed(() => {
    const rows = this.currentRows();
    const priced = rows.filter((r) => r.current).length;
    return { all: rows.length, priced, unpriced: rows.length - priced } as Record<ListFilter, number>;
  });

  /** The summary over the list: priced categories, scheduled changes (and the nearest), the last edit. */
  readonly summary = computed(() => {
    this.lang();
    const rows = this.currentRows();
    const scheduled = rows.filter((r) => r.next).map((r) => r.next!);
    const nearest = scheduled.sort((a, b) => startOf(a) - startOf(b))[0] ?? null;
    const zoneRules = this.rules().filter((r) => r.zoneCode === this.zone());
    const last = [...zoneRules].sort((a, b) => Date.parse(b.createdAtUtc ?? '') - Date.parse(a.createdAtUtc ?? ''))[0] ?? null;
    return {
      priced: rows.filter((r) => r.current).length,
      total: rows.length,
      scheduled: scheduled.length,
      nearest: nearest ? this.shortDate(nearest.effectiveFromUtc) : null,
      lastDate: last ? this.shortDate(last.createdAtUtc) : null,
      lastBy: last?.createdBy ?? null,
    };
  });

  /** The open panel's category (a priced one only; an unpriced row offers "add prices" instead). */
  readonly panelRow = computed(() => this.currentRows().find((r) => r.option.code === this.panelCode() && !!r.current) ?? null);

  /** The panel's written breakdown of the example trip, and the scheduled change in words. */
  readonly panelCalc = computed(() => {
    this.lang();
    const row = this.panelRow();
    if (!row?.current) return null;
    const c = row.current;
    const km = this.tripKm();
    const min = this.tripMin();
    const raw = c.baseFareHalalas + c.perKmHalalas * km + c.perMinuteHalalas * min;
    const next = row.next;
    return {
      km,
      min,
      base: halalasToRiyals(c.baseFareHalalas),
      kmRate: halalasToRiyals(c.perKmHalalas),
      minRate: halalasToRiyals(c.perMinuteHalalas),
      kmPart: halalasToRiyals(Math.round(c.perKmHalalas * km)),
      minPart: halalasToRiyals(Math.round(c.perMinuteHalalas * min)),
      minimum: halalasToRiyals(c.minimumFareHalalas),
      total: halalasToRiyals(fareHalalas(c, km, min)),
      minApplied: raw < c.minimumFareHalalas,
      since: this.shortDate(c.effectiveFromUtc || c.createdAtUtc),
      next: next
        ? {
          date: this.shortDate(next.effectiveFromUtc),
          changes: this.changeText(AMOUNTS.map((field) => ({ field, from: halalasToRiyals(amountOf(c, field)), to: halalasToRiyals(amountOf(next, field)), delta: amountOf(next, field) - amountOf(c, field) })).filter((x) => x.delta !== 0)),
          total: halalasToRiyals(fareHalalas(next, km, min)),
        }
        : null,
    };
  });

  /** The chosen zone + category's versions, newest first, each compared with the one before it. */
  readonly history = computed(() => {
    this.lang();
    const now = this.now();
    const list = sortRules(this.rules().filter((r) => r.zoneCode === this.zone() && r.categoryKey === this.category()));
    return list.map((r, i) => {
      const prev = list[i + 1] ?? null;
      const cell = (h: number, p: number | null) => ({ value: halalasToRiyals(h), delta: p === null ? 0 : h - p });
      const cells = [
        cell(r.baseFareHalalas, prev?.baseFareHalalas ?? null),
        cell(r.perKmHalalas, prev?.perKmHalalas ?? null),
        cell(r.perMinuteHalalas, prev?.perMinuteHalalas ?? null),
        cell(r.minimumFareHalalas, prev?.minimumFareHalalas ?? null),
      ];
      const before = prev ? [prev.baseFareHalalas, prev.perKmHalalas, prev.perMinuteHalalas, prev.minimumFareHalalas] : null;
      return {
        rule: r,
        version: list.length - i,
        state: ruleState(r, now),
        cells,
        /** What this version changed (old → new). The first version changed nothing: its amounts are the ones above. */
        changes: before
          ? AMOUNTS
            .map((field, k) => ({ field, from: halalasToRiyals(before[k]), to: cells[k].value, delta: cells[k].delta }))
            .filter((c) => c.delta !== 0)
          : [],
        period: this.period(r, list[i - 1] ?? null, now),
      };
    });
  });

  // ── New version form ────────────────────────────────────────────────────────

  readonly drawerOpen = signal(false);
  readonly form = signal<FormState>(emptyForm());
  readonly touched = signal(false);
  readonly saving = signal(false);
  readonly formError = signal<{ target: FormError; key: string } | null>(null);
  readonly exampleKm = signal(String(RIDE_PRICING_RULES.exampleKm));
  readonly exampleMin = signal(String(RIDE_PRICING_RULES.exampleMinutes));

  /** The form's amounts in halalas (null = not a valid amount). */
  readonly parsed = computed(() => {
    const f = this.form();
    return {
      base: riyalsToHalalas(f.base),
      perKm: riyalsToHalalas(f.perKm),
      perMinute: riyalsToHalalas(f.perMinute),
      minimum: riyalsToHalalas(f.minimum),
    };
  });

  readonly fieldBad = computed(() => {
    const p = this.parsed();
    return {
      base: p.base === null,
      perKm: p.perKm === null,
      perMinute: p.perMinute === null,
      minimum: p.minimum === null || p.minimum <= 0,
    } as Record<AmountField, boolean>;
  });

  readonly amountsOk = computed(() => !Object.values(this.fieldBad()).some(Boolean));

  /** The version now running for the form's zone + category (what the new one is compared with). */
  readonly formCurrent = computed(() => {
    const f = this.form();
    return this.rules().find((r) => r.zoneCode === f.zone && r.categoryKey === f.category && ruleState(r, this.now()) === 'current') ?? null;
  });

  /** The start time as UTC ISO; null = now; '' = a bad or past "later" time. */
  readonly effectiveFromUtc = computed<string | null>(() => {
    const f = this.form();
    if (f.when === 'now') return null;
    const t = Date.parse(`${f.at}:00Z`);
    if (!f.at || Number.isNaN(t)) return '';
    const utc = t - RIYADH_OFFSET_MS;
    return utc > Date.now() ? new Date(utc).toISOString() : '';
  });

  /** The start's day and time, split for the calendar and the time menu (Riyadh time). */
  readonly atDay = computed(() => this.form().at.slice(0, 10));
  readonly atTime = computed(() => this.form().at.slice(11, 16));
  readonly todayRiyadh = computed(() => new Date(this.now() + RIYADH_OFFSET_MS).toISOString().slice(0, 10));

  /** Every hour of the day; on today, the hours already gone are off. */
  readonly times = computed(() => {
    const riyadhNow = new Date(this.now() + RIYADH_OFFSET_MS).toISOString();
    const today = this.atDay() === riyadhNow.slice(0, 10);
    const hourNow = Number(riyadhNow.slice(11, 13));
    return Array.from({ length: 24 }, (_, h) => ({ value: `${String(h).padStart(2, '0')}:00`, past: today && h <= hourNow }));
  });

  readonly preview = computed(() => {
    const km = Math.max(0, Number(this.exampleKm()) || 0);
    const minutes = Math.max(0, Number(this.exampleMin()) || 0);
    const p = this.parsed();
    const current = this.formCurrent();
    const ok = this.amountsOk();
    const next = ok ? { baseFareHalalas: p.base!, perKmHalalas: p.perKm!, perMinuteHalalas: p.perMinute!, minimumFareHalalas: p.minimum! } : null;
    const newPrice = next ? fareHalalas(next, km, minutes) : null;
    const oldPrice = current ? fareHalalas(current, km, minutes) : null;
    const raw = next ? next.baseFareHalalas + next.perKmHalalas * km + next.perMinuteHalalas * minutes : null;
    const diff = newPrice !== null && oldPrice !== null ? newPrice - oldPrice : null;
    return {
      km,
      minutes,
      base: next ? halalasToRiyals(next.baseFareHalalas) : '—',
      kmPart: next ? halalasToRiyals(Math.round(next.perKmHalalas * km)) : '—',
      minPart: next ? halalasToRiyals(Math.round(next.perMinuteHalalas * minutes)) : '—',
      kmRate: next ? halalasToRiyals(next.perKmHalalas) : '—',
      minRate: next ? halalasToRiyals(next.perMinuteHalalas) : '—',
      newPrice: halalasToRiyals(newPrice),
      oldPrice: halalasToRiyals(oldPrice),
      minimumApplied: !!next && raw !== null && raw < next.minimumFareHalalas,
      minimum: next ? halalasToRiyals(next.minimumFareHalalas) : '—',
      diff,
      diffText: diff === null ? '' : diff === 0 ? '' : `${diff > 0 ? '+' : '−'}${halalasToRiyals(Math.abs(diff))}`,
      pct: diff !== null && oldPrice ? `${diff > 0 ? '+' : '−'}${(Math.abs(diff / oldPrice) * 100).toFixed(1)}%` : '',
    };
  });

  readonly canSave = computed(() => {
    const f = this.form();
    return !this.saving() && this.amountsOk() && !!f.zone && !!f.category && this.effectiveFromUtc() !== '';
  });

  private returnFocus: HTMLElement | null = null;
  private panelReturnFocus: HTMLElement | null = null;
  /** True when the zones list couldn't be read, so every zone's versions were loaded at once. */
  private allZonesLoaded = false;
  private rulesSub: Subscription | null = null;
  private clock: ReturnType<typeof setInterval> | undefined;

  constructor() {
    this.destroyRef.onDestroy(() => clearInterval(this.clock));
  }

  ngOnInit(): void {
    this.load();
    // States (current / scheduled) move with time.
    this.clock = setInterval(() => this.now.set(Date.now()), 60_000);
  }

  /**
   * Zones and categories first, then the chosen zone's versions only (?zone=). Without the zones list
   * (no RideZones.View) the zones aren't known up front: every zone's versions load once instead,
   * and the zones come from them.
   */
  load(): void {
    this.status.set('loading');
    this.api
      .options()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (options) => {
          this.zoneOptions.set(options.zones);
          this.categoryOptions.set(options.categories);
          this.allZonesLoaded = !options.zones.length;
          this.loadRules(this.allZonesLoaded ? null : this.zone(), true);
        },
        error: (err) => this.showLoadError(err),
      });
  }

  /** A zone's versions from the relay (null = every zone). The first load sets the page state. */
  private loadRules(zone: string | null, first = false): void {
    this.rulesSub?.unsubscribe();
    this.rulesLoading.set(true);
    this.rulesSub = this.api
      .list(zone)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (rules) => {
          this.rulesLoading.set(false);
          this.rules.set(sortRules(rules));
          this.now.set(Date.now());
          this.status.set('ready');
        },
        error: (err) => {
          this.rulesLoading.set(false);
          if (first) {
            this.showLoadError(err);
            return;
          }
          const e = parseRidePricingError(err);
          if (e.target === 'unavailable' || e.target === 'forbidden') this.status.set(e.target);
          else this.toastr.error(this.translate.instant(e.messageKey));
        },
      });
  }

  private showLoadError(err: unknown): void {
    const e = parseRidePricingError(err);
    this.status.set(e.target === 'unavailable' ? 'unavailable' : e.target === 'forbidden' ? 'forbidden' : 'error');
  }

  /** A zone from the menu: its versions are asked of the relay again (fresh, and only that zone). */
  setZone(code: string): void {
    if (code === this.zone()) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { zone: code || null }, queryParamsHandling: 'merge', replaceUrl: true });
    if (!this.allZonesLoaded) this.loadRules(code);
  }

  setCategory(code: string): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { category: code || null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  // ── List & side panel ───────────────────────────────────────────────────────

  /** A row opens its side panel (kept in the URL as ?category=). */
  openPanel(code: string): void {
    this.panelReturnFocus = document.activeElement as HTMLElement | null;
    this.setCategory(code);
  }

  closePanel(): void {
    this.setCategory('');
    const el = this.panelReturnFocus;
    this.panelReturnFocus = null;
    if (el?.isConnected) queueMicrotask(() => el.focus());
  }

  /** "Edit prices" in the panel: the form opens over it, for that category. */
  editFromPanel(code: string): void {
    this.openNew(code);
  }

  setShow(show: ListFilter): void {
    this.show.set(show);
  }

  stepKm(delta: number): void {
    this.tripKm.update((v) => Math.min(RIDE_PRICING_RULES.tripKmMax, Math.max(1, v + delta)));
  }

  stepMin(delta: number): void {
    this.tripMin.update((v) => Math.min(RIDE_PRICING_RULES.tripMinMax, Math.max(5, v + delta)));
  }

  /** A version's changes in words: "Per km from 1.50 to 1.75 · Minimum from 14.00 to 15.00". */
  changeText(changes: { field: AmountField; from: string | null; to: string }[]): string {
    return changes
      .map((c) => this.translate.instant('d3.ride.pricing.panel.change', {
        field: this.translate.instant(`d3.ride.pricing.short.${c.field}`), from: c.from ?? '', to: c.to,
      }))
      .join(' · ');
  }

  /** "1 Dec 2026" / «1 ديسمبر 2026» (Riyadh). */
  shortDate(utc: string | null): string {
    const t = Date.parse(utc ?? '');
    if (Number.isNaN(t)) return '—';
    const lang = this.translate.currentLang === 'en' ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' }).format(new Date(t));
  }

  seatsText(o: RidePricingOption): string {
    return o.seats ? this.translate.instant('d3.ride.pricing.list.seats', { n: o.seats }) : o.code;
  }

  // ── Drawer ──────────────────────────────────────────────────────────────────

  openNew(category?: string): void {
    if (!this.canManage()) return;
    this.returnFocus = document.activeElement as HTMLElement | null;
    const zone = this.zone();
    const cat = category ?? this.category();
    this.form.set(this.prefill(zone, cat));
    this.touched.set(false);
    this.formError.set(null);
    this.exampleKm.set(String(RIDE_PRICING_RULES.exampleKm));
    this.exampleMin.set(String(RIDE_PRICING_RULES.exampleMinutes));
    this.drawerOpen.set(true);
  }

  closeNew(): void {
    if (this.saving()) return;
    this.drawerOpen.set(false);
    const el = this.returnFocus;
    this.returnFocus = null;
    if (el?.isConnected) queueMicrotask(() => el.focus());
  }

  /** Zone / category in the form: the amounts start from that pair's current version. */
  setFormScope(field: 'zone' | 'category', value: string): void {
    const f = this.form();
    const zone = field === 'zone' ? value : f.zone;
    const category = field === 'category' ? value : f.category;
    this.form.set({ ...this.prefill(zone, category), when: f.when, at: f.at });
    this.formError.set(null);
  }

  setAmount(field: AmountField, value: string): void {
    this.form.update((f) => ({ ...f, [field]: value }));
    if (this.formError()?.target === 'amounts') this.formError.set(null);
  }

  setWhen(when: 'now' | 'later'): void {
    this.form.update((f) => ({
      ...f,
      when,
      // "Later" starts tomorrow at midnight, Riyadh time.
      at: when === 'later' && !f.at ? new Date(Date.parse(new Date(Date.now() + RIYADH_OFFSET_MS).toISOString().slice(0, 10)) + 86_400_000).toISOString().slice(0, 16) : f.at,
    }));
    if (this.formError()?.target === 'effectiveFrom') this.formError.set(null);
  }

  setAt(value: string): void {
    this.form.update((f) => ({ ...f, at: value }));
    if (this.formError()?.target === 'effectiveFrom') this.formError.set(null);
  }

  /** A day from the calendar keeps the chosen time (midnight when none). */
  setAtDay(day: string): void {
    this.setAt(`${day}T${this.atTime() || '00:00'}`);
  }

  setAtTime(time: string): void {
    this.setAt(`${this.atDay() || this.todayRiyadh()}T${time}`);
  }

  /** "1 Jan 2027" / «1 يناير 2027» for a yyyy-MM-dd day. */
  dayLabel(day: string): string {
    const lang = this.translate.currentLang === 'en' ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  }

  /** The amount compared with the current version: "+0.25" / "−0.50" / ''. */
  delta(field: AmountField): string {
    const p = this.parsed()[field];
    const c = this.formCurrent();
    if (p === null || !c) return '';
    const before = { base: c.baseFareHalalas, perKm: c.perKmHalalas, perMinute: c.perMinuteHalalas, minimum: c.minimumFareHalalas }[field];
    const d = p - before;
    return d === 0 ? '' : `${d > 0 ? '+' : '−'}${halalasToRiyals(Math.abs(d))}`;
  }

  currentAmount(field: AmountField): string {
    const c = this.formCurrent();
    if (!c) return '';
    return halalasToRiyals({ base: c.baseFareHalalas, perKm: c.perKmHalalas, perMinute: c.perMinuteHalalas, minimum: c.minimumFareHalalas }[field]);
  }

  save(): void {
    this.touched.set(true);
    if (this.saving()) return;
    if (!this.amountsOk()) {
      this.formError.set({ target: 'amounts', key: 'd3.ride.pricing.errors.valueInvalid' });
      this.focusFirstBad();
      return;
    }
    const effectiveFromUtc = this.effectiveFromUtc();
    if (effectiveFromUtc === '') {
      this.formError.set({ target: 'effectiveFrom', key: 'd3.ride.pricing.errors.effectiveFromInvalid' });
      this.focusFirstBad();
      return;
    }
    const f = this.form();
    const p = this.parsed();
    const body: RidePricingRuleCreate = {
      zoneCode: f.zone,
      categoryKey: f.category,
      baseFareHalalas: p.base!,
      perKmHalalas: p.perKm!,
      perMinuteHalalas: p.perMinute!,
      minimumFareHalalas: p.minimum!,
      effectiveFromUtc,
    };
    this.saving.set(true);
    this.formError.set(null);
    this.api
      .create(body)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.saving.set(false);
          this.drawerOpen.set(false);
          this.toastr.success(
            this.translate.instant(effectiveFromUtc ? 'd3.ride.pricing.toast.scheduled' : 'd3.ride.pricing.toast.saved', {
              zone: this.optionName(this.zones(), f.zone),
              category: this.optionName(this.categories(), f.category),
            })
          );
          // Show the saved pair (one navigation: two in a row would lose the first).
          this.router.navigate([], {
            relativeTo: this.route, queryParams: { zone: f.zone, category: f.category }, queryParamsHandling: 'merge', replaceUrl: true,
          });
          this.reloadRules(f.zone);
        },
        error: (err) => {
          this.saving.set(false);
          const e = parseRidePricingError(err);
          if (e.target === 'unavailable' || e.target === 'forbidden') {
            if (e.target === 'unavailable') {
              this.drawerOpen.set(false);
              this.status.set('unavailable');
              return;
            }
            this.formError.set({ target: 'general', key: e.messageKey });
            return;
          }
          this.formError.set({ target: e.target, key: e.messageKey });
          this.focusFirstBad();
        },
      });
  }

  /** Esc closes the top layer: the form, then the side panel. */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.drawerOpen()) this.closeNew();
    else if (this.panelRow()) this.closePanel();
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  optionName(list: RidePricingOption[], code: string): string {
    const o = list.find((x) => x.code === code);
    if (!o) return code;
    return (this.translate.currentLang === 'en' ? o.nameEn || o.nameAr : o.nameAr || o.nameEn) || code;
  }

  /** The arrow points the way the text reads (old → new). */
  arrow(): string {
    return this.translate.currentLang === 'en' ? '→' : '←';
  }

  /** The current amount of a field, when the form's amount differs from it ('' otherwise). */
  wasAmount(field: AmountField): string {
    return this.delta(field) ? this.currentAmount(field) : '';
  }

  riyals(h: number | null | undefined): string {
    return halalasToRiyals(h);
  }

  deltaText(d: number): string {
    return d === 0 ? '' : `${d > 0 ? '↑' : '↓'} ${halalasToRiyals(Math.abs(d))}`;
  }

  stateLabel(state: RidePricingRuleState): string {
    return this.translate.instant(`d3.ride.pricing.state.${state}`);
  }

  date(utc: string | null): string {
    const t = Date.parse(utc ?? '');
    if (Number.isNaN(t)) return '—';
    const lang = this.translate.currentLang === 'en' ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'Asia/Riyadh' }).format(new Date(t));
  }

  // ── Internals ───────────────────────────────────────────────────────────────

  /** After a save: the saved zone's versions again (or every zone's, without the zones list). */
  private reloadRules(zone: string): void {
    this.loadRules(this.allZonesLoaded ? null : zone);
  }

  /** The form for a zone + category, starting from its current version's amounts. */
  private prefill(zone: string, category: string): FormState {
    const current = this.rules().find((r) => r.zoneCode === zone && r.categoryKey === category && ruleState(r, this.now()) === 'current');
    const v = (h: number | undefined) => (h === undefined ? '' : halalasToRiyals(h));
    return {
      ...emptyForm(),
      zone,
      category,
      base: v(current?.baseFareHalalas),
      perKm: v(current?.perKmHalalas),
      perMinute: v(current?.perMinuteHalalas),
      minimum: v(current?.minimumFareHalalas),
    };
  }

  /** "Since 1 Dec 2026" / "Starts 1 Jan 2027" / "1 Nov – 1 Dec 2026". */
  private period(r: RidePricingRule, newer: RidePricingRule | null, now: number): string {
    const start = this.date(new Date(startOf(r)).toISOString());
    const state = ruleState(r, now);
    if (state === 'scheduled') return this.translate.instant('d3.ride.pricing.period.starts', { date: start });
    if (state === 'current' || !newer) return this.translate.instant('d3.ride.pricing.period.since', { date: start });
    return this.translate.instant('d3.ride.pricing.period.between', { from: start, to: this.date(new Date(startOf(newer)).toISOString()) });
  }

  private focusFirstBad(): void {
    setTimeout(() => {
      const panel = this.host.nativeElement.querySelector<HTMLElement>('.rp-drawer');
      (panel?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? panel?.querySelector<HTMLElement>('.rd-alert'))?.focus();
    });
  }
}

/** One amount of a version, by its form field name (halalas). */
function amountOf(r: RidePricingRule, field: AmountField): number {
  return { base: r.baseFareHalalas, perKm: r.perKmHalalas, perMinute: r.perMinuteHalalas, minimum: r.minimumFareHalalas }[field];
}

function emptyForm(): FormState {
  return { zone: '', category: '', base: '', perKm: '', perMinute: '', minimum: '', when: 'now', at: '' };
}

/** Named options first (their order), then any code found only in the versions. */
function mergeOptions(named: RidePricingOption[], codes: string[]): RidePricingOption[] {
  const out = [...named];
  for (const code of codes) {
    if (!out.some((o) => o.code === code)) out.push({ code, nameAr: null, nameEn: null });
  }
  return out;
}

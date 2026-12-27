import { Component, DestroyRef, ElementRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toObservable, toSignal } from '@angular/core/rxjs-interop';
import { A11yModule } from '@angular/cdk/a11y';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MatMenuModule } from '@angular/material/menu';
import { ToastrService } from 'ngx-toastr';
import { combineLatest, of } from 'rxjs';
import { catchError, debounceTime, distinctUntilChanged, map, switchMap } from 'rxjs/operators';
// The admin's localized calendar (Arabic months and weekdays, RTL), as on the pricing page.
import { SingleDateCalendarComponent } from '../../../../pages-d3/all-bookings/components/single-date-calendar/single-date-calendar.component';
import { hasPermission } from 'src/app/guards/page-access';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { LoginService } from '../../../../services/login/login.service';
import {
  RIDE_COMMISSION_PRECEDENCE, RIDE_COMMISSION_RULES, RIDE_COMMISSION_SCOPES, RideCommissionPreview, RideCommissionRule, RideCommissionRuleCreate,
  RideCommissionRuleState, RideCommissionScope, RideCommissionTerms,
} from '../../interfaces/ride-commission.model';
import { RidePricingOption } from '../../interfaces/ride-pricing.model';
import { RIDE_COMMISSION_LOCAL_DATA, RideCommissionApi } from '../../services/ride-commission.service';
import { RideCommissionErrorTarget, parseRideCommissionError } from '../../utils/ride-commission-errors';
import {
  appliesTo, commissionBreakdown, commissionRuleState, commissionStartOf, parsePercent, percentText, resolveCommissionRule,
  sameTerms, scopeId, scopeOf, scopeRank, sortCommissionRules,
} from '../../utils/ride-commission-normalize';
import { halalasToRiyals, riyalsToHalalas } from '../../utils/ride-pricing-normalize';
import { RideRiyalComponent } from '../../components/ride-riyal.component';

type PageStatus = 'loading' | 'ready' | 'unavailable' | 'forbidden' | 'error';
type Tab = 'coverage' | 'rules';
type ViewMode = 'percent' | 'trip';
type AmountField = 'fixed' | 'minimum' | 'maximum';
type FormError = Exclude<RideCommissionErrorTarget, 'unavailable' | 'forbidden'>;

interface FormState {
  zone: string;
  category: string;
  percent: string;
  fixed: string;
  minimum: string;
  /** '' = no cap. */
  maximum: string;
  when: 'now' | 'later';
  /** "yyyy-MM-ddTHH:mm" from the calendar + time menu, read as Riyadh time. */
  at: string;
}

/** A rule the form would add, in the shape the matrix works with. */
type DraftRule = Pick<RideCommissionRule, 'scopeKey' | 'zoneCode' | 'categoryKey' | 'version'> & RideCommissionTerms & { draft: true };
type AnyRule = RideCommissionRule | DraftRule;

const RIYADH_OFFSET_MS = 3 * 3600_000;
const EXAMPLE_FARE = RIDE_COMMISSION_RULES.exampleFareRiyals * 100;

/**
 * TAS-3687: Lfeen's commission on Ride trips (sidebar «العمولة», under pricing). A summary with the
 * platform default, then two views of the same rules:
 * - Coverage: zones × categories, each cell the commission a trip there pays now and the rule it
 *   comes from (narrowest scope wins). It opens on the exceptions: zones and categories that have a
 *   rule of their own; the rest share one row and one column, since they are charged alike.
 * - Rules: one row per scope with its running version, grouped broadest to narrowest, and each
 *   scope's versions on demand.
 * A new version is added from a side drawer (RidePricing.Manage) that shows which cells it changes
 * and an example trip now (the relay's preview) and after (worked out here). Versions are never
 * edited or deleted. RidePricing.View opens the page.
 */
@Component({
  selector: 'app-ride-commission',
  standalone: true,
  imports: [A11yModule, TranslateModule, AppPluralPipe, TablerIconsModule, MatMenuModule, SingleDateCalendarComponent, RideRiyalComponent],
  templateUrl: './ride-commission.component.html',
  styleUrl: './ride-commission.component.scss',
})
export class RideCommissionComponent implements OnInit {
  private api = inject(RideCommissionApi);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly localData = RIDE_COMMISSION_LOCAL_DATA;
  readonly scopes = RIDE_COMMISSION_SCOPES;
  readonly amountFields: AmountField[] = ['fixed', 'minimum', 'maximum'];
  readonly exampleFare = halalasToRiyals(EXAMPLE_FARE);

  readonly status = signal<PageStatus>('loading');
  readonly rules = signal<RideCommissionRule[]>([]);
  readonly hasPlatformDefault = signal(true);
  readonly zoneOptions = signal<RidePricingOption[]>([]);
  readonly categoryOptions = signal<RidePricingOption[]>([]);
  readonly now = signal(Date.now());
  readonly refreshing = signal(false);

  private readonly urlParams = toSignal(this.route.queryParamMap);
  /** The page language as a signal, so texts worked out in computed() follow a language change. */
  private readonly lang = toSignal(this.translate.onLangChange.pipe(map((e) => e.lang)), { initialValue: this.translate.currentLang });

  readonly canManage = computed(() => this.localData || hasPermission(this.login.permissions(), 'RidePricing.Manage'));

  // ── Zones & categories ──────────────────────────────────────────────────────

  /** Zones with names, plus any code found only in the rules. */
  readonly zones = computed(() => mergeOptions(this.zoneOptions(), this.rules().map((r) => r.zoneCode)));
  /** Every category (a stopped one only while a rule still names it), plus codes found only in the rules. */
  readonly categories = computed(() => {
    const named = new Set(this.rules().map((r) => r.categoryKey).filter((c): c is string => !!c));
    return mergeOptions(this.categoryOptions().filter((c) => c.isActive !== false || named.has(c.code)), [...named]);
  });

  /** The versions running now (the relay marks them). */
  readonly running = computed(() => this.rules().filter((r) => r.isCurrent));
  readonly platformDefault = computed(() => this.running().find((r) => r.scopeKey === 'platform') ?? null);

  // ── View state (kept in the URL: ?tab, ?zone & ?category = the chosen cell, ?rule = an open history) ──

  readonly tab = computed<Tab>(() => (this.urlParams()?.get('tab') === 'rules' ? 'rules' : 'coverage'));
  readonly mode = signal<ViewMode>('percent');
  readonly search = signal('');
  readonly exceptionsOnly = signal(true);
  readonly group = signal<RideCommissionScope | ''>('');
  readonly openScopes = signal<ReadonlySet<string>>(new Set());

  /** The chosen cell: the URL's, else the first exception, else the first cell. */
  readonly selected = computed(() => {
    const zones = this.zones();
    const cats = this.categories();
    const z = this.urlParams()?.get('zone');
    const c = this.urlParams()?.get('category');
    if (z && c && zones.some((o) => o.code === z) && cats.some((o) => o.code === c)) return { zone: z, category: c };
    const zone = zones.find((o) => this.isZoneException(o.code))?.code ?? zones[0]?.code ?? '';
    const category = cats.find((o) => this.isCategoryException(o.code))?.code ?? cats[0]?.code ?? '';
    return { zone, category };
  });

  // ── Summary ─────────────────────────────────────────────────────────────────

  readonly summary = computed(() => {
    this.lang();
    const zones = this.zones();
    const cats = this.categories();
    const running = this.running();
    const cells = zones.flatMap((z) => cats.map((c) => resolveCommissionRule(running, z.code, c.code)));
    const scheduled = this.rules().filter((r) => commissionRuleState(r, this.now()) === 'scheduled');
    const nearest = [...scheduled].sort((a, b) => commissionStartOf(a) - commissionStartOf(b))[0] ?? null;
    const percents = cells.filter((r): r is RideCommissionRule => !!r).map((r) => r.percent);
    return {
      cells: cells.length,
      narrower: running.filter((r) => r.scopeKey !== 'platform').length,
      covered: cells.filter((r) => r && r.scopeKey !== 'platform').length,
      empty: cells.filter((r) => !r).length,
      scheduled: scheduled.length,
      nearest: nearest ? this.shortDate(nearest.effectiveFromUtc) : null,
      range: percents.length ? { min: Math.min(...percents), max: Math.max(...percents) } : null,
    };
  });

  // ── Coverage matrix ─────────────────────────────────────────────────────────

  /** Columns: exception categories, then the rest in one column (only when it holds two or more). */
  readonly columns = computed(() => {
    const all = this.categories().map((c) => c.code);
    if (!this.exceptionsOnly()) return { shown: all, rest: [] as string[] };
    const shown = all.filter((c) => this.isCategoryException(c));
    const rest = all.filter((c) => !this.isCategoryException(c));
    return rest.length > 1 ? { shown, rest } : { shown: all, rest: [] as string[] };
  });

  /** Rows: a search looks through every zone; otherwise the exceptions (and the chosen cell's zone). */
  readonly visibleZones = computed(() => {
    const q = this.search().trim().toLowerCase();
    const sel = this.selected().zone;
    return this.zones().filter((z) => {
      if (q) return this.optionName(this.zones(), z.code).toLowerCase().includes(q) || z.code.toLowerCase().includes(q);
      return !this.exceptionsOnly() || this.isZoneException(z.code) || z.code === sel;
    });
  });

  readonly hiddenZones = computed(() => (this.search().trim() ? [] : this.zones().filter((z) => !this.visibleZones().includes(z))));

  /** The draft's changed cells while the drawer is open ("zone|category"). */
  readonly hits = computed(() => (this.drawerOpen() ? this.impact().changed : new Set<string>()));

  readonly matrix = computed(() => {
    this.lang();
    const running = this.running();
    const { shown, rest } = this.columns();
    const sel = this.selected();
    const hits = this.hits();
    const mode = this.mode();
    const cell = (zone: string, cats: string[]) => {
      const rule = resolveCommissionRule(running, zone, cats[0]);
      return {
        zone,
        category: cats[0],
        rule,
        own: cats.length === 1 && rule?.scopeKey === 'zone_category',
        scheduled: cats.some((c) => this.scheduledFor(zone, c, resolveCommissionRule(running, zone, c)).length > 0),
        selected: sel.zone === zone && cats.includes(sel.category),
        hit: cats.some((c) => hits.has(`${zone}|${c}`)),
        value: !rule ? '0%' : mode === 'percent' ? percentText(rule.percent) : halalasToRiyals(commissionBreakdown(EXAMPLE_FARE, rule).commissionHalalas),
        detail: !rule ? '' : mode === 'percent' ? this.termsShort(rule) : this.translate.instant('d3.ride.commission.matrix.net', { v: halalasToRiyals(commissionBreakdown(EXAMPLE_FARE, rule).driverNetHalalas) }),
        source: this.sourceText(rule, cats.length === 1),
      };
    };
    return {
      shown,
      rest,
      rows: this.visibleZones().map((z) => ({
        zone: z.code,
        cells: shown.map((c) => cell(z.code, [c])),
        rest: rest.length ? cell(z.code, rest) : null,
      })),
      hiddenHits: this.hiddenZones().filter((z) => [...hits].some((h) => h.startsWith(`${z.code}|`))).length,
    };
  });

  /** The chosen cell explained: its commission, the four scopes in order and which one wins. */
  readonly inspector = computed(() => {
    this.lang();
    const { zone, category } = this.selected();
    if (!zone || !category) return null;
    const running = this.running();
    const win = resolveCommissionRule(running, zone, category);
    const rest = this.columns().rest.includes(category) ? this.columns().rest : null;
    const ladder = RIDE_COMMISSION_PRECEDENCE.map((scope) => {
      const rule = running.find((r) => r.scopeKey === scope && appliesTo(r, zone, category)) ?? null;
      return { scope, label: this.ladderLabel(scope, zone, category), rule, state: !rule ? 'none' : rule === win ? 'win' : 'shadowed' };
    });
    return {
      zone,
      category,
      rest,
      rule: win,
      own: win?.scopeKey === 'zone_category',
      ladder,
      trip: commissionBreakdown(EXAMPLE_FARE, win),
      scheduled: this.scheduledFor(zone, category, win),
    };
  });

  // ── Rules view ──────────────────────────────────────────────────────────────

  readonly groups = computed(() => {
    this.lang();
    const now = this.now();
    const running = this.running();
    const cells = this.zones().flatMap((z) => this.categories().map((c) => resolveCommissionRule(running, z.code, c.code)));
    const filter = this.group();
    return RIDE_COMMISSION_SCOPES.filter((s) => !filter || filter === s).map((scope) => {
      const byScope = new Map<string, RideCommissionRule[]>();
      for (const r of this.rules().filter((x) => x.scopeKey === scope)) {
        const id = scopeId(r);
        byScope.set(id, [...(byScope.get(id) ?? []), r]);
      }
      return {
        scope,
        entries: [...byScope.entries()].map(([id, list]) => {
          const versions = [...list].sort((a, b) => b.version - a.version);
          const current = versions.find((r) => r.isCurrent) ?? null;
          const next = [...versions].filter((r) => commissionRuleState(r, now) === 'scheduled').sort((a, b) => commissionStartOf(a) - commissionStartOf(b))[0] ?? null;
          const shown = current ?? next ?? versions[0];
          return {
            id,
            rule: shown,
            current,
            next,
            reach: current ? cells.filter((r) => r === current).length : 0,
            open: this.openScopes().has(id),
            history: versions.map((r, i) => ({
              rule: r,
              state: commissionRuleState(r, now),
              changes: this.changes(r, versions[i + 1] ?? null),
              first: i === versions.length - 1,
            })),
          };
        }),
      };
    });
  });

  readonly scopeCount = computed(() => new Set(this.rules().map(scopeId)).size);

  // ── New version drawer ──────────────────────────────────────────────────────

  readonly drawerOpen = signal(false);
  readonly form = signal<FormState>(emptyForm());
  readonly touched = signal(false);
  readonly saving = signal(false);
  readonly formError = signal<{ target: FormError; key: string } | null>(null);
  readonly exampleFareText = signal(this.exampleFare);

  readonly parsed = computed(() => {
    const f = this.form();
    const maximum = f.maximum.trim() === '' ? null : riyalsToHalalas(f.maximum);
    return {
      percent: parsePercent(f.percent),
      fixed: f.fixed.trim() === '' ? 0 : riyalsToHalalas(f.fixed),
      minimum: f.minimum.trim() === '' ? 0 : riyalsToHalalas(f.minimum),
      maximum,
      maximumBad: f.maximum.trim() !== '' && maximum === null,
    };
  });

  readonly fieldErrors = computed(() => {
    const p = this.parsed();
    const f = this.form();
    return {
      percent: p.percent === null ? (f.percent.trim() === '' ? 'percentRequired' : 'percentInvalid') : '',
      fixed: p.fixed === null ? 'amountInvalid' : '',
      minimum: p.minimum === null ? 'amountInvalid' : '',
      maximum: p.maximumBad ? 'amountInvalid' : p.maximum !== null && p.minimum !== null && p.maximum < p.minimum ? 'maxBelowMin' : '',
    } as Record<'percent' | AmountField, string>;
  });

  readonly formOk = computed(() => !Object.values(this.fieldErrors()).some(Boolean));

  readonly formScope = computed(() => scopeOf(this.form().zone || null, this.form().category || null));

  /** The form's scope: its running version and the version number this one gets. */
  readonly formCurrent = computed(() => {
    const f = this.form();
    const zone = f.zone || null;
    const cat = f.category || null;
    const same = this.rules().filter((r) => r.zoneCode === zone && r.categoryKey === cat);
    return { current: same.find((r) => r.isCurrent) ?? null, nextVersion: 1 + same.reduce((m, r) => Math.max(m, r.version), 0) };
  });

  /** The form's numbers as a rule (null while one is invalid). */
  readonly draft = computed<DraftRule | null>(() => {
    if (!this.formOk()) return null;
    const p = this.parsed();
    const f = this.form();
    return {
      draft: true, scopeKey: this.formScope(), zoneCode: f.zone || null, categoryKey: f.category || null, version: this.formCurrent().nextVersion,
      percent: p.percent!, fixedHalalas: p.fixed!, minimumHalalas: p.minimum!, maximumHalalas: p.maximum,
    };
  });

  /** The running rules once the draft starts (it replaces its scope's running version). */
  private readonly runningAfter = computed<AnyRule[]>(() => {
    const d = this.draft();
    if (!d) return this.running();
    const cur = this.formCurrent().current;
    return [...this.running().filter((r) => r !== cur), d];
  });

  /** Which cells the draft governs, which of those it changes, and which a narrower rule keeps. */
  readonly impact = computed(() => {
    const d = this.draft();
    const changed = new Set<string>();
    let reach = 0;
    let shielded = 0;
    if (d) {
      const before = this.running();
      const after = this.runningAfter();
      for (const z of this.zones()) {
        for (const c of this.categories()) {
          if (!appliesTo(d, z.code, c.code)) continue;
          const a = resolveCommissionRule(after, z.code, c.code);
          if (a !== d) { shielded++; continue; }
          reach++;
          if (!sameTerms(resolveCommissionRule(before, z.code, c.code), d)) changed.add(`${z.code}|${c.code}`);
        }
      }
    }
    return { reach, changed, shielded };
  });

  /** The example trip's zone + category: the form's, else the chosen cell's. */
  readonly previewCell = computed(() => ({
    zone: this.form().zone || this.selected().zone,
    category: this.form().category || this.selected().category,
  }));

  readonly previewFare = computed(() => riyalsToHalalas(this.exampleFareText()) ?? 0);

  /** "Now" from the relay (GET …/preview); null while it is on its way or when it failed. */
  readonly serverPreview = signal<RideCommissionPreview | null>(null);

  readonly preview = computed(() => {
    const { zone, category } = this.previewCell();
    const fare = this.previewFare();
    const local = commissionBreakdown(fare, resolveCommissionRule(this.running(), zone, category));
    const srv = this.serverPreview();
    const now = srv && srv.fareHalalas === fare
      ? { fareExcludingVatHalalas: srv.fareExcludingVatHalalas, vatHalalas: srv.vatHalalas, commissionHalalas: srv.commissionHalalas, driverNetHalalas: srv.driverNetHalalas }
      : local;
    const after = commissionBreakdown(fare, this.draft() ? resolveCommissionRule(this.runningAfter(), zone, category) : resolveCommissionRule(this.running(), zone, category));
    const diff = after.commissionHalalas - now.commissionHalalas;
    return { zone, category, now, after, diff, noRule: srv ? !srv.ruleId : !resolveCommissionRule(this.running(), zone, category) };
  });

  readonly effectiveFromUtc = computed<string | null>(() => {
    const f = this.form();
    if (f.when === 'now') return null;
    const t = Date.parse(`${f.at}:00Z`);
    if (!f.at || Number.isNaN(t)) return '';
    const utc = t - RIYADH_OFFSET_MS;
    return utc > Date.now() ? new Date(utc).toISOString() : '';
  });

  readonly atDay = computed(() => this.form().at.slice(0, 10));
  readonly atTime = computed(() => this.form().at.slice(11, 16));
  readonly todayRiyadh = computed(() => new Date(this.now() + RIYADH_OFFSET_MS).toISOString().slice(0, 10));
  readonly times = computed(() => {
    const riyadhNow = new Date(this.now() + RIYADH_OFFSET_MS).toISOString();
    const today = this.atDay() === riyadhNow.slice(0, 10);
    const hourNow = Number(riyadhNow.slice(11, 13));
    return Array.from({ length: 24 }, (_, h) => ({ value: `${String(h).padStart(2, '0')}:00`, past: today && h <= hourNow }));
  });

  private returnFocus: HTMLElement | null = null;
  private clock: ReturnType<typeof setInterval> | undefined;

  constructor() {
    this.destroyRef.onDestroy(() => clearInterval(this.clock));

    // The relay's preview of "now" for the drawer's example trip, after typing settles.
    combineLatest([toObservable(this.drawerOpen), toObservable(this.previewCell), toObservable(this.previewFare)])
      .pipe(
        debounceTime(350),
        map(([open, cell, fare]) => ({ open, ...cell, fare })),
        distinctUntilChanged((a, b) => a.open === b.open && a.zone === b.zone && a.category === b.category && a.fare === b.fare),
        switchMap(({ open, zone, category, fare }) => {
          this.serverPreview.set(null);
          if (!open || !zone || !category || fare <= 0) return of(null);
          return this.api.preview(zone, category, fare).pipe(catchError(() => of(null)));
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((p) => this.serverPreview.set(p));
  }

  ngOnInit(): void {
    this.load();
    // States (current / scheduled) move with time.
    this.clock = setInterval(() => this.now.set(Date.now()), 60_000);
    // A link to one rule (?rule=, e.g. from a trip's money card) opens its scope's versions.
    const ruleId = this.route.snapshot?.queryParamMap?.get('rule');
    if (ruleId) this.pendingRule = ruleId;
  }

  private pendingRule: string | null = null;

  load(): void {
    this.status.set('loading');
    this.api.options().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (o) => {
        this.zoneOptions.set(o.zones);
        this.categoryOptions.set(o.categories);
        this.loadRules(true);
      },
      error: (err) => this.showLoadError(err),
    });
  }

  private loadRules(first = false): void {
    this.refreshing.set(true);
    this.api.list().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (list) => {
        this.refreshing.set(false);
        this.rules.set(sortCommissionRules(list.items));
        this.hasPlatformDefault.set(list.hasPlatformDefault);
        this.now.set(Date.now());
        this.status.set('ready');
        this.openPendingRule();
      },
      error: (err) => {
        this.refreshing.set(false);
        if (first) {
          this.showLoadError(err);
          return;
        }
        const e = parseRideCommissionError(err);
        if (e.target === 'unavailable' || e.target === 'forbidden') this.status.set(e.target);
        else this.toastr.error(this.translate.instant(e.messageKey));
      },
    });
  }

  private openPendingRule(): void {
    const id = this.pendingRule;
    if (!id) return;
    this.pendingRule = null;
    const rule = this.rules().find((r) => r.id === id);
    if (!rule) return;
    this.openScopes.set(new Set([scopeId(rule)]));
    setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>(`[data-scope="${cssEscape(scopeId(rule))}"]`)?.scrollIntoView({ block: 'center' }));
  }

  private showLoadError(err: unknown): void {
    const e = parseRideCommissionError(err);
    this.status.set(e.target === 'unavailable' ? 'unavailable' : e.target === 'forbidden' ? 'forbidden' : 'error');
  }

  // ── View actions ────────────────────────────────────────────────────────────

  setTab(tab: Tab): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { tab: tab === 'rules' ? 'rules' : null, rule: null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  selectCell(zone: string, category: string): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: { zone, category }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  setMode(mode: ViewMode): void {
    this.mode.set(mode);
  }

  setSearch(text: string): void {
    this.search.set(text);
  }

  setExceptionsOnly(on: boolean): void {
    this.exceptionsOnly.set(on);
  }

  setGroup(scope: RideCommissionScope | ''): void {
    this.group.set(scope);
  }

  toggleHistory(id: string): void {
    const next = new Set(this.openScopes());
    if (next.has(id)) next.delete(id);
    else next.add(id);
    this.openScopes.set(next);
  }

  // ── Drawer ──────────────────────────────────────────────────────────────────

  /** A new version of a scope (zone / category empty = broader). Starts from its running version. */
  openNew(zone: string | null = null, category: string | null = null): void {
    if (!this.canManage()) return;
    this.returnFocus = document.activeElement as HTMLElement | null;
    this.form.set(this.prefill(zone ?? '', category ?? ''));
    this.touched.set(false);
    this.formError.set(null);
    this.exampleFareText.set(this.exampleFare);
    this.drawerOpen.set(true);
  }

  closeNew(): void {
    if (this.saving()) return;
    this.drawerOpen.set(false);
    const el = this.returnFocus;
    this.returnFocus = null;
    if (el?.isConnected) queueMicrotask(() => el.focus());
  }

  setFormScope(field: 'zone' | 'category', value: string): void {
    const f = this.form();
    const zone = field === 'zone' ? value : f.zone;
    const category = field === 'category' ? value : f.category;
    this.form.set({ ...this.prefill(zone, category), when: f.when, at: f.at });
    this.formError.set(null);
  }

  setField(field: 'percent' | AmountField, value: string): void {
    this.form.update((f) => ({ ...f, [field]: value }));
    const t = this.formError()?.target;
    if (t === 'amounts' || t === 'maximum') this.formError.set(null);
  }

  setExampleFare(value: string): void {
    this.exampleFareText.set(value);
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

  setAtDay(day: string): void {
    this.setAt(`${day}T${this.atTime() || '00:00'}`);
  }

  setAtTime(time: string): void {
    this.setAt(`${this.atDay() || this.todayRiyadh()}T${time}`);
  }

  private setAt(value: string): void {
    this.form.update((f) => ({ ...f, at: value }));
    if (this.formError()?.target === 'effectiveFrom') this.formError.set(null);
  }

  /** Whether a field shows its error: after a save attempt, or once the relay pointed at it. */
  showError(field: 'percent' | AmountField): string {
    const local = this.fieldErrors()[field];
    if (local && this.touched()) return local;
    const fe = this.formError();
    if (fe?.target === 'maximum' && field === 'maximum') return 'maxBelowMin';
    return '';
  }

  save(): void {
    this.touched.set(true);
    if (this.saving()) return;
    if (!this.formOk()) {
      this.focusFirstBad();
      return;
    }
    const effectiveFromUtc = this.effectiveFromUtc();
    if (effectiveFromUtc === '') {
      this.formError.set({ target: 'effectiveFrom', key: 'd3.ride.commission.errors.effectiveFromInvalid' });
      this.focusFirstBad();
      return;
    }
    const f = this.form();
    const p = this.parsed();
    const body: RideCommissionRuleCreate = {
      zoneCode: f.zone || null,
      categoryKey: f.category || null,
      percent: p.percent!,
      fixedHalalas: p.fixed!,
      minimumHalalas: p.minimum!,
      maximumHalalas: p.maximum,
      effectiveFromUtc,
    };
    this.saving.set(true);
    this.formError.set(null);
    this.api.create(body).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.saving.set(false);
        this.drawerOpen.set(false);
        this.toastr.success(this.translate.instant(effectiveFromUtc ? 'd3.ride.commission.toast.scheduled' : 'd3.ride.commission.toast.saved', {
          scope: this.scopeName(body.zoneCode, body.categoryKey),
        }));
        if (body.zoneCode && body.categoryKey) this.selectCell(body.zoneCode, body.categoryKey);
        this.loadRules();
      },
      error: (err) => {
        this.saving.set(false);
        const e = parseRideCommissionError(err);
        if (e.target === 'unavailable') {
          this.drawerOpen.set(false);
          this.status.set('unavailable');
          return;
        }
        this.formError.set({ target: e.target === 'forbidden' ? 'general' : e.target, key: e.messageKey });
        // Another admin saved this scope meanwhile: the list is refreshed so the next try is up to date.
        if (e.target === 'conflict') this.loadRules();
        this.focusFirstBad();
      },
    });
  }

  /** Esc closes the drawer. */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.drawerOpen()) this.closeNew();
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  optionName(list: RidePricingOption[], code: string | null): string {
    if (!code) return '';
    const o = list.find((x) => x.code === code);
    if (!o) return code;
    return (this.translate.currentLang === 'en' ? o.nameEn || o.nameAr : o.nameAr || o.nameEn) || code;
  }

  zoneName(code: string | null): string {
    return this.optionName(this.zones(), code);
  }

  categoryName(code: string | null): string {
    return this.optionName(this.categories(), code);
  }

  /** "Electric، Van" for the categories that share one column. */
  categoryNames(codes: string[]): string {
    return codes.map((c) => this.categoryName(c)).join(this.translate.currentLang === 'en' ? ', ' : '، ');
  }

  /** "Riyadh · Economy" / "Riyadh" / "Economy" / "All trips". */
  scopeName(zone: string | null, category: string | null): string {
    if (zone && category) return `${this.zoneName(zone)} · ${this.categoryName(category)}`;
    if (zone) return this.zoneName(zone);
    if (category) return this.categoryName(category);
    return this.translate.instant('d3.ride.commission.scope.allTrips');
  }

  /** "+1.00 · min 5.00 · max 50.00" (only what the rule sets). */
  termsShort(r: RideCommissionTerms): string {
    const t = (k: string, v: string) => this.translate.instant(`d3.ride.commission.terms.${k}`, { v });
    return [
      r.fixedHalalas ? `+${halalasToRiyals(r.fixedHalalas)}` : '',
      r.minimumHalalas ? t('min', halalasToRiyals(r.minimumHalalas)) : '',
      r.maximumHalalas !== null ? t('max', halalasToRiyals(r.maximumHalalas)) : '',
    ].filter(Boolean).join(' · ');
  }

  percent(p: number | null | undefined): string {
    return percentText(p);
  }

  riyals(h: number | null | undefined): string {
    return halalasToRiyals(h);
  }

  stateLabel(state: RideCommissionRuleState): string {
    return this.translate.instant(`d3.ride.commission.state.${state}`);
  }

  /** "1 Dec 2026" / «1 ديسمبر 2026» (Riyadh). */
  shortDate(utc: string | null): string {
    const t = Date.parse(utc ?? '');
    if (Number.isNaN(t)) return '—';
    const lang = this.translate.currentLang === 'en' ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Asia/Riyadh' }).format(new Date(t));
  }

  /** A rule's start, in words. */
  startText(r: RideCommissionRule): string {
    return this.shortDate(new Date(commissionStartOf(r)).toISOString());
  }

  dayLabel(day: string): string {
    const lang = this.translate.currentLang === 'en' ? 'en-GB' : 'ar-u-ca-gregory-nu-latn';
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`));
  }

  arrow(): string {
    return this.translate.currentLang === 'en' ? '→' : '←';
  }

  isZoneException(zone: string): boolean {
    return this.rules().some((r) => r.zoneCode === zone && commissionRuleState(r, this.now()) !== 'past');
  }

  isCategoryException(category: string): boolean {
    return this.rules().some((r) => r.categoryKey === category && commissionRuleState(r, this.now()) !== 'past');
  }

  /** "Own rule" / "↑ Jeddah" / "↑ Default" / "No rule". */
  private sourceText(rule: RideCommissionRule | null, single: boolean): string {
    if (!rule) return this.translate.instant('d3.ride.commission.matrix.none');
    if (single && rule.scopeKey === 'zone_category') return this.translate.instant('d3.ride.commission.matrix.own');
    const from = rule.scopeKey === 'platform' ? this.translate.instant('d3.ride.commission.matrix.default') : this.scopeName(rule.zoneCode, rule.categoryKey);
    return single ? `↑ ${from}` : this.translate.instant('d3.ride.commission.matrix.fromAll', { from });
  }

  private ladderLabel(scope: RideCommissionScope, zone: string, category: string): string {
    switch (scope) {
      case 'zone_category': return `${this.zoneName(zone)} · ${this.categoryName(category)}`;
      case 'zone': return this.translate.instant('d3.ride.commission.ladder.zone', { name: this.zoneName(zone) });
      case 'category': return this.translate.instant('d3.ride.commission.ladder.category', { name: this.categoryName(category) });
      default: return this.translate.instant('d3.ride.commission.scope.platform');
    }
  }

  /** Versions waiting to start that will govern this cell (its rule's scope now, or one that beats it). */
  private scheduledFor(zone: string, category: string, now: RideCommissionRule | null): RideCommissionRule[] {
    const t = this.now();
    return this.rules().filter((r) =>
      commissionRuleState(r, t) === 'scheduled'
      && appliesTo(r, zone, category)
      && (!now || scopeRank(r.scopeKey) <= scopeRank(now.scopeKey)));
  }

  /** What a version changed from the one before it: "Percent 12% → 15%". */
  private changes(r: RideCommissionRule, prev: RideCommissionRule | null): { field: string; from: string; to: string }[] {
    if (!prev) return [];
    const maxText = (v: number | null) => (v === null ? this.translate.instant('d3.ride.commission.fields.noCap') : halalasToRiyals(v));
    const all = [
      { field: 'percent', from: percentText(prev.percent), to: percentText(r.percent), same: prev.percent === r.percent },
      { field: 'fixed', from: halalasToRiyals(prev.fixedHalalas), to: halalasToRiyals(r.fixedHalalas), same: prev.fixedHalalas === r.fixedHalalas },
      { field: 'minimum', from: halalasToRiyals(prev.minimumHalalas), to: halalasToRiyals(r.minimumHalalas), same: prev.minimumHalalas === r.minimumHalalas },
      { field: 'maximum', from: maxText(prev.maximumHalalas), to: maxText(r.maximumHalalas), same: prev.maximumHalalas === r.maximumHalalas },
    ];
    return all.filter((c) => !c.same).map(({ field, from, to }) => ({ field, from, to }));
  }

  /** The form for a scope, starting from its running version's numbers. */
  private prefill(zone: string, category: string): FormState {
    const cur = this.rules().find((r) => r.zoneCode === (zone || null) && r.categoryKey === (category || null) && r.isCurrent);
    return {
      ...emptyForm(),
      zone,
      category,
      percent: cur ? String(Number(cur.percent.toFixed(2))) : '',
      fixed: cur && cur.fixedHalalas ? halalasToRiyals(cur.fixedHalalas) : '',
      minimum: cur && cur.minimumHalalas ? halalasToRiyals(cur.minimumHalalas) : '',
      maximum: cur && cur.maximumHalalas !== null ? halalasToRiyals(cur.maximumHalalas) : '',
    };
  }

  private focusFirstBad(): void {
    setTimeout(() => {
      const panel = this.host.nativeElement.querySelector<HTMLElement>('.rc-drawer');
      (panel?.querySelector<HTMLElement>('[aria-invalid="true"]') ?? panel?.querySelector<HTMLElement>('.rd-alert'))?.focus();
    });
  }
}

function emptyForm(): FormState {
  return { zone: '', category: '', percent: '', fixed: '', minimum: '', maximum: '', when: 'now', at: '' };
}

/** Named options first (their order), then any code found only in the rules. */
function mergeOptions(named: RidePricingOption[], codes: (string | null)[]): RidePricingOption[] {
  const out = [...named];
  for (const code of codes) {
    if (code && !out.some((o) => o.code === code)) out.push({ code, nameAr: null, nameEn: null });
  }
  return out;
}

function cssEscape(v: string): string {
  return typeof CSS !== 'undefined' && CSS.escape ? CSS.escape(v) : v.replace(/["\\]/g, '\\$&');
}

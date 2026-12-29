import { A11yModule } from '@angular/cdk/a11y';
import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatMenuModule } from '@angular/material/menu';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { hasPermission } from 'src/app/guards/page-access';
import { LoginService } from '../../../../services/login/login.service';
import { SingleDateCalendarComponent } from '../../../../pages-d3/all-bookings/components/single-date-calendar/single-date-calendar.component';
import { RIDE_MONEY_RULES, RideTripFeeRule, RideTripFeeRuleBody } from '../../interfaces/ride-money.model';
import { RidePricingOption } from '../../interfaces/ride-pricing.model';
import { RideMoneyApi } from '../../services/ride-money.service';
import { RideMoneyPageStatus, pageStatusOf, parseRideMoneyError, rideMoneyErrorText } from '../../utils/ride-money-errors';
import { riyalsToHalalas, wholeNumber } from '../../utils/ride-money-normalize';
import { riyadhToday } from '../../utils/ride-trips-normalize';
import { RideRiyalComponent } from '../../components/ride-riyal.component';
import { sar } from '../money/ride-money-format';

type FeeField = 'cancelFee' | 'cancelFree' | 'waitPer' | 'waitFree' | 'waitMax' | 'share' | 'start';
const RIYADH_OFFSET_MS = 3 * 3600_000;

/**
 * TAS-3685 (A-022): cancellation & waiting fees per scope (platform, zone, category, zone + category)
 * — GET/POST api/admin/ride/trip-fee-rules, RidePricing.View / .Manage. Every version is kept: a
 * change is a new version that replaces the running one of its scope from its start. No rule for a
 * scope = no fees at all (the pilot's default). A trip keeps the rule running when it was requested.
 */
@Component({
  selector: 'app-ride-trip-fees',
  standalone: true,
  imports: [A11yModule, TranslateModule, TablerIconsModule, MatMenuModule, SingleDateCalendarComponent, RideRiyalComponent],
  templateUrl: './ride-trip-fees.component.html',
  styleUrls: ['../safety/ride-safety.component.scss', '../money/ride-money.component.scss', './ride-trip-fees.component.scss'],
})
export class RideTripFeesComponent implements OnInit {
  private api = inject(RideMoneyApi);
  private login = inject(LoginService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  readonly status = signal<RideMoneyPageStatus>('loading');
  readonly rules = signal<RideTripFeeRule[]>([]);
  readonly zones = signal<RidePricingOption[]>([]);
  readonly categories = signal<RidePricingOption[]>([]);
  readonly showAll = signal(false);
  readonly freshId = signal<string | null>(null);

  readonly canManage = computed(() => hasPermission(this.login.permissions(), 'RidePricing.Manage'));
  readonly shown = computed(() => (this.showAll() ? this.rules() : this.rules().filter((r) => r.isCurrent)));
  readonly currentCount = computed(() => this.rules().filter((r) => r.isCurrent).length);

  // ── Form ────────────────────────────────────────────────────────────────────
  readonly open = signal(false);
  readonly saving = signal(false);
  readonly zone = signal('');
  readonly category = signal('');
  readonly values = signal<Record<Exclude<FeeField, 'start'>, string>>({ cancelFee: '', cancelFree: '', waitPer: '', waitFree: '', waitMax: '', share: '' });
  readonly startDay = signal<string | null>(null);
  readonly errors = signal<Partial<Record<FeeField | 'zone' | 'category', string>>>({});
  readonly formError = signal<string | null>(null);
  readonly tomorrow = computed(() => new Date(Date.parse(`${riyadhToday()}T00:00:00Z`) + 86_400_000).toISOString().slice(0, 10));

  ngOnInit(): void {
    this.load();
    this.api.options().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((o) => {
      this.zones.set(o.zones);
      this.categories.set(o.categories);
    });
  }

  load(): void {
    this.status.set('loading');
    this.api
      .feeRules()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (r) => {
          this.rules.set(r);
          this.status.set('ready');
        },
        error: (err) => this.status.set(pageStatusOf(parseRideMoneyError(err))),
      });
  }

  openForm(from?: RideTripFeeRule): void {
    const r = from ?? this.rules().find((x) => x.isCurrent && !x.zoneCode && !x.categoryKey);
    this.zone.set(from?.zoneCode ?? '');
    this.category.set(from?.categoryKey ?? '');
    this.values.set({
      cancelFee: r ? (r.cancelFeeHalalas / 100).toFixed(2) : '',
      cancelFree: r ? String(r.cancelFreeMinutes) : '',
      waitPer: r ? (r.waitPerMinuteHalalas / 100).toFixed(2) : '',
      waitFree: r ? String(r.waitFreeMinutes) : '',
      waitMax: r ? String(r.waitMaxMinutes) : '',
      share: r ? String(r.driverSharePercent) : '',
    });
    this.startDay.set(null);
    this.errors.set({});
    this.formError.set(null);
    this.open.set(true);
    // BUG-5222: the dialog's cdkTrapFocus (auto-capture) moves focus to the zone field once the
    // dialog is on the page, and gives it back to the opening button when it closes.
  }

  close(): void {
    if (!this.saving()) this.open.set(false);
  }

  /**
   * BUG-5222: Esc closes the form wherever focus is. The zone, category and day menus mark the Esc
   * that closes them (defaultPrevented), so that Esc closes only the menu, not the form behind it.
   */
  @HostListener('document:keydown.escape', ['$event'])
  onEscape(e: KeyboardEvent): void {
    if (this.open() && !e.defaultPrevented) this.close();
  }

  setValue(f: Exclude<FeeField, 'start'>, v: string): void {
    this.values.update((x) => ({ ...x, [f]: v }));
    if (this.errors()[f]) this.errors.update((e) => ({ ...e, [f]: undefined }));
  }

  save(): void {
    if (this.saving()) return;
    const R = RIDE_MONEY_RULES;
    const v = this.values();
    const e: Partial<Record<FeeField, string>> = {};
    const fee = (s: string, f: FeeField) => {
      if (!s.trim()) return 0;
      const h = riyalsToHalalas(s);
      if (h === null || h < 0 || h > R.feeMaxHalalas) e[f] = this.t('d3.ride.tripFees.errors.fee', { max: sar(R.feeMaxHalalas) });
      return h ?? 0;
    };
    const minutes = (s: string, f: FeeField, empty: number) => {
      if (!s.trim()) return empty;
      const n = wholeNumber(s);
      if (n === null || n > R.minutesMax) e[f] = this.t('d3.ride.tripFees.errors.minutes', { max: R.minutesMax });
      return n ?? empty;
    };
    const cancelFeeHalalas = fee(v.cancelFee, 'cancelFee');
    const waitPerMinuteHalalas = fee(v.waitPer, 'waitPer');
    const cancelFreeMinutes = minutes(v.cancelFree, 'cancelFree', 0);
    const waitFreeMinutes = minutes(v.waitFree, 'waitFree', 0);
    const waitMaxMinutes = minutes(v.waitMax, 'waitMax', R.minutesMax);
    const shareText = v.share.trim().replace(/[٠-٩]/g, (d) => String('٠١٢٣٤٥٦٧٨٩'.indexOf(d))).replace('٫', '.');
    const share = /^\d{1,3}(\.\d{1,2})?$/.test(shareText) ? Number(shareText) : NaN;
    if (!shareText) e.share = this.t('d3.ride.tripFees.errors.shareRequired');
    else if (!(share >= 0 && share <= 100)) e.share = this.t('d3.ride.tripFees.errors.share');
    let effectiveFromUtc: string | null = null;
    const day = this.startDay();
    if (day) {
      const utc = Date.parse(`${day}T00:00:00Z`) - RIYADH_OFFSET_MS;
      if (!(utc > Date.now())) e.start = this.t('d3.ride.money.errors.effectiveFromInvalid');
      else effectiveFromUtc = new Date(utc).toISOString();
    }
    this.errors.set(e);
    this.formError.set(null);
    if (Object.keys(e).length) return;

    const body: RideTripFeeRuleBody = {
      zoneCode: this.zone() || null,
      categoryKey: this.category() || null,
      cancelFeeHalalas, cancelFreeMinutes, waitPerMinuteHalalas, waitFreeMinutes, waitMaxMinutes,
      driverSharePercent: share,
      effectiveFromUtc,
    };
    this.saving.set(true);
    this.api
      .createFeeRule(body)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (rule) => {
          this.saving.set(false);
          this.open.set(false);
          this.freshId.set(rule?.ruleId ?? null);
          this.toastr.success(this.t(effectiveFromUtc ? 'd3.ride.tripFees.scheduled' : 'd3.ride.tripFees.saved'));
          this.load();
        },
        error: (err) => {
          this.saving.set(false);
          const pe = parseRideMoneyError(err);
          const text = rideMoneyErrorText(this.translate, pe);
          if (pe.target === 'zone') this.errors.set({ zone: text });
          else if (pe.target === 'category') this.errors.set({ category: text });
          else if (pe.target === 'effectiveFrom') this.errors.set({ start: text });
          else this.formError.set(text);
        },
      });
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  zoneName(code: string | null): string {
    if (!code) return this.t('d3.ride.tripFees.allZones');
    const o = this.zones().find((z) => z.code === code);
    return (this.translate.currentLang === 'en' ? o?.nameEn : o?.nameAr) || o?.nameAr || code;
  }

  categoryName(key: string | null): string {
    if (!key) return this.t('d3.ride.tripFees.allCategories');
    const o = this.categories().find((c) => c.code === key);
    return (this.translate.currentLang === 'en' ? o?.nameEn : o?.nameAr) || o?.nameAr || key;
  }

  optionName(o: RidePricingOption): string {
    return (this.translate.currentLang === 'en' ? o.nameEn : o.nameAr) || o.nameAr || o.code;
  }

  date(utc: string | null): string {
    const t = Date.parse(utc ?? '');
    if (Number.isNaN(t)) return '—';
    const lang = this.translate.currentLang === 'en' ? 'en-GB' : 'ar-SA-u-nu-latn';
    return new Intl.DateTimeFormat(lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Asia/Riyadh' }).format(new Date(t));
  }

  dayLabel(day: string): string {
    return this.date(`${day}T00:00:00+03:00`);
  }

  sar(h: number): string {
    return sar(h);
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}

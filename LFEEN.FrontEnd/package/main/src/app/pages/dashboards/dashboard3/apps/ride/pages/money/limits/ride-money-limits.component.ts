import { A11yModule } from '@angular/cdk/a11y';
import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Observable } from 'rxjs';
import { hasPermission } from 'src/app/guards/page-access';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { LoginService } from '../../../../../services/login/login.service';
import { RIDE_MONEY_RULES, RideDebtLimitValues, RideDebtLimits } from '../../../interfaces/ride-money.model';
import { RideMoneyApi } from '../../../services/ride-money.service';
import { RideMoneyPageStatus, pageStatusOf, parseRideMoneyError, rideMoneyErrorText } from '../../../utils/ride-money-errors';
import { halalasToInput, riyalsToHalalas, wholeNumber } from '../../../utils/ride-money-normalize';
import { RideRiyalComponent } from '../../../components/ride-riyal.component';
import { RidePricingOption } from '../../../interfaces/ride-pricing.model';
import { sar, zoneLabel } from '../ride-money-format';

/** 'platform', an existing zone's code, or '' for a new zone limit. */
type LimitTarget = string;

/**
 * TAS-3709 (A-021): the captains' debt limits: the platform's (GET debt-limits, `isDefault` while
 * nobody set it) and the zones that have their own. RideFinance.Manage edits the platform limit
 * (PUT …/platform), sets or edits a zone's (PUT …/zones/{code}) and returns a zone to the platform
 * limit (DELETE, after a second click). The three values are always sent together.
 */
@Component({
  selector: 'app-ride-money-limits',
  standalone: true,
  imports: [A11yModule, TranslateModule, AppPluralPipe, TablerIconsModule, RideRiyalComponent],
  templateUrl: './ride-money-limits.component.html',
  styleUrls: ['../../safety/ride-safety.component.scss', '../ride-money.component.scss', './ride-money-limits.component.scss'],
})
export class RideMoneyLimitsComponent implements OnInit {
  private api = inject(RideMoneyApi);
  private login = inject(LoginService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  readonly status = signal<RideMoneyPageStatus>('loading');
  readonly data = signal<RideDebtLimits | null>(null);
  readonly canManage = computed(() => hasPermission(this.login.permissions(), 'RideFinance.Manage'));
  readonly warnFrom = computed(() => {
    const p = this.data()?.platform;
    return p ? Math.round((p.firstLimitHalalas * p.warningPercent) / 100) : 0;
  });

  // ── Form ────────────────────────────────────────────────────────────────────
  readonly target = signal<LimitTarget | null>(null);
  readonly zoneCode = signal('');
  readonly first = signal('');
  readonly second = signal('');
  readonly days = signal('');
  readonly errors = signal<Partial<Record<'zone' | 'first' | 'second' | 'days', string>>>({});
  readonly formError = signal<string | null>(null);
  readonly saving = signal(false);
  /** The zone whose "back to the platform limit" waits for its confirming click. */
  readonly confirmReset = signal<string | null>(null);
  readonly resetting = signal<string | null>(null);

  /**
   * TAS-3710: the zones (GET zones, needs RideZones.View). Read: a new zone limit picks its city from
   * a list, and the table shows names. Empty (no permission or no answer): the code is typed as before.
   */
  readonly zones = signal<RidePricingOption[]>([]);
  /** Zones that don't have their own limit yet (the new-limit list). */
  readonly freeZones = computed(() => {
    const taken = new Set((this.data()?.zones ?? []).map((z) => z.zoneCode));
    return this.zones().filter((z) => !taken.has(z.code));
  });

  ngOnInit(): void {
    this.load();
    this.api.options()?.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({ next: (o) => this.zones.set(o?.zones ?? []), error: () => {} });
  }

  zoneName(code: string | null): string {
    return zoneLabel(this.translate, this.zones(), code);
  }

  load(): void {
    this.status.set('loading');
    this.api
      .limits()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          this.data.set(d);
          this.status.set('ready');
        },
        error: (err) => this.status.set(pageStatusOf(parseRideMoneyError(err))),
      });
  }

  edit(target: LimitTarget): void {
    const d = this.data();
    if (!d) return;
    const cur = target === 'platform' ? d.platform : d.zones.find((z) => z.zoneCode === target) ?? d.platform;
    this.target.set(target);
    this.zoneCode.set(target === 'platform' ? '' : target);
    this.first.set(halalasToInput(cur.firstLimitHalalas));
    this.second.set(halalasToInput(cur.secondLimitHalalas));
    this.days.set(String(cur.maxDebtAgeDays || ''));
    this.errors.set({});
    this.formError.set(null);
    this.confirmReset.set(null);
    // BUG-5222: the dialog's cdkTrapFocus (auto-capture) moves focus to the first limit once the
    // dialog is on the page, and gives it back to the opening button when it closes.
  }

  close(): void {
    if (!this.saving()) this.target.set(null);
  }

  /** BUG-5222: Esc closes the form wherever focus is. An Esc a menu or picker already used is left alone. */
  @HostListener('document:keydown.escape', ['$event'])
  onEscape(e: KeyboardEvent): void {
    if (this.target() !== null && !e.defaultPrevented) this.close();
  }

  save(): void {
    const target = this.target();
    if (target === null || this.saving()) return;
    const R = RIDE_MONEY_RULES;
    const first = riyalsToHalalas(this.first());
    const second = riyalsToHalalas(this.second());
    const days = wholeNumber(this.days());
    const zone = target === 'platform' ? '' : (target || this.zoneCode()).trim();
    const e: Partial<Record<'zone' | 'first' | 'second' | 'days', string>> = {};
    if (target === '' && !/^[a-z0-9_-]{1,50}$/i.test(zone)) e.zone = this.t('d3.ride.money.errors.zoneRequired');
    if (first === null || first < R.limitMinHalalas || first > R.limitMaxHalalas) e.first = this.t('d3.ride.money.errors.firstRange');
    if (second === null || first === null || second < first || second > R.limitMaxHalalas) e.second = this.t('d3.ride.money.errors.secondBelowFirst');
    if (days === null || days < R.ageMinDays || days > R.ageMaxDays) e.days = this.t('d3.ride.money.errors.daysRange');
    this.errors.set(e);
    this.formError.set(null);
    if (Object.keys(e).length) return;

    const body: RideDebtLimitValues = { firstLimitHalalas: first!, secondLimitHalalas: second!, maxDebtAgeDays: days! };
    const req: Observable<RideDebtLimits> = target === 'platform' ? this.api.savePlatformLimit(body) : this.api.saveZoneLimit(zone, body);
    this.saving.set(true);
    req.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (d) => {
        this.saving.set(false);
        this.target.set(null);
        // The relay answers with the limits after the save; an empty answer reads them again.
        if (d.platform.firstLimitHalalas > 0) this.data.set(d);
        else this.load();
        this.toastr.success(this.t('d3.ride.money.limits.saved'));
      },
      error: (err) => {
        this.saving.set(false);
        const pe = parseRideMoneyError(err);
        const text = rideMoneyErrorText(this.translate, pe);
        if (pe.target === 'zone') this.errors.set({ zone: text });
        else this.formError.set(text);
      },
    });
  }

  reset(zoneCode: string): void {
    if (this.confirmReset() !== zoneCode) {
      this.confirmReset.set(zoneCode);
      return;
    }
    this.confirmReset.set(null);
    this.resetting.set(zoneCode);
    this.api
      .removeZoneLimit(zoneCode)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.resetting.set(null);
          this.toastr.success(this.t('d3.ride.money.limits.resetDone', { zone: zoneCode }));
          this.load();
        },
        error: (err) => {
          this.resetting.set(null);
          this.toastr.error(rideMoneyErrorText(this.translate, parseRideMoneyError(err)));
        },
      });
  }

  sar(h: number): string {
    return sar(h);
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}

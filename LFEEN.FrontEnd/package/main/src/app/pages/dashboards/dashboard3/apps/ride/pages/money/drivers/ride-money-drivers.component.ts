import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription } from 'rxjs';
import { hasPermission } from 'src/app/guards/page-access';
import { LoginService } from '../../../../../services/login/login.service';
import { RIDE_LEDGER_FILTERS, RIDE_MONEY_RULES, RideLedgerDriver, RideLedgerFilter, RideMoneyPage } from '../../../interfaces/ride-money.model';
import { RideMoneyApi } from '../../../services/ride-money.service';
import { RideMoneyPageStatus, pageStatusOf, parseRideMoneyError } from '../../../utils/ride-money-errors';
import { RideRiyalComponent } from '../../../components/ride-riyal.component';
import { rideSafetyInitials } from '../../safety/ride-safety-format';
import { RidePricingOption } from '../../../interfaces/ride-pricing.model';
import { driverDebtTone, moneyDay, moneyText, sar, zoneLabel } from '../ride-money-format';

/**
 * TAS-3709: the captains with ledger entries (GET driver-ledger/drivers), the most owing first.
 * ?filter= (debt | blocked | flagged) and ?page= in the URL. A row opens the captain's ledger;
 * the name goes along in the navigation state, since the ledger's answer has no name.
 */
@Component({
  selector: 'app-ride-money-drivers',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, RideRiyalComponent],
  templateUrl: './ride-money-drivers.component.html',
  styleUrls: ['../../safety/ride-safety.component.scss', '../ride-money.component.scss'],
})
export class RideMoneyDriversComponent implements OnInit {
  private api = inject(RideMoneyApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);
  private login = inject(LoginService);

  readonly filters = RIDE_LEDGER_FILTERS;
  /** TAS-3739: the declarations page needs RideSupport.View; without it the count shows as plain text. */
  readonly canOpenDeclarations = computed(() => hasPermission(this.login.permissions(), 'RideSupport.View'));
  readonly status = signal<RideMoneyPageStatus>('loading');
  readonly filter = signal<RideLedgerFilter>('');
  readonly pageNo = signal(1);
  readonly data = signal<RideMoneyPage<RideLedgerDriver> | null>(null);
  readonly items = computed(() => this.data()?.items ?? []);
  readonly pages = computed(() => {
    const d = this.data();
    return d ? Math.max(1, Math.ceil(d.totalCount / d.pageSize)) : 1;
  });

  /** TAS-3710: zone names for the city column (best effort: empty without RideZones.View, codes show). */
  readonly zones = signal<RidePricingOption[]>([]);

  private sub: Subscription | null = null;

  ngOnInit(): void {
    this.api.options()?.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({ next: (o) => this.zones.set(o?.zones ?? []), error: () => {} });
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((p) => {
      const f = (p.get('filter') ?? '') as RideLedgerFilter;
      const n = Number(p.get('page'));
      this.filter.set(RIDE_LEDGER_FILTERS.includes(f) ? f : '');
      this.pageNo.set(Number.isInteger(n) && n > 1 ? n : 1);
      this.load();
    });
  }

  load(): void {
    this.status.set('loading');
    this.sub?.unsubscribe();
    this.sub = this.api
      .drivers(this.filter(), this.pageNo(), RIDE_MONEY_RULES.pageSize)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          this.data.set(d);
          this.status.set('ready');
        },
        error: (err) => this.status.set(pageStatusOf(parseRideMoneyError(err))),
      });
  }

  setFilter(f: RideLedgerFilter): void {
    if (f === this.filter()) return;
    this.router.navigate([], { relativeTo: this.route, queryParams: { filter: f || null, page: null }, queryParamsHandling: 'merge' });
  }

  goPage(n: number): void {
    const page = Math.min(Math.max(1, n), this.pages());
    this.router.navigate([], { relativeTo: this.route, queryParams: { page: page > 1 ? page : null }, queryParamsHandling: 'merge' });
  }

  open(d: RideLedgerDriver): void {
    this.router.navigate(['captains', d.driverId], { relativeTo: this.route, state: { driverName: d.name } });
  }

  /** TAS-3739: the captain's declarations in the last 30 days (the page's default period). */
  openDeclarations(d: RideLedgerDriver, event: Event): void {
    event.stopPropagation();
    this.router.navigate(['../payment-declarations'], { relativeTo: this.route, queryParams: { driverId: d.driverId } });
  }

  onRowKey(event: KeyboardEvent, d: RideLedgerDriver): void {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.open(d);
    }
  }

  filterLabel(f: RideLedgerFilter): string {
    return this.translate.instant(`d3.ride.money.drivers.filters.${f || 'all'}`);
  }

  statusLabel(key: string): string {
    return moneyText(this.translate, 'driverStatus', key);
  }

  tone(key: string): string {
    return driverDebtTone(key);
  }

  initials(name: string): string {
    return rideSafetyInitials(name);
  }

  sar(h: number): string {
    return sar(h);
  }

  city(code: string | null): string {
    return zoneLabel(this.translate, this.zones(), code);
  }

  day(utc: string | null): string {
    return moneyDay(this.translate, utc);
  }
}

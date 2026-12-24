import { Component, DestroyRef, OnInit, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { RideMoneyDriversComponent } from './drivers/ride-money-drivers.component';
import { RideMoneyDebtsComponent } from './debts/ride-money-debts.component';
import { RideMoneyLimitsComponent } from './limits/ride-money-limits.component';

export type RideMoneyTab = 'captains' | 'debts' | 'limits';
export const RIDE_MONEY_TABS: RideMoneyTab[] = ['captains', 'debts', 'limits'];

/**
 * TAS-3709: «صندوق لفين رايد المالي» (/d3/ride/money, RideFinance.View): three tabs in the URL
 * (?tab=captains|debts|limits): the captains' ledgers, the riders' debts and the debt limits.
 * Writing needs RideFinance.Manage; each tab hides its buttons without it.
 */
@Component({
  selector: 'app-ride-money',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, RideMoneyDriversComponent, RideMoneyDebtsComponent, RideMoneyLimitsComponent],
  templateUrl: './ride-money.component.html',
  styleUrls: ['../safety/ride-safety.component.scss', './ride-money.component.scss'],
})
export class RideMoneyComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  readonly tabs = RIDE_MONEY_TABS;
  readonly tab = signal<RideMoneyTab>('captains');

  readonly icons: Record<RideMoneyTab, string> = { captains: 'users', debts: 'receipt', limits: 'gauge' };

  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((p) => {
      const t = p.get('tab') as RideMoneyTab;
      this.tab.set(RIDE_MONEY_TABS.includes(t) ? t : 'captains');
    });
  }

  setTab(t: RideMoneyTab): void {
    if (t === this.tab()) return;
    // Each tab keeps its own filters in the URL; a new tab starts clean.
    this.router.navigate([], { relativeTo: this.route, queryParams: { tab: t === 'captains' ? null : t } });
  }
}

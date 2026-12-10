import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { LfeenPaymentsService } from '../../../services/lfeen-payments.service';
import { isForbiddenError, transportErrorMessage } from '../../../utils/transport-error.util';
import { LpNavComponent } from '../lp-nav/lp-nav.component';
import { LpRiyalComponent } from '../lp-riyal/lp-riyal.component';
import { LpListBarComponent } from '../lp-list/lp-list-bar.component';
import { LpPagerComponent } from '../lp-list/lp-pager.component';
import {
  EMPTY_LIST_STATE, LpListState, hasListFilters, listQuery, listStateKey, listStateParams, readListState,
} from '../lp-list/lp-list-state';
import {
  LFEEN_PAY_ERRORS, PayClient, PayRefund, REFUND_REASONS, REFUND_STATUSES, isModuleOff, lpDate, lpErrorCode, lpRiyals,
  lpServerMessage, lpTone, lpValueKey,
} from '../lfeen-payments.model';

/**
 * TAS-3055 / contract v2 §8.1 — refunds a page at a time: status, system, merchant, Riyadh days,
 * and a search on re_…, the payment's pi_…, the system's reference or HyperPay's id.
 * A pending refund is waiting for the gateway's final answer; its money is held, never sent twice.
 */
@Component({
  selector: 'app-lp-refunds-list',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, LpNavComponent,
    LpRiyalComponent, LpListBarComponent, LpPagerComponent],
  templateUrl: './refunds-list.component.html',
  styleUrl: './refunds-list.component.scss',
})
export class LpRefundsListComponent implements OnInit {
  private service = inject(LfeenPaymentsService);
  private translate = inject(TranslateService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  readonly statuses = REFUND_STATUSES;

  state: LpListState = { ...EMPTY_LIST_STATE };
  rows: PayRefund[] = [];
  total = 0;
  pages = 0;
  clients: PayClient[] = [];
  loading = false;
  /** 'unavailable' = the module works but this route isn't in the Admin API yet. */
  loadError: 'error' | 'forbidden' | 'off' | 'unavailable' | 'filter' | null = null;
  errorText = '';
  private urlKey = '';
  private loadSub?: Subscription;

  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const s = readListState(q, REFUND_STATUSES);
      const key = listStateKey(s);
      if (key === this.urlKey) return;
      this.urlKey = key;
      this.state = s;
      this.load();
    });
    this.service.clients().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => (this.clients = list ?? []),
      error: () => { /* the system filter just lists nothing */ },
    });
  }

  get lang(): string {
    return this.translate.currentLang || 'ar';
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  get filtered(): boolean {
    return hasListFilters(this.state);
  }

  load(): void {
    this.loadSub?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.loadSub = this.service.refunds(listQuery(this.state)).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: p => {
        this.loading = false;
        this.rows = p.items;
        this.total = p.totalCount;
        this.pages = p.totalPages;
        if (!p.items.length && this.state.page > 1 && p.totalPages > 0) this.update({ page: p.totalPages });
      },
      error: err => {
        this.loading = false;
        this.rows = [];
        this.total = 0;
        this.pages = 0;
        if (lpErrorCode(err) === LFEEN_PAY_ERRORS.filterInvalid) {
          this.loadError = 'filter';
          this.errorText = lpServerMessage(err);
          return;
        }
        if (isModuleOff(err)) {
          this.explainNotFound();
          return;
        }
        this.loadError = isForbiddenError(err) ? 'forbidden' : 'error';
        this.errorText = transportErrorMessage(err, this.translate) ?? '';
      },
    });
  }

  /** A bare 404: the whole module off, or only this route missing — the spinner stays until we know. */
  private explainNotFound(): void {
    this.loading = true;
    this.loadSub = this.service.notFoundReason().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(r => {
      this.loading = false;
      this.loadError = r;
    });
  }

  update(patch: Partial<LpListState>): void {
    const next = { ...this.state, ...patch };
    if (!('page' in patch)) next.page = 1;
    this.router.navigate([], { relativeTo: this.route, queryParams: listStateParams(next), replaceUrl: true });
  }

  toggleStatus(s: string): void {
    const has = this.state.status.includes(s);
    this.update({ status: has ? this.state.status.filter(x => x !== s) : [...this.state.status, s] });
  }

  resetFilters(): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
  }

  openPayment(r: PayRefund, e?: Event): void {
    e?.stopPropagation();
    if (r.paymentIntentPublicId) this.router.navigate([this.lang, 'd3', 'lfeen-payments', 'payments', r.paymentIntentPublicId]);
  }

  openMerchant(r: PayRefund, e: Event): void {
    e.stopPropagation();
    if (r.merchantKey) this.router.navigate([this.lang, 'd3', 'lfeen-payments', 'merchants', r.merchantKey]);
  }

  tone(s: string | null | undefined): string {
    return lpTone(s);
  }

  statusKey(s: string): string | null {
    return lpValueKey('refundStatus', s, REFUND_STATUSES);
  }

  reasonKey(r: string | null | undefined): string | null {
    return lpValueKey('refundReason', r, REFUND_REASONS);
  }

  riyals(h: number | null | undefined): string {
    return lpRiyals(h, this.lang);
  }

  date(v: string | null | undefined): string {
    return lpDate(v, this.lang, true);
  }

  errorKey(): string {
    return this.loadError === 'forbidden' ? 'd3.state.forbidden'
      : this.loadError === 'filter' ? 'd3.lfeenPayments.errors.filterInvalid'
      : 'd3.state.loadError';
  }
}

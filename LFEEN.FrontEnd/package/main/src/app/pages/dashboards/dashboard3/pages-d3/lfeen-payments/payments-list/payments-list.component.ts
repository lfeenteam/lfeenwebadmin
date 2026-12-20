import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { RowLinkService } from 'src/app/services/row-link.service';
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
  INTENT_CHANNELS, INTENT_FAILURE_CODES, INTENT_STATUSES, PayClient, PayIntent, isModuleOff, lpDate, lpErrorCode, lpIntentMethod,
  lpRiyals, lpServerMessage, lpTone, lpValueKey, LFEEN_PAY_ERRORS,
} from '../lfeen-payments.model';

/**
 * TAS-3055 / contract v2 §7.1 — payment intents a page at a time: status (several), channel,
 * system, merchant, Riyadh days on creation, and a search on pi_…, the merchant reference or
 * HyperPay's transaction id. Every filter lives in the URL. LfeenPayments.View.
 */
@Component({
  selector: 'app-lp-payments-list',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, LpNavComponent,
    LpRiyalComponent, LpListBarComponent, LpPagerComponent],
  templateUrl: './payments-list.component.html',
  styleUrl: './payments-list.component.scss',
})
export class LpPaymentsListComponent implements OnInit {
  private service = inject(LfeenPaymentsService);
  private translate = inject(TranslateService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private rowLinks = inject(RowLinkService);
  private destroyRef = inject(DestroyRef);

  readonly statuses = INTENT_STATUSES;
  readonly channels = INTENT_CHANNELS;

  state: LpListState = { ...EMPTY_LIST_STATE };
  rows: PayIntent[] = [];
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
      const s = readListState(q, INTENT_STATUSES, 'channel', INTENT_CHANNELS);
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
    this.loadSub = this.service.paymentIntents(listQuery(this.state), { channel: this.state.extra || null })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: p => {
          this.loading = false;
          this.rows = p.items;
          this.total = p.totalCount;
          this.pages = p.totalPages;
          // A page past the end (rows removed since): go to the last one.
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

  /** Writes the state to the URL; the URL subscription loads. A filter change goes back to page 1. */
  update(patch: Partial<LpListState>): void {
    const next = { ...this.state, ...patch };
    if (!('page' in patch)) next.page = 1;
    this.router.navigate([], { relativeTo: this.route, queryParams: listStateParams(next, 'channel'), replaceUrl: true });
  }

  toggleStatus(s: string): void {
    const has = this.state.status.includes(s);
    this.update({ status: has ? this.state.status.filter(x => x !== s) : [...this.state.status, s] });
  }

  setChannel(c: string): void {
    this.update({ extra: this.state.extra === c ? '' : c });
  }

  resetFilters(): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
  }

  private paymentTree(p: PayIntent) {
    return this.router.createUrlTree([this.lang, 'd3', 'lfeen-payments', 'payments', p.publicId || p.id]);
  }

  /** The row's real address, for its link (BUG-4026). */
  paymentHref(p: PayIntent): string {
    return this.rowLinks.href(this.paymentTree(p));
  }

  open(p: PayIntent, event?: Event): void {
    this.rowLinks.open(this.paymentTree(p), event);
  }

  openMerchant(p: PayIntent, e: Event): void {
    e.stopPropagation();
    if (p.merchantKey) this.router.navigate([this.lang, 'd3', 'lfeen-payments', 'merchants', p.merchantKey]);
  }

  // ===== Display =====

  tone(s: string | null | undefined): string {
    return lpTone(s);
  }

  statusKey(s: string): string | null {
    return lpValueKey('intentStatus', s, INTENT_STATUSES);
  }

  channelKey(c: string | null | undefined): string | null {
    return lpValueKey('channel', c, INTENT_CHANNELS);
  }

  failureKey(c: string | null | undefined): string | null {
    return lpValueKey('failureCode', c, INTENT_FAILURE_CODES);
  }

  /** "VISA •• 0010", "Apple Pay", or the method type's name. */
  method(p: PayIntent): string {
    return lpIntentMethod(p, k => this.translate.instant(k));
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

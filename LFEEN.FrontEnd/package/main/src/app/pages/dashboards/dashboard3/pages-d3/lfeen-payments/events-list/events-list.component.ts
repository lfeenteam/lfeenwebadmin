import { ChangeDetectorRef, Component, DestroyRef, ElementRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subject, Subscription, debounceTime, distinctUntilChanged } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { LfeenPaymentsService } from '../../../services/lfeen-payments.service';
import { LoginService } from '../../../services/login/login.service';
import { isForbiddenError, transportErrorMessage } from '../../../utils/transport-error.util';
import { LpNavComponent } from '../lp-nav/lp-nav.component';
import { LpListBarComponent } from '../lp-list/lp-list-bar.component';
import { LpPagerComponent } from '../lp-list/lp-pager.component';
import { LpEventDialogComponent } from '../event-dialog/event-dialog.component';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import {
  EMPTY_LIST_STATE, LpListState, hasListFilters, listQuery, listStateKey, listStateParams, readListState,
} from '../lp-list/lp-list-state';
import {
  EVENT_DISPLAY_STATUSES, EVENT_FILTER_STATUSES, LFEEN_PAY_ERRORS, PayClient, PayEvent, isModuleOff, lfeenAbilities, lpDate, lpErrorCode,
  lpEventQueued, lpEventStatus, lpRelative, lpServerMessage, lpTone, lpValueKey,
} from '../lfeen-payments.model';
import { lpFocusAfterRender } from '../lp-focus';

/**
 * TAS-3055 / contract v2 §9 — events sent to the connected systems: delivery status, attempts,
 * last error. Search on evt_… or what the event is about (pi_…, re_…, mer_…), plus one exact
 * event type. «إعادة الإرسال» (LfeenPayments.Operations, only when canRedeliver) goes through
 * the event dialog's confirmation.
 */
@Component({
  selector: 'app-lp-events-list',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, LpNavComponent,
    LpListBarComponent, LpPagerComponent, LpEventDialogComponent, AppPluralPipe],
  templateUrl: './events-list.component.html',
  styleUrl: './events-list.component.scss',
})
export class LpEventsListComponent implements OnInit {
  private service = inject(LfeenPaymentsService);
  private translate = inject(TranslateService);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private cdr = inject(ChangeDetectorRef);
  private destroyed = false;

  readonly statuses = EVENT_FILTER_STATUSES;

  state: LpListState = { ...EMPTY_LIST_STATE };
  rows: PayEvent[] = [];
  total = 0;
  pages = 0;
  clients: PayClient[] = [];
  loading = false;
  /** 'unavailable' = the module works but this route isn't in the Admin API yet. */
  loadError: 'error' | 'forbidden' | 'off' | 'unavailable' | 'filter' | null = null;
  errorText = '';

  opened: PayEvent | null = null;
  openConfirming = false;

  private type$ = new Subject<string>();
  private urlKey = '';
  private loadSub?: Subscription;

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => (this.destroyed = true));
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const s = readListState(q, EVENT_FILTER_STATUSES, 'type');
      const key = listStateKey(s);
      if (key === this.urlKey) return;
      this.urlKey = key;
      this.state = s;
      this.load();
    });
    this.type$.pipe(debounceTime(400), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(t => this.update({ extra: t }));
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

  get canRedeliver(): boolean {
    return lfeenAbilities(this.login.permissions()).operations;
  }

  load(): void {
    this.loadSub?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.loadSub = this.service.events(listQuery(this.state), { type: this.state.extra || null })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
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
    this.router.navigate([], { relativeTo: this.route, queryParams: listStateParams(next, 'type'), replaceUrl: true });
  }

  toggleStatus(s: string): void {
    const has = this.state.status.includes(s);
    this.update({ status: has ? this.state.status.filter(x => x !== s) : [...this.state.status, s] });
  }

  onType(v: string): void {
    this.type$.next(v.trim());
  }

  resetFilters(): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: {}, replaceUrl: true });
  }

  open(e: PayEvent, confirm = false, ev?: Event): void {
    ev?.stopPropagation();
    this.openConfirming = confirm;
    this.opened = e;
  }

  onRedelivered(e: PayEvent): void {
    this.rows = this.rows.map(r => (r.id === e.id ? { ...r, ...e } : r));
  }

  /**
   * The dialog gives focus back to what opened it; when that was the row's «إعادة الإرسال», the
   * button is gone after a redelivery, so focus falls on <body> — put it on the event's row then (BUG-4112).
   */
  closeDialog(): void {
    const raw = this.opened?.id;
    this.opened = null;
    if (raw == null || raw === '') return;
    const id = String(raw); // the API may answer a numeric id; the attribute is always text
    lpFocusAfterRender({
      cdr: this.cdr,
      alive: () => !this.destroyed,
      target: () => Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('tr[data-event-id]'))
        .find(r => r.getAttribute('data-event-id') === id),
    });
  }

  tone(s: string | null | undefined): string {
    return lpTone(s);
  }

  statusKey(s: string): string | null {
    return lpValueKey('deliveryStatus', s, EVENT_DISPLAY_STATUSES);
  }

  /** A filter chip's label: «لن تُرسَل» is short on the chip; the row pill keeps the long text (TAS-3599). */
  chipKey(s: string): string {
    return s === 'undeliverable' ? 'd3.lfeenPayments.events.filterUndeliverable' : 'd3.lfeenPayments.deliveryStatus.' + s;
  }

  /** The pill's value: `pending` that will never be sent shows as «لن يُرسل» (BUG-4162). */
  shown(e: PayEvent): string {
    return lpEventStatus(e);
  }

  queued(e: PayEvent): boolean {
    return lpEventQueued(e);
  }

  date(v: string | null | undefined): string {
    return lpDate(v, this.lang, true);
  }

  relative(v: string | null | undefined): string {
    return lpRelative(v, this.lang);
  }

  errorKey(): string {
    return this.loadError === 'forbidden' ? 'd3.state.forbidden'
      : this.loadError === 'filter' ? 'd3.lfeenPayments.errors.filterInvalid'
      : 'd3.state.loadError';
  }
}

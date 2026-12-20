import { CommonModule } from '@angular/common';
import { ChangeDetectorRef, Component, DestroyRef, ElementRef, OnInit, computed, inject, signal, viewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, NavigationEnd, Router, RouterModule } from '@angular/router';
import {
  EMPTY,
  Subject,
  Subscription,
  catchError,
  distinctUntilChanged,
  filter,
  map,
  merge,
  switchMap,
  tap,
} from 'rxjs';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AppPluralPipe, translatePlural } from 'src/app/pipes/app-plural.pipe';
import { TablerIconsModule } from 'angular-tabler-icons';
import { CoreService } from 'src/app/services/core.service';
import { actionErrorMessage, extractApiErrorMessage, isRecordGoneError } from '../../utils/api-error.util';
import {
  PlatformOfferDetail,
  PlatformOfferStatistics,
  normalizeDisplayChannel,
} from './interfaces/platform-offer.model';
import { PlatformOffersService } from './services/platform-offers.service';
import { OFFER_DAYS, daysFromApi, happyHourWindow, isOfferId, toHhmm } from './platform-offer.validators';
import { offerPeriodLabel, offerPeriodPct } from './platform-offer-period';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { appLocale } from 'src/app/utils/locale-format.util';
import { PermissionService } from '../../services/permission.service';
import { canToggleActive } from 'src/app/guards/page-access';
import { MatDialog } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { OfferConfirmDialogComponent } from './components/offer-confirm-dialog/offer-confirm-dialog.component';
import { CopyService } from '../../services/copy.service';
import { captureDialogTrigger, refocusDialogTrigger } from 'src/app/utils/dialog-trigger-focus.util';
import { RovingFocusDirective } from '../../directives/roving-focus.directive';
import { PageTitleOverrideService } from '../../services/page-title-override.service';
@Component({
  selector: 'app-platform-offer-detail',
  standalone: true,
  imports: [CommonModule, RouterModule, TranslateModule, TablerIconsModule, DashboardEmptyComponent, AppPluralPipe, RovingFocusDirective],
  templateUrl: './platform-offer-detail.component.html',
  styleUrls: ['./platform-offers.component.scss', './platform-offers-layout.scss'],
})
export class PlatformOfferDetailComponent implements OnInit {
  private readonly copier = inject(CopyService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private service = inject(PlatformOffersService);
  private core = inject(CoreService);
  private tr = inject(TranslateService);
  private perms = inject(PermissionService);
  private dialog = inject(MatDialog);
  private toastr = inject(ToastrService);
  private cdr = inject(ChangeDetectorRef);
  private pageTitleOverride = inject(PageTitleOverrideService);
  /** The offer's name in the hero: where focus goes when the action button is gone (BUG-3676). */
  private heading = viewChild<ElementRef<HTMLElement>>('heading');
  /** The button that opened the last confirm dialog, focused again once the silent reload lands. */
  private pendingFocus: HTMLElement | null = null;
  /** An activate / deactivate / delete request is in flight. */
  busy = signal(false);
  dir = computed(() => this.core.getOptionsSignal()().dir);
  /** BUG-2739 / BUG-4090: each action shows only with its own PlatformOffers.* permission. */
  readonly can = computed(() => this.perms.actions('platformoffers'));
  /**
   * The activate/deactivate button for the offer in its current state.
   * BUG-4121: never for an expired offer — same rule as the list's ⋮ menu.
   */
  canToggle(o: PlatformOfferDetail): boolean {
    return !o.isExpired && canToggleActive(this.can(), o.isActive);
  }
  /** Whether the hero shows any action at all. */
  hasActions(o: PlatformOfferDetail): boolean {
    return this.can().update || this.can().delete || this.canToggle(o);
  }
  /**
   * BUG-4120: GET platform-offers/{id}/stats needs its own PlatformOffers.ViewUsage
   * (PlatformOffers.View alone gets 403), so the statistics tab shows only with it.
   */
  readonly canViewUsage = computed(() => this.perms.has('platformoffers.viewusage'));
  readonly tabs = computed(() =>
    ['overview', 'rules', 'units', 'content', ...(this.canViewUsage() ? ['statistics'] : [])],
  );
  id = 0;
  offer = signal<PlatformOfferDetail | null>(null);
  stats = signal<PlatformOfferStatistics | null>(null);
  /**
   * BUG-4120: where the statistics request stands. `idle` = not asked yet: the stats are
   * only requested once the tab is opened, never on page load.
   */
  statsState = signal<'idle' | 'loading' | 'ready' | 'error' | 'forbidden'>('idle');
  statsError = signal('');
  private statsSub?: Subscription;
  loading = signal(true);
  error = signal('');
  /** BUG-2991: the id is not an offer (bad id in the URL, or the server answered 404). */
  notFound = signal(false);
  tab = signal('overview');
  /** The tab on screen: statistics falls back to overview if ViewUsage is gone. */
  readonly activeTab = computed(() =>
    this.tab() === 'statistics' && !this.canViewUsage() ? 'overview' : this.tab(),
  );
  private destroyRef = inject(DestroyRef);
  /** `true` = silent: keep the page on screen (no spinner) so its buttons keep their focus. */
  private reload$ = new Subject<boolean>();
  /**
   * Follows the id in the URL: going from /platform-offers/2 to /50 (address bar,
   * back/forward) reuses this component, so the offer is reloaded on every id change.
   */
  ngOnInit() {
    const id$ = this.route.paramMap.pipe(
      map((p) => Number(p.get('id'))),
      distinctUntilChanged(),
      tap((id) => {
        this.id = id;
        this.offer.set(null);
        this.resetStats();
        this.tab.set('overview');
        // BUG-4391: never leave the previous offer's name in the header while the next one loads.
        this.applyHeaderTitle();
      }),
    );
    merge(
      id$.pipe(map((id) => ({ id, silent: false }))),
      this.reload$.pipe(map((silent) => ({ id: this.id, silent }))),
    )
      .pipe(
        // A newer id cancels the requests of the previous one, so a late answer
        // for the old offer never lands on the new one.
        switchMap(({ id, silent }) => {
          this.error.set('');
          this.notFound.set(false);
          // Offer ids are whole numbers: anything else (e.g. a GUID) can't be an offer,
          // so don't ask the server for "platform-offers/NaN".
          if (!isOfferId(id)) {
            this.notFound.set(true);
            this.loading.set(false);
            this.applyHeaderTitle();
            return EMPTY;
          }
          if (!silent) this.loading.set(true);
          return this.service.get(id).pipe(
            tap({
              next: (o) => {
                this.offer.set(o);
                this.loading.set(false);
                this.applyHeaderTitle();
                this.settleFocus();
                // Stats already asked for (tab opened before): refresh them with the offer,
                // keeping the current numbers on screen meanwhile.
                if (this.statsState() !== 'idle') this.loadStats(true);
              },
              error: (e) => {
                this.pendingFocus = null;
                this.loading.set(false);
                if (e?.status === 404) {
                  this.notFound.set(true);
                  this.applyHeaderTitle();
                  return;
                }
                this.error.set(
                  extractApiErrorMessage(
                    e,
                    this.tr.instant('d3.platformOffers.errors.detail'),
                  ),
                );
                this.loading.set(false);
                this.applyHeaderTitle();
              },
            }),
            catchError(() => EMPTY),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe();
    // dashboard3 clears the header title on every NavigationEnd (subscribed before this page, so it
    // runs first). A navigation that keeps this page — e.g. switching ar ⇄ en only changes the
    // URL's language — would otherwise leave the header without the offer's name.
    merge(
      this.router.events.pipe(filter((e) => e instanceof NavigationEnd)),
      this.tr.onLangChange,
    )
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.applyHeaderTitle());
    this.destroyRef.onDestroy(() => {
      this.statsSub?.unsubscribe();
      this.pageTitleOverride.clear();
    });
  }

  /**
   * BUG-4391: the header shows "Platform Offers › <offer name>" once the offer is on screen;
   * otherwise (loading, error, not found) the route's own "Offer details" title.
   */
  private applyHeaderTitle() {
    const o = this.offer();
    if (!o || this.notFound() || this.error()) {
      this.pageTitleOverride.clear();
      return;
    }
    const ar = this.lang() !== 'en';
    const own = ar ? o.internalNameAr : o.internalNameEn;
    const other = ar ? o.internalNameEn : o.internalNameAr;
    // An empty name in this language falls back to the other one, then to the route's title.
    this.pageTitleOverride.set(own?.trim() || other);
  }
  load(silent = false) {
    this.reload$.next(silent);
  }

  selectTab(t: string) {
    this.tab.set(t);
    if (t === 'statistics' && this.statsState() === 'idle') this.loadStats();
  }

  /**
   * BUG-4120: loads the statistics tab. A failure is shown (403 = no permission, anything
   * else = error + retry) instead of leaving the spinner on for good. `silent` keeps the
   * numbers already on screen, and a failed silent refresh leaves them as they are.
   */
  loadStats(silent = false) {
    this.statsSub?.unsubscribe();
    if (!this.canViewUsage() || !isOfferId(this.id)) return;
    const keep = silent && this.statsState() === 'ready';
    if (!keep) {
      this.statsState.set('loading');
      this.statsError.set('');
    }
    this.statsSub = this.service.stats(this.id).subscribe({
      next: (s) => {
        this.stats.set(s);
        this.statsState.set('ready');
      },
      error: (e) => {
        if (keep) return;
        if (e?.status === 403) {
          this.statsState.set('forbidden');
          return;
        }
        this.statsError.set(extractApiErrorMessage(e, this.tr.instant('d3.platformOffers.errors.stats')));
        this.statsState.set('error');
      },
    });
  }

  /** A newer offer id: drop the old stats and cancel a request still in flight for them. */
  private resetStats() {
    this.statsSub?.unsubscribe();
    this.statsSub = undefined;
    this.stats.set(null);
    this.statsState.set('idle');
    this.statsError.set('');
  }

  /**
   * BUG-3676: the action buttons are disabled by `busy` once the dialog closes, so
   * MatDialog's own restoreFocus would land on <body>. Focus goes back to the button
   * by hand, or to the offer's name when that button is gone.
   */
  private restoreActionFocus(trigger: HTMLElement | null) {
    refocusDialogTrigger(trigger, this.cdr);
    if (!trigger || document.activeElement !== trigger) this.heading()?.nativeElement.focus();
  }

  /** After a silent reload, re-focus the action button if the new data removed or disabled it. */
  private settleFocus() {
    const trigger = this.pendingFocus;
    this.pendingFocus = null;
    if (!trigger) return;
    this.cdr.detectChanges();
    const active = document.activeElement;
    // Only when focus was lost — never steal it from wherever the admin has moved on to.
    if (active && active !== document.body && active.isConnected) return;
    this.restoreActionFocus(trigger);
  }

  // ── Actions (same endpoints and confirm dialogs as the list) ──

  toggle(o: PlatformOfferDetail) {
    if (!this.canToggle(o) || this.busy()) return;
    const activating = !o.isActive;
    const trigger = captureDialogTrigger();
    this.dialog.open(OfferConfirmDialogComponent, {
      width: '440px',
      maxWidth: '95vw',
      panelClass: 'custom-confirm-dialog',
      // The button is disabled by `busy` right after closing, so focus is put back by hand.
      restoreFocus: false,
      data: {
        title: activating ? 'd3.platformOffers.confirm.activateTitle' : 'd3.platformOffers.confirm.deactivateTitle',
        message: activating ? 'd3.platformOffers.confirm.activateMessage' : 'd3.platformOffers.confirm.deactivateMessage',
        confirmLabel: activating ? 'd3.platformOffers.confirm.activateAction' : 'd3.platformOffers.confirm.deactivateAction',
        icon: activating ? 'player-play' : 'player-pause',
        tone: activating ? 'success' : 'warning',
      },
    }).afterClosed().subscribe((confirmed) => {
      if (!confirmed) {
        this.restoreActionFocus(trigger);
        return;
      }
      this.busy.set(true);
      this.service.setActive(o.id, activating).subscribe({
        next: () => {
          this.busy.set(false);
          this.restoreActionFocus(trigger);
          this.toastr.success(this.tr.instant('d3.platformOffers.saved'));
          // Silent: the hero stays on screen, so the button keeps its focus while it updates.
          this.pendingFocus = trigger;
          this.load(true);
        },
        error: (e) => this.onActionError(e, trigger),
      });
    });
  }

  /**
   * Shared by toggle and delete. BUG-4375: when the offer was deleted from another tab, reload it —
   * the 404 of that reload shows the page's "offer not found" state instead of a dead offer.
   */
  private onActionError(e: unknown, trigger: HTMLElement | null) {
    this.busy.set(false);
    this.restoreActionFocus(trigger);
    if (isRecordGoneError(e)) {
      this.toastr.error(this.tr.instant('d3.platformOffers.notFoundTitle'));
      this.load(true);
      return;
    }
    this.toastr.error(actionErrorMessage(e, this.tr, 'd3.platformOffers.errors.action')); // BUG-3836
  }

  remove() {
    if (!this.can().delete || this.busy()) return;
    const trigger = captureDialogTrigger();
    this.dialog.open(OfferConfirmDialogComponent, {
      width: '440px',
      maxWidth: '95vw',
      panelClass: 'custom-confirm-dialog',
      restoreFocus: false,
      data: {
        title: 'd3.platformOffers.confirm.deleteTitle',
        message: 'd3.platformOffers.confirm.deleteMessage',
        confirmLabel: 'd3.platformOffers.confirm.deleteAction',
        icon: 'trash',
        tone: 'danger',
      },
    }).afterClosed().subscribe((confirmed) => {
      if (!confirmed) {
        this.restoreActionFocus(trigger);
        return;
      }
      this.busy.set(true);
      this.service.delete(this.id).subscribe({
        next: () => { this.busy.set(false); this.toastr.success(this.tr.instant('d3.platformOffers.deleted')); this.router.navigate(this.listLink()); },
        error: (e) => this.onActionError(e, trigger),
      });
    });
  }

  // ── Layout helpers (display only) ──

  get currencyIconSrc(): string {
    return this.dir() === 'ltr' ? './assets/images/logos/saudi-riyal-en.svg' : './assets/images/logos/saudi-riyal.svg';
  }

  copyCode(code: string) {
    this.copier.copy(code, { successKey: 'd3.platformOffers.layout.codeCopied' });
  }

  discountText(o: PlatformOfferDetail): string {
    return o.discountType === 'Percentage' ? `${o.discountValue}%` : this.amount(o.discountValue);
  }

  tabIcon(t: string): string {
    return ({ overview: 'layout-grid', rules: 'adjustments', units: 'home', content: 'file-text', statistics: 'chart-bar' } as Record<string, string>)[t] ?? 'circle';
  }

  overviewFacts(o: PlatformOfferDetail): { icon: string; label: string; value: string }[] {
    return [
      { icon: o.triggerType === 'Coupon' ? 'ticket' : 'bolt', label: 'd3.platformOffers.fields.trigger', value: this.enumLabel(o.triggerType) },
      { icon: 'discount', label: 'd3.platformOffers.fields.discountType', value: this.enumLabel(o.discountType) },
      { icon: 'home', label: 'd3.platformOffers.fields.appliedTo', value: this.enumLabel(o.appliedTo) },
      { icon: 'calendar', label: 'd3.platformOffers.fields.start', value: this.formatDateTime(o.offerStartDate) },
      { icon: 'calendar-due', label: 'd3.platformOffers.fields.end', value: this.formatDateTime(o.offerEndDate) },
      { icon: 'share', label: 'd3.platformOffers.fields.channel', value: this.channelLabel(o.displayChannel) },
    ];
  }

  /** "6,0" (API numbers, 0 = Sunday) → ["السبت", "الأحد"]; "All" or no value → ["كل الأيام"] (BUG-3955). */
  dayList(value: string | number | null | undefined): string[] {
    const names = daysFromApi(value);
    if (!names) return [this.tr.instant('d3.platformOffers.weekDays.All')];
    return names.split(',').map((p) => {
      const day = OFFER_DAYS.find((d) => d.toLowerCase() === p.toLowerCase());
      return day ? this.tr.instant(`d3.platformOffers.weekDays.${day}`) : p;
    });
  }

  /** Counted in Saudi calendar days — the end day is live until midnight Riyadh (BUG-4185). */
  periodPct(o: PlatformOfferDetail): number {
    return offerPeriodPct(o);
  }

  periodLabel(o: PlatformOfferDetail): string {
    const p = offerPeriodLabel(o);
    const key = `d3.platformOffers.layout.${p.key}`;
    return 'count' in p ? translatePlural(this.tr, key, p.count) : this.tr.instant(key);
  }

  monthPct(s: PlatformOfferStatistics, which: 'current' | 'previous'): number {
    const max = Math.max(s.currentMonthRedemptions, s.previousMonthRedemptions, 1);
    return ((which === 'current' ? s.currentMonthRedemptions : s.previousMonthRedemptions) / max) * 100;
  }
  status(o: PlatformOfferDetail) {
    if (o.isExpired) return 'expired';
    if (!o.isActive) return 'inactive';
    return o.statusEn?.trim().toLowerCase() === 'scheduled'
      ? 'scheduled'
      : 'active';
  }
  lang() {
    return this.router.url.split('/')[1] || 'ar';
  }
  editLink() {
    return ['/', this.lang(), 'd3', 'platform-offers', this.id, 'edit'];
  }
  listLink() {
    return ['/', this.lang(), 'd3', 'platform-offers'];
  }
  formatDateTime(value?: string | null): string { return this.formatDate(value, true); }
  formatMediumDate(value?: string | null): string { return this.formatDate(value, false); }
  /** Falls back to "—" when the API sends a value we have no label for (e.g. a bare number). */
  enumLabel(value: string | number | null | undefined): string {
    if (value === null || value === undefined || value === '') return '—';
    const key = `d3.platformOffers.enums.${value}`;
    const label = this.tr.instant(key);
    return label === key ? '—' : label;
  }
  /** Accepts both the enum name and the bare number older API builds send ("1" → All). */
  channelLabel(value: unknown): string {
    return this.enumLabel(normalizeDisplayChannel(value));
  }
  /**
   * "Available from 22:00 to 02:00 (next day)". Older offers saved with only one end
   * still show it ("From 18:00") instead of hiding the rule; "—" with no happy hour.
   */
  happyHourLabel(o: PlatformOfferDetail): string {
    const w = happyHourWindow(o.happyHourStart, o.happyHourEnd);
    if (w)
      return this.tr.instant(
        `d3.platformOffers.happyHour.summary${w.overnight ? 'NextDay' : ''}`,
        { start: w.start, end: w.end },
      );
    const start = toHhmm(o.happyHourStart);
    const end = toHhmm(o.happyHourEnd);
    if (start) return this.tr.instant('d3.platformOffers.happyHour.from', { start });
    if (end) return this.tr.instant('d3.platformOffers.happyHour.until', { end });
    return '—';
  }
  /** "6,0" → "السبت، الأحد"; an unknown token is shown as sent so the rule is never hidden. */
  daysLabel(value: string | number | null | undefined): string {
    return this.dayList(value).join(this.dir() === 'rtl' ? '، ' : ', ');
  }
  amount(value: number | null | undefined): string {
    if (value === null || value === undefined) return '—';
    return new Intl.NumberFormat(appLocale(this.dir() === 'rtl' ? 'ar' : 'en')).format(value);
  }
  yesNo(value: boolean | null | undefined): string {
    if (value === null || value === undefined) return '—';
    return this.tr.instant(`d3.platformOffers.${value ? 'yes' : 'no'}`);
  }
  /**
   * The form saves and reloads these dates as wall-clock values (it reads the first 16
   * characters, never converting time zones), so they are shown in UTC to match it —
   * "2026-09-16T00:00:00Z" is 16 Sep, not 3:00 AM Riyadh. A midnight value is a date only.
   */
  private formatDate(value: string | null | undefined, includeTime: boolean): string {
    if (!value) return '—';
    const date = new Date(value);
    if (Number.isNaN(date.getTime())) return '—';
    const midnight = date.getUTCHours() === 0 && date.getUTCMinutes() === 0;
    const options: Intl.DateTimeFormatOptions =
      includeTime && !midnight
        ? { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: 'UTC' }
        : { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' };
    return new Intl.DateTimeFormat(appLocale(this.dir() === 'rtl' ? 'ar' : 'en'), options).format(date);
  }
}

import { CommonModule } from '@angular/common';
import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router, RouterModule } from '@angular/router';
import {
  EMPTY,
  Subject,
  catchError,
  distinctUntilChanged,
  map,
  merge,
  switchMap,
  tap,
} from 'rxjs';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';
import { TablerIconsModule } from 'angular-tabler-icons';
import { CoreService } from 'src/app/services/core.service';
import { extractApiErrorMessage } from '../../utils/api-error.util';
import {
  PlatformOfferDetail,
  PlatformOfferStatistics,
  normalizeDisplayChannel,
} from './interfaces/platform-offer.model';
import { PlatformOffersService } from './services/platform-offers.service';
import { OFFER_DAYS, happyHourWindow, isOfferId, toHhmm } from './platform-offer.validators';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { appLocale } from 'src/app/utils/locale-format.util';
import { PermissionService } from '../../services/permission.service';
import { MatDialog } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { OfferConfirmDialogComponent } from './components/offer-confirm-dialog/offer-confirm-dialog.component';
import { CopyService } from '../../services/copy.service';
@Component({
  selector: 'app-platform-offer-detail',
  standalone: true,
  imports: [CommonModule, RouterModule, TranslateModule, TablerIconsModule, DashboardEmptyComponent],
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
  /** An activate / deactivate / delete request is in flight. */
  busy = signal(false);
  dir = computed(() => this.core.getOptionsSignal()().dir);
  /** BUG-2739: view-only admins don't get the edit button. */
  readonly canManage = computed(() => this.perms.canWrite(['platformoffers', 'offers']));
  id = 0;
  offer = signal<PlatformOfferDetail | null>(null);
  stats = signal<PlatformOfferStatistics | null>(null);
  loading = signal(true);
  error = signal('');
  /** BUG-2991: the id is not an offer (bad id in the URL, or the server answered 404). */
  notFound = signal(false);
  tab = signal('overview');
  private destroyRef = inject(DestroyRef);
  private reload$ = new Subject<void>();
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
        this.stats.set(null);
        this.tab.set('overview');
      }),
    );
    merge(id$, this.reload$.pipe(map(() => this.id)))
      .pipe(
        // A newer id cancels the requests of the previous one, so a late answer
        // for the old offer never lands on the new one.
        switchMap((id) => {
          this.error.set('');
          this.notFound.set(false);
          // Offer ids are whole numbers: anything else (e.g. a GUID) can't be an offer,
          // so don't ask the server for "platform-offers/NaN".
          if (!isOfferId(id)) {
            this.notFound.set(true);
            this.loading.set(false);
            return EMPTY;
          }
          this.loading.set(true);
          return this.service.get(id).pipe(
            tap({
              next: (o) => {
                this.offer.set(o);
                this.loading.set(false);
              },
              error: (e) => {
                this.loading.set(false);
                if (e?.status === 404) {
                  this.notFound.set(true);
                  return;
                }
                this.error.set(
                  extractApiErrorMessage(
                    e,
                    this.tr.instant('d3.platformOffers.errors.detail'),
                  ),
                );
                this.loading.set(false);
              },
            }),
            switchMap(() =>
              this.service.stats(id).pipe(catchError(() => EMPTY)),
            ),
            catchError(() => EMPTY),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe((s) => this.stats.set(s));
  }
  load() {
    this.reload$.next();
  }

  // ── Actions (same endpoints and confirm dialogs as the list) ──

  toggle(o: PlatformOfferDetail) {
    if (!this.canManage() || this.busy()) return;
    const activating = !o.isActive;
    this.dialog.open(OfferConfirmDialogComponent, {
      width: '440px',
      maxWidth: '95vw',
      panelClass: 'custom-confirm-dialog',
      data: {
        title: activating ? 'd3.platformOffers.confirm.activateTitle' : 'd3.platformOffers.confirm.deactivateTitle',
        message: activating ? 'd3.platformOffers.confirm.activateMessage' : 'd3.platformOffers.confirm.deactivateMessage',
        confirmLabel: activating ? 'd3.platformOffers.confirm.activateAction' : 'd3.platformOffers.confirm.deactivateAction',
        icon: activating ? 'player-play' : 'player-pause',
        tone: activating ? 'success' : 'warning',
      },
    }).afterClosed().subscribe((confirmed) => {
      if (!confirmed) return;
      this.busy.set(true);
      this.service.setActive(o.id, activating).subscribe({
        next: () => { this.busy.set(false); this.toastr.success(this.tr.instant('d3.platformOffers.saved')); this.load(); },
        error: (e) => { this.busy.set(false); this.toastr.error(extractApiErrorMessage(e, this.tr.instant('d3.platformOffers.errors.action'))); },
      });
    });
  }

  remove() {
    if (!this.canManage() || this.busy()) return;
    this.dialog.open(OfferConfirmDialogComponent, {
      width: '440px',
      maxWidth: '95vw',
      panelClass: 'custom-confirm-dialog',
      data: {
        title: 'd3.platformOffers.confirm.deleteTitle',
        message: 'd3.platformOffers.confirm.deleteMessage',
        confirmLabel: 'd3.platformOffers.confirm.deleteAction',
        icon: 'trash',
        tone: 'danger',
      },
    }).afterClosed().subscribe((confirmed) => {
      if (!confirmed) return;
      this.busy.set(true);
      this.service.delete(this.id).subscribe({
        next: () => { this.busy.set(false); this.toastr.success(this.tr.instant('d3.platformOffers.deleted')); this.router.navigate(this.listLink()); },
        error: (e) => { this.busy.set(false); this.toastr.error(extractApiErrorMessage(e, this.tr.instant('d3.platformOffers.errors.action'))); },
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

  /** "Sat,Sun" → ["السبت", "الأحد"] for the day chips. */
  dayList(value: string | number | null | undefined): string[] {
    if (value === null || value === undefined || String(value).trim() === '') return [];
    return String(value).split(',').map((p) => p.trim()).filter(Boolean).map((p) => {
      const day = OFFER_DAYS.find((d) => d.toLowerCase() === p.toLowerCase());
      return day ? this.tr.instant(`d3.platformOffers.weekDays.${day}`) : p;
    });
  }

  private time(v?: string | null): number | null {
    if (!v) return null;
    const t = new Date(v).getTime();
    return Number.isNaN(t) ? null : t;
  }

  periodPct(o: PlatformOfferDetail): number {
    const start = this.time(o.offerStartDate), end = this.time(o.offerEndDate);
    if (o.isExpired) return 100;
    if (start === null || end === null || end <= start) return 0;
    return Math.max(0, Math.min(100, ((Date.now() - start) / (end - start)) * 100));
  }

  periodLabel(o: PlatformOfferDetail): string {
    const t = (k: string) => this.tr.instant(`d3.platformOffers.layout.${k}`);
    const tn = (k: string, n: number) => translatePlural(this.tr, `d3.platformOffers.layout.${k}`, n);
    const day = 86_400_000;
    const start = this.time(o.offerStartDate), end = this.time(o.offerEndDate), now = Date.now();
    if (o.isExpired || (end !== null && end < now)) return t('ended');
    if (!o.isActive) return t('stopped');
    if (start !== null && start > now) return tn('startsIn', Math.ceil((start - now) / day));
    if (end !== null) return tn('daysLeft', Math.max(1, Math.ceil((end - now) / day)));
    return t('noEnd');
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
  /** "Sat,Sun" → "السبت، الأحد"; an unknown token is shown as sent so the rule is never hidden. */
  daysLabel(value: string | number | null | undefined): string {
    if (value === null || value === undefined || String(value).trim() === '') return '—';
    const sep = this.dir() === 'rtl' ? '، ' : ', ';
    return String(value)
      .split(',')
      .map((p) => p.trim())
      .filter(Boolean)
      .map((p) => {
        const day = OFFER_DAYS.find((d) => d.toLowerCase() === p.toLowerCase());
        return day ? this.tr.instant(`d3.platformOffers.weekDays.${day}`) : p;
      })
      .join(sep);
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

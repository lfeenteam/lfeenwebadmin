import { Component, DestroyRef, OnInit, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { Observable, Subscription, tap } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { MaterialModule } from 'src/app/material.module';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { getVisiblePages } from 'src/app/utils/pagination.util';
import { refocusMenuTrigger } from 'src/app/utils/dialog-trigger-focus.util';
import { bidiIsolateParams } from 'src/app/pipes/bidi-isolate.pipe';
import { LoginService } from '../../../services/login/login.service';
import { ConnectivityService } from '../../../services/connectivity.service';
import {
  CHANNEL_KINDS,
  CHANNEL_STATUSES,
  ChannelConnection,
  ChannelConnectionKind,
  ChannelConnectionStatus,
  ChannelConnectionUpdate,
  FullSyncResponse,
  RatesSyncResult,
  SyncRatesResponse,
} from '../../../interfaces/connectivity.model';
import { ConnectTabsComponent } from '../components/connect-tabs.component';
import { normalizeSearchText } from '../../../utils/search-text.util';
import { ConnectConfirmData, ConnectConfirmDialogComponent, ConnectConfirmResult, CONNECT_CONFIRM_A11Y } from '../components/connect-confirm-dialog.component';
import { canManageConnect, connectDate, connectErrorMessage, connectNumber, labelOr, readConnectError } from '../connectivity.util';
import { CONNECTION_STATUS_TONES, feedErrorGroup } from '../connectivity.labels';

type FlagKey = 'publishAvailabilityEnabled' | 'receiveReservationsEnabled' | 'publishRatesEnabled';
const FLAGS: { key: FlagKey; icon: string }[] = [
  { key: 'publishAvailabilityEnabled', icon: 'calendar-check' },
  { key: 'receiveReservationsEnabled', icon: 'download' },
  { key: 'publishRatesEnabled', icon: 'currency-dollar' },
];
const PAGE_SIZE = 20;

@Component({
  selector: 'app-channel-connections',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, ConnectTabsComponent],
  templateUrl: './channel-connections.component.html',
  styleUrl: './channel-connections.component.scss'
})
export class ChannelConnectionsComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly translate = inject(TranslateService);
  private readonly toastr = inject(ToastrService);
  private readonly service = inject(ConnectivityService);
  private readonly login = inject(LoginService);

  readonly canManage = computed(() => canManageConnect(this.login.permissions()));
  readonly kinds = CHANNEL_KINDS;
  readonly statuses = CHANNEL_STATUSES;
  readonly flags = FLAGS;
  readonly tones = CONNECTION_STATUS_TONES;
  readonly allKinds = 'all';

  lang = this.translate.currentLang || 'ar';
  kind: ChannelConnectionKind | null = null;
  search = '';
  page = 1;
  items: ChannelConnection[] = [];
  loading = false;
  loadError: string | null = null;
  busyId: string | null = null;
  retrying = false;
  private request?: Subscription;

  constructor() {
    this.translate.onLangChange.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(e => { this.lang = e.lang; });
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const kind = params.get('kind') as ChannelConnectionKind | null;
      this.kind = kind && CHANNEL_KINDS.includes(kind) ? kind : null;
      this.page = 1;
      this.load();
    });
  }

  get filtered(): ChannelConnection[] {
    // Folded like the other admin lists — hamza / taa marbuta / case don't matter (BUG-4363).
    const q = normalizeSearchText(this.search);
    if (!q) return this.items;
    return this.items.filter(c =>
      [c.displayName, c.externalPropertyId, c.providerCode, c.platform, c.accountId, c.propertyId?.toString()]
        .some(v => normalizeSearchText(v).includes(q))
    );
  }

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.filtered.length / PAGE_SIZE));
  }

  get pageItems(): ChannelConnection[] {
    const start = (Math.min(this.page, this.totalPages) - 1) * PAGE_SIZE;
    return this.filtered.slice(start, start + PAGE_SIZE);
  }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.page, this.totalPages);
  }

  load(): void {
    this.request?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.request = this.service.listConnections(this.kind).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => {
        this.items = list;
        this.loading = false;
      },
      error: err => {
        this.items = [];
        this.loading = false;
        this.loadError = connectErrorMessage(readConnectError(err), this.translate);
      },
    });
  }

  onKindChange(value: string): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { kind: value === this.allKinds ? null : value },
      queryParamsHandling: 'merge',
    });
  }

  onSearch(value: string): void {
    this.search = value;
    this.page = 1;
  }

  changePage(p: number): void {
    if (p >= 1 && p <= this.totalPages) this.page = p;
  }

  /** Calendar links are run by the host from their own screen — view only here. */
  readOnly(c: ChannelConnection): boolean {
    return c.kind === 'CalendarSync';
  }

  // ── Actions (Manage, not on CalendarSync) ────────────────

  /** `trigger`: the row's ⋮ button — focus goes back to it when the dialog closes (BUG-4469). */
  setStatus(c: ChannelConnection, status: ChannelConnectionStatus, trigger?: HTMLElement | null): void {
    this.confirm({
      title: this.t('connections.statusTitle'),
      lines: [this.translate.instant('d3.connect.connections.statusConfirm', bidiIsolateParams({
        name: c.displayName || c.externalPropertyId || c.id,
        status: this.statusLabel(status),
      }))],
      confirmLabel: this.t('actions.confirm'),
      icon: 'toggle-right',
      initialFocus: 'cancel',
    }, trigger).subscribe(r => {
      if (r?.action === 'confirm') this.update(c, { status });
    });
  }

  /**
   * Turning a flag back on is sent at once. Turning it off stops real traffic with the channel
   * (e.g. Booking/Airbnb reservations no longer reach the property → double bookings), so it's
   * confirmed first with what it stops — like «تغيير حالة الرابط» (BUG-4423). The dialog opens on
   * «إلغاء», and focus goes back to the row's ⋮ `trigger` when it closes (BUG-4469).
   */
  toggleFlag(c: ChannelConnection, key: FlagKey, trigger?: HTMLElement | null): void {
    const body: ChannelConnectionUpdate = {};
    body[key] = !c[key];
    if (body[key]) {
      this.update(c, body);
      return;
    }
    const flag = this.t(`connections.flags.${key}`);
    this.confirm({
      title: this.translate.instant('d3.connect.connections.flagOff.title', { flag }),
      lines: [this.translate.instant(`d3.connect.connections.flagOff.${key}`, bidiIsolateParams({
        name: c.displayName || c.externalPropertyId || c.id,
      }))],
      confirmLabel: this.t('connections.flagOff.action'),
      tone: 'danger',
      icon: 'alert-triangle',
      initialFocus: 'cancel',
    }, trigger).subscribe(r => {
      if (r?.action === 'confirm') this.update(c, body);
    });
  }

  private update(c: ChannelConnection, body: ChannelConnectionUpdate): void {
    this.busyId = c.id;
    this.service.updateConnection(c.id, body).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: updated => {
        this.busyId = null;
        if (updated?.id) this.items = this.items.map(i => (i.id === updated.id ? updated : i));
        else this.load();
        this.toastr.success(this.t('toasts.connectionUpdated'));
      },
      error: err => {
        this.busyId = null;
        const e = readConnectError(err);
        // A production link entering Active for the first time needs an explicit go.
        if (e.code === 'CHANNEL_CONNECTION_LIVE_CONFIRM_REQUIRED') {
          this.confirm({
            title: this.t('connections.liveTitle'),
            lines: [this.t('connections.liveConfirm')],
            confirmLabel: this.t('connections.liveAction'),
            tone: 'danger',
            icon: 'world-upload',
          }).subscribe(r => {
            if (r?.action === 'confirm') this.update(c, { ...body, confirmLive: true });
          });
          return;
        }
        this.toastr.error(connectErrorMessage(e, this.translate));
      },
    });
  }

  syncRates(c: ChannelConnection): void {
    this.run(c, this.service.syncRates(c.id), (res: SyncRatesResponse) =>
      this.translate.instant('d3.connect.toasts.ratesSynced', this.ratesParams(res?.result, res?.queued)));
  }

  fullSync(c: ChannelConnection): void {
    this.run(c, this.service.fullSync(c.id), (res: FullSyncResponse) =>
      this.translate.instant('d3.connect.toasts.fullSynced', {
        availability: res?.queued?.availabilityQueued ?? 0,
        busy: res?.queued?.availabilityBusy ?? 0,
        rates: res?.queued?.ratesQueued ?? 0,
        units: res?.availabilityUnits ?? 0,
      }));
  }

  pullReservations(c: ChannelConnection): void {
    this.run(c, this.service.pullReservations(c.id), () => this.t('toasts.reservationsPulled'));
  }

  retryReservations(): void {
    this.retrying = true;
    this.service.retryReservations().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.retrying = false;
        this.toastr.success(this.translate.instant('d3.connect.toasts.reservationsRetried', {
          checked: res?.checked ?? 0,
          applied: res?.applied ?? 0,
          refused: res?.stillRefused ?? 0,
          skipped: res?.skipped ?? 0,
          failed: res?.failed ?? 0,
        }), undefined, { timeOut: 8000 });
      },
      error: err => {
        this.retrying = false;
        this.toastr.error(connectErrorMessage(readConnectError(err), this.translate));
      },
    });
  }

  private run<T>(c: ChannelConnection, request: Observable<T>, message: (res: T) => string): void {
    this.busyId = c.id;
    request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.busyId = null;
        this.toastr.success(message(res), undefined, { timeOut: 8000 });
      },
      error: err => {
        this.busyId = null;
        this.toastr.error(connectErrorMessage(readConnectError(err), this.translate));
      },
    });
  }

  private ratesParams(r: RatesSyncResult | null | undefined, queued?: number): Record<string, number> {
    return {
      queued: queued ?? 0,
      nights: r?.nightsSent ?? 0,
      unchanged: r?.unchanged ?? 0,
      failed: r?.failed ?? 0,
    };
  }

  // ── Display ───────────────────────────────────────────────

  kindLabel(kind: string): string {
    return labelOr(this.translate, `d3.connect.kinds.${kind}`, kind);
  }

  statusLabel(status: string): string {
    return labelOr(this.translate, `d3.connect.connectionStatus.${status}`, status);
  }

  platformLabel(platform: string | null): string {
    return platform ? labelOr(this.translate, `d3.connect.platforms.${platform}`, platform) : '—';
  }

  envLabel(env: string | null): string {
    return env ? labelOr(this.translate, `d3.connect.environments.${env}`, env) : '—';
  }

  /** A known CALENDAR_FEED_* code → its reason; anything else → a plain "sync failed". The raw value stays in the title (BUG-3635). */
  errorLabel(error: string | null): string {
    const group = feedErrorGroup(error?.trim());
    if (!group) return '';
    return this.translate.instant(`d3.connect.feedErrors.${group === 'other' ? 'syncFailed' : group}`);
  }

  date(v: string | null): string {
    return connectDate(v, this.lang);
  }

  num(v: number): string {
    return connectNumber(v, this.lang);
  }

  /**
   * `trigger`: the ⋮ button whose menu item opened the dialog. That item is gone when the dialog
   * closes, so MatDialog's restore lands on <body> — put focus back on ⋮ instead (BUG-4469, as BUG-4237).
   */
  private confirm(data: ConnectConfirmData, trigger?: HTMLElement | null): Observable<ConnectConfirmResult | undefined> {
    return this.dialog.open<ConnectConfirmDialogComponent, ConnectConfirmData, ConnectConfirmResult>(ConnectConfirmDialogComponent, {
      ...CONNECT_CONFIRM_A11Y,
      width: '500px',
      maxWidth: '94vw',
      disableClose: true,
      direction: this.dir,
      data,
    }).afterClosed().pipe(tap(() => refocusMenuTrigger(trigger)));
  }

  private t(key: string): string {
    return this.translate.instant(`d3.connect.${key}`);
  }
}

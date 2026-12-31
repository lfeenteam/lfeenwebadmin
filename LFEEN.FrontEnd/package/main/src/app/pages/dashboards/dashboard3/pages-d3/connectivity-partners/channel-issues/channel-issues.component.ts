import { Component, DestroyRef, OnInit, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { Subscription } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { MaterialModule } from 'src/app/material.module';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { getVisiblePages } from 'src/app/utils/pagination.util';
import { LoginService } from '../../../services/login/login.service';
import { ConnectivityService } from '../../../services/connectivity.service';
import {
  CHANNEL_ISSUE_STATUS_FILTERS,
  CHANNEL_ISSUE_TYPES,
  ChannelIssue,
  ChannelIssueStatusFilter,
  ISSUE_RESOLUTION_MAX,
} from '../../../interfaces/connectivity.model';
import { ConnectTabsComponent } from '../components/connect-tabs.component';
import { ConnectConfirmData, ConnectConfirmDialogComponent, ConnectConfirmResult, CONNECT_CONFIRM_A11Y } from '../components/connect-confirm-dialog.component';
import { canManageConnect, connectDate, connectErrorMessage, labelOr, readConnectError } from '../connectivity.util';
import { ISSUE_SEVERITY_TONES, ISSUE_STATUS_TONES } from '../connectivity.labels';
import { RovingFocusDirective } from '../../../directives/roving-focus.directive';
import { readGuidParam } from '../../../utils/guid-param.util';

const PAGE_SIZE = 20;
/** The two calendar (iCal) issue types are new — marked in the list. */
const CALENDAR_TYPES = new Set(['CalendarFeedFailing', 'CalendarFeedMassRemoval']);

@Component({
  selector: 'app-channel-issues',
  standalone: true,
  imports: [RovingFocusDirective, CommonModule, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, ConnectTabsComponent],
  templateUrl: './channel-issues.component.html',
  styleUrl: './channel-issues.component.scss'
})
export class ChannelIssuesComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly dialog = inject(MatDialog);
  private readonly translate = inject(TranslateService);
  private readonly toastr = inject(ToastrService);
  private readonly service = inject(ConnectivityService);
  private readonly login = inject(LoginService);

  readonly canManage = computed(() => canManageConnect(this.login.permissions()));
  readonly statusFilters = CHANNEL_ISSUE_STATUS_FILTERS;
  readonly types = CHANNEL_ISSUE_TYPES;
  readonly severityTones = ISSUE_SEVERITY_TONES;
  readonly statusTones = ISSUE_STATUS_TONES;
  readonly allTypes = 'all';

  lang = this.translate.currentLang || 'ar';
  status: ChannelIssueStatusFilter = 'open';
  type: string | null = null;
  accountId: string | null = null;
  page = 1;
  items: ChannelIssue[] = [];
  totalCount = 0;
  totalPages = 1;
  loading = false;
  loadError: string | null = null;
  busyId: string | null = null;
  expanded = new Set<string>();
  private request?: Subscription;

  constructor() {
    this.translate.onLangChange.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(e => { this.lang = e.lang; });
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.page, this.totalPages);
  }

  ngOnInit(): void {
    // ?status=&type=&accountId=&page= — the URL is the source of truth.
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      // BUG-5315: an accountId that isn't a GUID (old or hand-edited link) is taken out of
      // the URL — the next emission loads every account; no 400 that Retry can't get past.
      const account = readGuidParam(params.get('accountId'));
      if (account.invalid) {
        this.updateQuery({ accountId: null, page: null }, true);
        return;
      }
      const status = params.get('status') as ChannelIssueStatusFilter | null;
      const type = params.get('type');
      const page = Number(params.get('page'));
      this.status = status && CHANNEL_ISSUE_STATUS_FILTERS.includes(status) ? status : 'open';
      this.type = type && (CHANNEL_ISSUE_TYPES as readonly string[]).includes(type) ? type : null;
      this.accountId = account.id;
      this.page = Number.isInteger(page) && page > 0 ? page : 1;
      this.load();
    });
  }

  load(): void {
    this.request?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.request = this.service.listIssues({
      status: this.status,
      type: this.type,
      accountId: this.accountId,
      pageNumber: this.page,
      pageSize: PAGE_SIZE,
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: res => {
        this.items = res.items;
        this.totalCount = res.totalCount;
        this.totalPages = Math.max(1, res.totalPages);
        this.loading = false;
        // Replace, not push: otherwise Back lands on the bad page again and loops (BUG-4048).
        if (!this.items.length && this.page > this.totalPages) {
          this.updateQuery({ page: this.totalPages > 1 ? this.totalPages : null }, true);
        }
      },
      error: err => {
        this.items = [];
        this.totalCount = 0;
        this.totalPages = 1;
        this.loading = false;
        this.loadError = connectErrorMessage(readConnectError(err), this.translate);
      },
    });
  }

  onStatusChange(value: ChannelIssueStatusFilter): void {
    this.updateQuery({ status: value === 'open' ? null : value, page: null });
  }

  onTypeChange(value: string): void {
    this.updateQuery({ type: value === this.allTypes ? null : value, page: null });
  }

  clearAccount(): void {
    this.updateQuery({ accountId: null, page: null });
  }

  changePage(p: number): void {
    if (p < 1 || p > this.totalPages || p === this.page) return;
    this.updateQuery({ page: p === 1 ? null : p });
  }

  toggle(issue: ChannelIssue): void {
    const next = new Set(this.expanded);
    if (next.has(issue.id)) next.delete(issue.id); else next.add(issue.id);
    this.expanded = next;
  }

  isOpen(issue: ChannelIssue): boolean {
    return issue.statusKey === 'Open' || issue.statusKey === 'InProgress';
  }

  canResolve(issue: ChannelIssue): boolean {
    return this.canManage() && issue.canResolve && this.isOpen(issue);
  }

  resolve(issue: ChannelIssue): void {
    this.dialog.open<ConnectConfirmDialogComponent, ConnectConfirmData, ConnectConfirmResult>(ConnectConfirmDialogComponent, {
      ...CONNECT_CONFIRM_A11Y,
      width: '520px',
      maxWidth: '94vw',
      disableClose: true,
      direction: this.dir,
      data: {
        title: this.t('issues.resolveTitle'),
        lines: [this.typeLabel(issue.typeKey)],
        detail: [issue.title, issue.message].filter(Boolean).join('\n') || null,
        text: { label: this.t('issues.resolution'), max: ISSUE_RESOLUTION_MAX, required: true, placeholder: this.t('issues.resolutionPlaceholder') },
        checkbox: { label: this.t('issues.dismiss'), checked: false },
        confirmLabel: this.t('issues.resolveAction'),
        icon: 'circle-check',
      },
    }).afterClosed().subscribe(r => {
      if (r?.action !== 'confirm') return;
      this.busyId = issue.id;
      this.service.resolveIssue(issue.id, r.text, r.checked).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: () => {
          this.busyId = null;
          this.toastr.success(this.t(r.checked ? 'toasts.issueDismissed' : 'toasts.issueResolved'));
          this.load();
        },
        error: err => {
          this.busyId = null;
          const e = readConnectError(err);
          this.toastr.error(connectErrorMessage(e, this.translate));
          if (e.code === 'CHANNEL_ISSUE_ALREADY_CLOSED' || e.code === 'CHANNEL_ISSUE_NOT_FOUND') this.load();
        },
      });
    });
  }

  // ── Display ───────────────────────────────────────────────

  typeLabel(type: string): string {
    return labelOr(this.translate, `d3.connect.issueTypes.${type}`, type);
  }

  isCalendarType(type: string): boolean {
    return CALENDAR_TYPES.has(type);
  }

  severityLabel(s: string): string {
    return labelOr(this.translate, `d3.connect.severity.${s}`, s);
  }

  statusLabel(s: string): string {
    return labelOr(this.translate, `d3.connect.issueStatus.${s}`, s);
  }

  place(issue: ChannelIssue): string {
    const ar = this.lang !== 'en';
    const property = (ar ? issue.propertyNameAr || issue.propertyNameEn : issue.propertyNameEn || issue.propertyNameAr) || issue.propertyExternalId;
    const unit = (ar ? issue.unitNameAr || issue.unitNameEn : issue.unitNameEn || issue.unitNameAr) || issue.unitExternalId;
    return [property, unit].filter(Boolean).join(' · ') || '—';
  }

  date(v: string | null): string {
    return connectDate(v, this.lang);
  }

  private updateQuery(changes: Record<string, string | number | null>, replaceUrl = false): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: changes, queryParamsHandling: 'merge', replaceUrl });
  }

  private t(key: string): string {
    return this.translate.instant(`d3.connect.${key}`);
  }
}

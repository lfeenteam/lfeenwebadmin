import { Component, DestroyRef, OnInit, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subject, Subscription, catchError, debounceTime, distinctUntilChanged, finalize, of } from 'rxjs';
import { MaterialModule } from 'src/app/material.module';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { formatLocalizedNumber, getVisiblePages } from 'src/app/utils/pagination.util';
import { LoginService } from '../../../../services/login/login.service';
import { DepartmentService } from '../../../../services/department.service';
import { DemoLeadsService } from '../../../../services/demo-leads.service';
import { DemoCampaignsService } from '../../../../services/demo-campaigns.service';
import { rememberListQuery } from '../../../../utils/list-query-memory';
import {
  DEMO_CAMPAIGN_PLATFORMS,
  DEMO_LEAD_LIMITS,
  DEMO_LEAD_STATUSES,
  DemoCampaign,
  DemoLeadListItem,
  DemoLeadStatus,
  DemoLeadsQuery
} from '../../../../interfaces/demo-lead.model';
import { formatRiyadhDate, readDemoError, saveBlob } from '../../demo-accounts.util';
import { DemoTabsComponent } from '../../components/demo-tabs/demo-tabs.component';
import {
  DEMO_LEADS_DATE_RANGES,
  DemoLeadsDateRange,
  dateRangeDays,
  demoLeadErrorMessage,
  fileNameFromDisposition,
  leadStageClass,
  leadStageKey,
  toRiyadhDay
} from '../demo-leads.util';

const PAGE_SIZE = 20;
/** Value of the campaign filter for «requests without a campaign» (withoutCampaign=true). */
export const NO_CAMPAIGN = 'none';
/** Value of the assignee filter for «assigned to me». */
export const ASSIGNED_TO_ME = 'me';

// /demo-accounts/leads — demo requests from the ads page. Every filter and the page live in
// the URL, so a link or Back keeps them. Approval is always manual (on the details page).
@Component({
  selector: 'app-demo-leads-list',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, DemoTabsComponent, AppPluralPipe],
  templateUrl: './demo-leads-list.component.html',
  styleUrls: ['../../demo-accounts.component.scss', './demo-leads-list.component.scss']
})
export class DemoLeadsListComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);
  private readonly toastr = inject(ToastrService);
  private readonly service = inject(DemoLeadsService);
  private readonly campaignsService = inject(DemoCampaignsService);
  private readonly departments = inject(DepartmentService);
  private readonly login = inject(LoginService);

  readonly statuses = DEMO_LEAD_STATUSES;
  readonly platforms = DEMO_CAMPAIGN_PLATFORMS;
  readonly dateRanges = DEMO_LEADS_DATE_RANGES;
  readonly all = 'all';
  readonly noCampaign = NO_CAMPAIGN;
  readonly assignedToMe = ASSIGNED_TO_ME;
  readonly searchMax = DEMO_LEAD_LIMITS.search;
  readonly exportMax = DEMO_LEAD_LIMITS.exportMaxRows;
  readonly pageSize = PAGE_SIZE;

  readonly myId = computed<string | null>(() => this.login.currentUser()?.userId ?? null);

  currentLang = this.translate.currentLang || 'ar';

  // Filters (from the URL)
  status: DemoLeadStatus | null = null;
  campaign: string | null = null;
  platform: string | null = null;
  range: DemoLeadsDateRange | null = null;
  assignee: string | null = null;
  search = '';
  page = 1;

  /** What the search box shows while typing (the URL follows after a pause). */
  searchText = '';
  private readonly searchInput = new Subject<string>();

  items: DemoLeadListItem[] = [];
  totalCount = 0;
  totalPages = 1;
  loading = false;
  loadError: string | null = null;
  exporting = false;

  campaigns: DemoCampaign[] = [];
  /** Employees for the assignee filter; empty when the admin can't list them (403) — «me» still works. */
  employees: { id: string; name: string }[] = [];

  private listRequest?: Subscription;

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => { this.currentLang = event.lang; });
  }

  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const status = params.get('status') as DemoLeadStatus | null;
      const range = params.get('range') as DemoLeadsDateRange | null;
      const page = Number(params.get('page'));
      this.status = status && DEMO_LEAD_STATUSES.includes(status) ? status : null;
      this.campaign = params.get('campaign');
      this.platform = params.get('platform');
      this.range = range && DEMO_LEADS_DATE_RANGES.includes(range) ? range : null;
      this.assignee = params.get('assignee');
      this.search = (params.get('search') ?? '').slice(0, this.searchMax);
      this.searchText = this.search;
      this.page = Number.isInteger(page) && page > 0 ? page : 1;
      rememberListQuery('demo-accounts/leads', this.urlQuery());
      this.load();
    });

    this.searchInput
      .pipe(debounceTime(400), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(text => this.updateQuery({ search: text.trim() || null, page: null }));

    // Filter options. A failure leaves the option list short, never the page broken.
    this.campaignsService.list().pipe(catchError(() => of([] as DemoCampaign[])))
      .subscribe(list => { this.campaigns = list; });
    this.departments.getAllEmployees().pipe(catchError(() => of([])))
      .subscribe(list => {
        this.employees = (Array.isArray(list) ? list : [])
          .filter(e => e?.userId && e.isActive !== false)
          .map(e => ({ id: e.userId, name: e.fullName || e.email }));
      });
  }

  get dir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.page, this.totalPages);
  }

  get hasFilters(): boolean {
    return !!(this.status || this.campaign || this.platform || this.range || this.assignee || this.search);
  }

  /** The API query for the current filters. */
  apiQuery(): DemoLeadsQuery {
    const { from, to } = dateRangeDays(this.range);
    const assignee = this.assignee === ASSIGNED_TO_ME ? this.myId() : this.assignee;
    return {
      status: this.status,
      campaignId: this.campaign && this.campaign !== NO_CAMPAIGN ? this.campaign : null,
      withoutCampaign: this.campaign === NO_CAMPAIGN ? true : null,
      platform: this.platform,
      search: this.search || null,
      from,
      to,
      assignedToAdminId: assignee || null,
      pageNumber: this.page,
      pageSize: this.pageSize,
    };
  }

  load(): void {
    this.listRequest?.unsubscribe();
    this.loading = true;
    this.loadError = null;

    this.listRequest = this.service.list(this.apiQuery()).subscribe({
      next: res => {
        this.items = res?.items ?? [];
        this.totalCount = res?.totalCount ?? 0;
        this.totalPages = Math.max(1, res?.totalPages ?? 1);
        this.loading = false;
        // Replace, not push: otherwise Back lands on the bad page again (as in activation requests).
        if (!this.items.length && this.page > this.totalPages) {
          this.updateQuery({ page: this.totalPages > 1 ? this.totalPages : null }, true);
        }
      },
      error: err => {
        this.items = [];
        this.totalCount = 0;
        this.totalPages = 1;
        this.loading = false;
        this.loadError = demoLeadErrorMessage(readDemoError(err), this.translate);
      },
    });
  }

  // ── Filters ───────────────────────────────────────────────

  onStatusChange(value: string): void {
    this.updateQuery({ status: value === this.all ? null : value, page: null });
  }

  onCampaignChange(value: string): void {
    this.updateQuery({ campaign: value === this.all ? null : value, page: null });
  }

  onPlatformChange(value: string): void {
    this.updateQuery({ platform: value === this.all ? null : value, page: null });
  }

  onRangeChange(value: string): void {
    this.updateQuery({ range: value === this.all ? null : value, page: null });
  }

  onAssigneeChange(value: string): void {
    this.updateQuery({ assignee: value === this.all ? null : value, page: null });
  }

  onSearchInput(value: string): void {
    this.searchText = value.slice(0, this.searchMax);
    this.searchInput.next(this.searchText);
  }

  clearFilters(): void {
    this.searchText = '';
    this.updateQuery({ status: null, campaign: null, platform: null, range: null, assignee: null, search: null, page: null });
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.page) return;
    this.updateQuery({ page: page === 1 ? null : page });
  }

  open(item: DemoLeadListItem): void {
    this.router.navigate(['/', this.currentLang, 'd3', 'demo-accounts', 'leads', item.id]);
  }

  // ── Export ────────────────────────────────────────────────

  exportCsv(): void {
    if (this.exporting) return;
    this.exporting = true;
    this.service.export(this.apiQuery())
      .pipe(finalize(() => { this.exporting = false; }))
      .subscribe({
        next: res => {
          if (!res.body) return;
          const name = fileNameFromDisposition(res.headers.get('Content-Disposition'), `demo-leads-${toRiyadhDay(new Date().toISOString())}.csv`);
          saveBlob(res.body, name);
        },
        error: err => this.toastr.error(demoLeadErrorMessage(readDemoError(err), this.translate)),
      });
  }

  // ── Display helpers ───────────────────────────────────────

  stageClass(stage: string): string {
    return leadStageClass(stage);
  }

  stageLabel(stage: string): string {
    const key = leadStageKey(stage);
    return key ? this.translate.instant(key) : stage;
  }

  statusLabel(status: string): string {
    return this.translate.instant(`d3.demoLeads.status.${status}`);
  }

  platformLabel(platform: string | null | undefined): string {
    if (!platform) return '';
    return DEMO_CAMPAIGN_PLATFORMS.includes(platform as any)
      ? this.translate.instant(`d3.demoLeads.platforms.${platform}`)
      : platform;
  }

  campaignLabel(id: string | null): string {
    if (!id) return this.translate.instant('d3.demoLeads.filters.allCampaigns');
    if (id === NO_CAMPAIGN) return this.translate.instant('d3.demoLeads.list.noCampaign');
    return this.campaigns.find(c => c.id === id)?.name ?? this.translate.instant('d3.demoLeads.filters.oneCampaign');
  }

  assigneeLabel(id: string | null): string {
    if (!id) return this.translate.instant('d3.demoLeads.filters.allAssignees');
    if (id === ASSIGNED_TO_ME) return this.translate.instant('d3.demoLeads.filters.me');
    return this.employees.find(e => e.id === id)?.name ?? this.translate.instant('d3.demoLeads.filters.oneEmployee');
  }

  when(item: DemoLeadListItem): { full: string; day: string; time: string } | null {
    const full = formatRiyadhDate(item.createdAt, this.currentLang, true);
    if (!full) return null;
    const cut = full.indexOf(' ');
    return cut < 0 ? { full, day: full, time: '' } : { full, day: full.slice(0, cut), time: full.slice(cut + 1) };
  }

  fmt(value: number): string {
    return formatLocalizedNumber(value ?? 0, this.currentLang);
  }

  private urlQuery(): Record<string, string | number | null> {
    return {
      status: this.status,
      campaign: this.campaign,
      platform: this.platform,
      range: this.range,
      assignee: this.assignee,
      search: this.search || null,
      page: this.page > 1 ? this.page : null,
    };
  }

  private updateQuery(changes: Record<string, string | number | null>, replaceUrl = false): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: changes,
      queryParamsHandling: 'merge',
      replaceUrl,
    });
  }
}

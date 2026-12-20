import { Component, DestroyRef, OnInit, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { RowLinkService } from 'src/app/services/row-link.service';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subject, Subscription } from 'rxjs';
import { debounceTime, map } from 'rxjs/operators';
import { MaterialModule } from 'src/app/material.module';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { formatLocalizedNumber, getVisiblePages, readPageParam } from 'src/app/utils/pagination.util';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';
import { LoginService } from '../../services/login/login.service';
import { DemoAccountsService } from '../../services/demo-accounts.service';
import { ShellScrollRestorationService } from '../../services/shell-scroll-restoration.service';
import {
  DEMO_CHANNEL_ICONS,
  DEMO_KINDS,
  DEMO_KIND_ICONS,
  DEMO_LIMITS,
  DEMO_PERMISSIONS,
  DEMO_STATUSES,
  DemoAccount,
  DemoAccountKind,
  DemoAccountStatus,
  DemoAccountChannel,
  demoKindOf,
  toLocalPhone
} from '../../interfaces/demo-account.model';
import { demoEndedLabelKey, demoErrorMessage, formatRiyadhDate, readDemoError } from './demo-accounts.util';
import { DEMO_DEFAULT_PAGE_SIZE, DEMO_PAGE_SIZES, demoListState } from './demo-list-state';
import { rememberListQuery } from '../../utils/list-query-memory';
import { DemoTabsComponent } from './components/demo-tabs/demo-tabs.component';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { nameInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';
import { RovingFocusDirective } from '../../directives/roving-focus.directive';

const EMPTY = '—';

@Component({
  selector: 'app-demo-accounts',
  standalone: true,
  imports: [RovingFocusDirective, CommonModule, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, DemoTabsComponent, AppPluralPipe],
  templateUrl: './demo-accounts.component.html',
  styleUrls: ['./demo-accounts.component.scss', './demo-accounts-layout.scss', './demo-accounts-table-fit.scss']
})
export class DemoAccountsComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly rowLinks = inject(RowLinkService);
  private readonly translate = inject(TranslateService);
  private readonly service = inject(DemoAccountsService);
  private readonly login = inject(LoginService);
  /** The d3 shell's scroller; optional so the page still works (and tests) outside the shell. */
  private readonly shellScroll = inject(ShellScrollRestorationService, { optional: true });

  readonly canManage = computed(() =>
    this.login.permissions().some(p => p.toLowerCase() === DEMO_PERMISSIONS.manage)
  );

  readonly statuses = DEMO_STATUSES;
  // mat-select shows nothing for a null value, so "All" gets its own option value.
  readonly allStatuses = 'all';
  readonly kinds = DEMO_KINDS;
  readonly kindIcons = DEMO_KIND_ICONS;
  readonly allKinds = 'all';
  readonly kindOf = demoKindOf;
  readonly channelIcons = DEMO_CHANNEL_ICONS;
  readonly searchMax = DEMO_LIMITS.search;
  readonly emptyValue = EMPTY;

  currentLang = this.translate.currentLang || 'ar';

  // Mirrors the URL query (?search=&status=&kind=&page=&size=) — the URL is the source of truth.
  searchText = '';
  status: DemoAccountStatus | null = null;
  kind: DemoAccountKind | null = null;
  page = 1;
  pageSize: number = DEMO_DEFAULT_PAGE_SIZE;
  readonly pageSizes = DEMO_PAGE_SIZES;

  items: DemoAccount[] = [];
  totalCount = 0;
  totalPages = 1;

  loading = false;
  loadError: string | null = null;
  /** The feature is off on the backend (DEMO_DISABLED): banner, empty table, create disabled. */
  demoDisabled = false;

  private readonly searchInput$ = new Subject<string>();
  private listRequest?: Subscription;

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => { this.currentLang = event.lang; });
  }

  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const status = params.get('status') as DemoAccountStatus | null;
      const kind = params.get('kind') as DemoAccountKind | null;
      const size = Number(params.get('size'));
      this.searchText = (params.get('search') ?? '').slice(0, DEMO_LIMITS.search);
      this.status = status && DEMO_STATUSES.includes(status) ? status : null;
      this.kind = kind && DEMO_KINDS.includes(kind) ? kind : null;
      // Capped at the API limit, else ?page=999999 is a 400 that Retry can't get past (BUG-3837).
      this.page = readPageParam(params.get('page'));
      this.pageSize = (DEMO_PAGE_SIZES as readonly number[]).includes(size) ? size : DEMO_DEFAULT_PAGE_SIZE;
      // Remembered for the details page's back button.
      demoListState.query = Object.fromEntries(
        ['search', 'status', 'kind', 'page', 'size'].filter(k => params.get(k)).map(k => [k, params.get(k)!])
      );
      // …and for its header breadcrumb (BUG-4392).
      rememberListQuery('demo-accounts', demoListState.query);
      this.load();
    });

    this.searchInput$
      .pipe(
        map(v => v.trim()),
        debounceTime(400),
        takeUntilDestroyed(this.destroyRef)
      )
      .subscribe(search => {
        if (search !== this.searchText) this.updateQuery({ search: search || null, page: null });
      });
  }

  get dir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get hasFilters(): boolean {
    return !!this.searchText || !!this.status || !!this.kind;
  }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.page, this.totalPages);
  }

  load(): void {
    this.listRequest?.unsubscribe();
    this.loading = true;
    this.loadError = null;

    this.listRequest = this.service.list({
      search: this.searchText || null,
      status: this.status,
      kind: this.kind,
      pageNumber: this.page,
      pageSize: this.pageSize,
    }).subscribe({
      next: res => {
        this.demoDisabled = false;
        this.items = res.items ?? [];
        this.totalCount = res.totalCount ?? 0;
        this.totalPages = Math.max(1, res.totalPages ?? 1);
        this.loading = false;
        // A page past the end (stale bookmark, rows removed) → go to the last real page.
        // Replace, not push: otherwise Back lands on the bad page again and loops (BUG-4048).
        if (!this.items.length && this.page > this.totalPages) {
          this.updateQuery({ page: this.totalPages > 1 ? this.totalPages : null }, true);
        }
      },
      error: err => {
        const e = readDemoError(err);
        this.items = [];
        this.totalCount = 0;
        this.totalPages = 1;
        this.loading = false;
        this.demoDisabled = e.code === 'DEMO_DISABLED';
        if (!this.demoDisabled) this.loadError = demoErrorMessage(e, this.translate);
      },
    });
  }

  onSearchInput(value: string): void {
    this.searchInput$.next(value);
  }

  onStatusChange(value: string): void {
    this.updateQuery({ status: value === this.allStatuses ? null : value, page: null });
  }

  /** "All" sends no kind (both host and guest accounts). */
  onKindChange(value: string): void {
    this.updateQuery({ kind: value === this.allKinds ? null : value, page: null });
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.page) return;
    this.shellScroll?.scrollToTop();
    this.updateQuery({ page: page === 1 ? null : page });
  }

  /** 20 / 50 / 100 rows; back to page 1. */
  onPageSizeChange(size: number): void {
    this.updateQuery({ size: size === DEMO_DEFAULT_PAGE_SIZE ? null : size, page: null });
  }

  clearFilters(): void {
    this.updateQuery({ search: null, status: null, kind: null, page: null });
  }

  // Row click and the ⋮ menu's only item (§4.1: every other action lives on the details page).
  private accountTree(item: DemoAccount) {
    return this.router.createUrlTree(['/', this.currentLang, 'd3', 'demo-accounts', item.id]);
  }

  /** The row's real address, for its link (BUG-4026). */
  accountHref(item: DemoAccount): string {
    return this.rowLinks.href(this.accountTree(item));
  }

  open(item: DemoAccount, event?: Event): void {
    this.rowLinks.open(this.accountTree(item), event);
  }

  // The create form has its own page (/demo-accounts/new): it holds the invitation editor and preview.
  openCreate(): void {
    if (!this.canManage() || this.demoDisabled) return;
    this.router.navigate(['/', this.currentLang, 'd3', 'demo-accounts', 'new']);
  }

  // ── Display helpers ────────────────────────────────────────

  statusClass(status: string): string {
    return `status-${status.toLowerCase()}`;
  }

  statusLabel(status: string): string {
    const key = `d3.demoAccounts.status.${status}`;
    const label = this.translate.instant(key);
    return label === key ? status : label;
  }

  kindLabel(kind: DemoAccountKind): string {
    const key = `d3.demoAccounts.kinds.${kind}`;
    const label = this.translate.instant(key);
    return label === key ? kind : label;
  }

  channelLabel(channel: DemoAccountChannel): string {
    const key = `d3.demoAccounts.channels.${channel}`;
    const label = this.translate.instant(key);
    return label === key ? channel : label;
  }

  phone(value: string | null): string {
    return toLocalPhone(value) ?? EMPTY;
  }

  date(value: string | null): string {
    return formatRiyadhDate(value, this.currentLang) ?? EMPTY;
  }

  /** "يوم واحد" / "يومان" / "6 أيام" / "14 يومًا" — or null when the account has no days left to show. */
  daysLeft(item: DemoAccount): string | null {
    if (item.status === 'Expired' || item.status === 'Disabled') return null;
    return translatePlural(this.translate, 'd3.demoAccounts.days', Math.max(0, item.daysLeft ?? 0));
  }

  /** "Ended on" — or "Was until" for an account stopped before its end date. */
  endedLabelKey(item: DemoAccount): string {
    return demoEndedLabelKey(item);
  }

  /** Circumference of the "days left" ring (r = 16). */
  readonly ringLength = 2 * Math.PI * 16;

  /** Up to two initials for the avatar; digits ("حساب تجريبي 2") are skipped. */
  initials(name: string | null | undefined): string {
    return nameInitials(name, { fallback: '?', singleWord: 1 });
  }

  /** Share of the trial still left (0–1), from its creation to its end date. */
  leftFraction(item: DemoAccount): number {
    const start = Date.parse(item.createdAt);
    const end = Date.parse(item.expiresAt);
    const left = Math.max(0, item.daysLeft ?? 0);
    if (!isFinite(start) || !isFinite(end) || end <= start) return left > 0 ? 1 : 0;
    const total = Math.max(1, Math.round((end - start) / 86_400_000));
    return Math.min(1, left / total);
  }

  /** Three days or fewer: the remaining time is shown in amber. */
  isSoon(item: DemoAccount): boolean {
    return (item.daysLeft ?? 0) <= 3;
  }

  /** The server sends "Admin · source" (e.g. «Super Admin · demo link») — the source goes in its own chip. */
  creatorParts(value: string | null): { name: string; source: string | null } {
    const [name, ...rest] = (value ?? '').split(' · ');
    return { name: name.trim(), source: rest.join(' · ').trim() || null };
  }

  fmt(value: number): string {
    return formatLocalizedNumber(value, this.currentLang);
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

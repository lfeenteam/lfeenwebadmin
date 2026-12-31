import { Component, DestroyRef, Input, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subject, Subscription, debounceTime, distinctUntilChanged } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { getVisiblePages } from 'src/app/utils/pagination.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { SanctionsService } from 'src/app/pages/dashboards/dashboard3/services/sanctions.service';
import {
  SANCTION_LEVELS,
  SANCTION_SEARCH_MAX_LENGTH,
  Sanction,
  SanctionTargetType,
  levelKey,
  levelTone,
  statusKey,
  statusTone,
} from 'src/app/pages/dashboards/dashboard3/interfaces/sanction.model';
import { isForbiddenError } from 'src/app/pages/dashboards/dashboard3/utils/transport-error.util';
import { readGuidParam } from 'src/app/pages/dashboards/dashboard3/utils/guid-param.util';
import { plural, riyadhDate, sanctionErrorCode } from '../sanction-ui.util';
import { SanctionSelectComponent, SanctionSelectOption } from '../sanction-select/sanction-select.component';

const PAGE_SIZE = 20;
const STATUS_FILTERS = ['', 'active', 'expired', 'lifted', 'warning'] as const;
/** Filter values the server refused — reset to the defaults (guide §9). */
const FILTER_ERRORS = new Set(['SANCTION_FILTER_STATUS_INVALID', 'SANCTION_FILTER_TARGET_INVALID', 'SANCTION_LEVEL_INVALID']);

/**
 * Every sanction on every merchant (/api/sanctions) or client (/api/clients/sanctions).
 * Read-only on purpose: lift and release are done from the target's page, where the
 * admin sees the whole picture (guide §6.7 / §7.6).
 */
@Component({
  selector: 'app-sanctions-log',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, MatTooltipModule, DashboardEmptyComponent, DashboardLoadingComponent, AppPluralPipe, SanctionSelectComponent],
  templateUrl: './sanctions-log.component.html',
  styleUrl: './sanctions-log.component.scss',
})
export class SanctionsLogComponent implements OnInit {
  private service = inject(SanctionsService);
  private translate = inject(TranslateService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  @Input() targetType: SanctionTargetType = 'Merchant';
  /** Inside the clients page the title lives in the page header. */
  @Input() embedded = false;

  readonly statusOptions: SanctionSelectOption[] = STATUS_FILTERS.map(f => ({ value: f, label: `d3.sanctions.log.statusOption.${f || 'all'}` }));
  readonly levelOptions: SanctionSelectOption[] = [
    { value: '', label: 'd3.sanctions.log.statusOption.all' },
    ...SANCTION_LEVELS.map(l => ({ value: l, label: levelKey(l) })),
  ];
  readonly searchMax = SANCTION_SEARCH_MAX_LENGTH;

  status = '';
  level = '';
  search = '';
  /** From the URL (opened from a target's page); no visible filter, a chip clears it. */
  targetId: string | null = null;

  rows: Sanction[] = [];
  currentPage = 1;
  totalPages = 1;
  totalCount = 0;
  loading = false;
  loadError: 'error' | 'forbidden' | null = null;

  private search$ = new Subject<string>();
  private loadSub?: Subscription;

  ngOnInit(): void {
    const q = this.route.snapshot.queryParamMap;
    // BUG-5315: a merchant accountId that isn't a GUID (old or hand-edited link) is dropped
    // from the URL and the list opens on everyone — else the API answers 400 and Retry loops.
    let dropTarget = false;
    if (this.isMerchant) {
      const acc = readGuidParam(q.get('accountId'));
      this.targetId = acc.id;
      dropTarget = acc.invalid;
    } else {
      this.targetId = q.get('userId');
    }
    const st = (q.get('status') ?? '').toLowerCase();
    if ((STATUS_FILTERS as readonly string[]).includes(st)) this.status = st;
    const lv = q.get('level') ?? '';
    if ((SANCTION_LEVELS as readonly string[]).includes(lv)) this.level = lv;
    this.search = (q.get('search') ?? '').slice(0, this.searchMax);
    this.currentPage = Math.max(1, Math.floor(Number(q.get('page'))) || 1);

    this.search$
      .pipe(debounceTime(400), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.currentPage = 1;
        this.syncUrl();
        this.load();
      });

    if (dropTarget) this.syncUrl();
    this.load();
  }

  get isMerchant(): boolean {
    return this.targetType === 'Merchant';
  }

  get lang(): string {
    return this.translate.currentLang || 'ar';
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  get hasFilters(): boolean {
    return !!(this.status || this.level || this.search.trim() || this.targetId);
  }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.currentPage, this.totalPages);
  }

  onSearch(value: string): void {
    this.search = value.slice(0, this.searchMax);
    this.search$.next(this.search.trim());
  }

  onFilterChange(): void {
    this.currentPage = 1;
    this.syncUrl();
    this.load();
  }

  clearTarget(): void {
    this.targetId = null;
    this.onFilterChange();
  }

  resetFilters(): void {
    this.status = '';
    this.level = '';
    this.search = '';
    this.targetId = null;
    this.onFilterChange();
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.currentPage) return;
    this.currentPage = page;
    this.syncUrl();
    this.load();
  }

  /**
   * BUG-3233: keeps the filters and page in the URL so they survive opening a target
   * and coming back, and can be shared. Merged, so the clients page's `tab` stays.
   * A phone, e-mail or ID number typed in the search stays out of the URL (guide §11.9).
   */
  private syncUrl(): void {
    const search = this.search.trim();
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: {
        status: this.status || null,
        level: this.level || null,
        search: search && !/@|\d{4,}/.test(search) ? search : null,
        page: this.currentPage > 1 ? this.currentPage : null,
        accountId: this.isMerchant ? this.targetId || null : null,
        userId: this.isMerchant ? null : this.targetId || null,
      },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  load(): void {
    this.loadSub?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.loadSub = this.service.log(this.targetType, {
      status: this.status,
      level: this.level,
      search: this.search,
      targetId: this.targetId ?? undefined,
      pageNumber: this.currentPage,
      pageSize: PAGE_SIZE,
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: page => {
        this.rows = page.items ?? [];
        this.totalCount = page.totalCount ?? 0;
        this.totalPages = Math.max(1, page.totalPages ?? 1);
        this.loading = false;
        // A page from the URL past the end (rows lifted/expired since) — go to the last one.
        if (this.currentPage > this.totalPages) {
          this.currentPage = this.totalPages;
          this.syncUrl();
          this.load();
        }
      },
      error: err => {
        this.loading = false;
        if (FILTER_ERRORS.has(sanctionErrorCode(err)) && (this.status || this.level)) {
          this.status = '';
          this.level = '';
          this.syncUrl();
          this.load();
          return;
        }
        this.rows = [];
        this.loadError = isForbiddenError(err) ? 'forbidden' : 'error';
      },
    });
  }

  /** Opens the target's page on its actions tab. */
  open(s: Sanction): void {
    const id = this.isMerchant ? s.accountId : s.userId;
    if (!id) return;
    const path = this.isMerchant
      ? [this.lang, 'd3', 'account-management', 'review', id]
      : [this.lang, 'd3', 'clients', id];
    this.router.navigate(path, { queryParams: { tab: 'sanctions' } });
  }

  levelKey = levelKey;
  statusKey = statusKey;
  levelTone = levelTone;
  statusTone = statusTone;

  date(v: string | null | undefined): string {
    return riyadhDate(v, this.lang);
  }

  bookingsText(s: Sanction): string {
    if (s.level === 'Warning') return '—';
    if (!this.isMerchant && s.bookingsAction === 'Keep') return this.translate.instant('d3.sanctions.log.bookingsKept');
    return plural(this.translate, 'd3.sanctions.history.bookingsCancelled', s.cancelledBookingsCount);
  }

  /** Who lifted it — the date goes on its own line under it, like the «By» column (BUG-3809). */
  liftWho(s: Sanction): string {
    if (!s.liftedAtUtc) return '—';
    return s.liftedAutomatically || !s.liftedByAdminName
      ? this.translate.instant('d3.sanctions.log.liftedAuto')
      : s.liftedByAdminName;
  }
}

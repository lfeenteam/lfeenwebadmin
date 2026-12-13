import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, Subject, defer, merge } from 'rxjs';
import { catchError, debounceTime, filter, finalize, map, switchMap, tap } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { TranslateService } from '@ngx-translate/core';
import { CoreService } from 'src/app/services/core.service';
import { environment } from 'src/environments/environment';
import {
  AdminAuditStatus,
  AdminOperationAuditDetail,
  AdminOperationAuditFilters,
  AdminOperationAuditList,
  AdminOperationAuditStats,
  AuditDatePreset,
  AuditFilterSelection
} from '../interfaces/operation-audit.model';
import { clampSearch } from '../utils/search-text.util';

const DEFAULT_PAGE_SIZE = 10;

/**
 * Provided at the component level (not root) on purpose: audit data is privileged
 * and must not survive across signed-in administrators, so it is dropped together
 * with the page that owns it.
 */
@Injectable()
export class OperationAuditsService {
  private readonly http = inject(HttpClient);
  private readonly coreService = inject(CoreService);
  private readonly toastr = inject(ToastrService);
  private readonly translate = inject(TranslateService);
  private readonly apiUrl = `${environment.apiBaseUrl}/api/operation-audits`;

  readonly filters = signal<AdminOperationAuditFilters>({ page: 1, pageSize: DEFAULT_PAGE_SIZE });
  // Kept beside `filters` because the API only receives the resolved `from` date.
  private readonly datePreset = signal<AuditDatePreset | ''>('');

  /** Current filter choices, so a re-created filter bar can show what is applied. */
  readonly filterSelection = computed<AuditFilterSelection>(() => {
    const f = this.filters();
    return {
      search: f.search ?? '',
      actionCode: f.actionCode ?? '',
      departmentId: f.departmentId ?? '',
      status: f.status ?? '',
      datePreset: this.datePreset()
    };
  });
  readonly list = signal<AdminOperationAuditList | null>(null);
  readonly isLoading = signal(false);
  readonly loadFailed = signal(false);
  readonly accessDenied = signal(false);

  // Read from the single list response — no extra requests. If the API omits
  // `summary`, only the total is known (from totalCount, and only when not filtered by status).
  readonly stats = computed<Partial<AdminOperationAuditStats> | null>(() => {
    const list = this.list();
    if (!list) return null;
    const s = list.summary;
    if (s) {
      return {
        total: s.totalOperations ?? undefined,
        succeeded: s.successfulOperations ?? undefined,
        failed: s.failedOperations ?? undefined,
        userError: s.userErrorOperations ?? undefined,
        denied: s.deniedOperations ?? undefined
      };
    }
    return this.filters().status ? {} : { total: list.totalCount };
  });

  readonly items = computed(() => this.list()?.items ?? []);
  readonly totalCount = computed(() => this.list()?.totalCount ?? 0);
  readonly totalPages = computed(() => Math.max(this.list()?.totalPages ?? 1, 1));
  readonly currentPage = computed(() => this.filters().page);
  readonly hasLoadedOnce = computed(() => this.list() !== null);

  private readonly lang = computed(() => this.coreService.getOptionsSignal()().language);
  // Nothing is requested until the audit tab is actually opened.
  private readonly active = signal(false);
  private readonly search$ = new Subject<string>();
  private readonly reload$ = new Subject<void>();

  constructor() {
    const query = computed(() => ({ active: this.active(), filters: this.filters(), lang: this.lang() }));

    merge(toObservable(query), this.reload$.pipe(map(() => query())))
      .pipe(
        filter(({ active }) => active),
        // Keep the current rows on screen while the next page/filter loads.
        switchMap(({ filters }) =>
          defer(() => {
            this.isLoading.set(true);
            this.loadFailed.set(false);
            return this.http.get<AdminOperationAuditList>(this.buildUrl(filters));
          }).pipe(
            tap(res => {
              this.accessDenied.set(false);
              this.list.set(res);
            }),
            catchError((err: HttpErrorResponse) => {
              this.handleListError(err);
              return EMPTY;
            }),
            finalize(() => this.isLoading.set(false))
          )
        ),
        takeUntilDestroyed()
      )
      .subscribe();

    this.search$
      .pipe(
        debounceTime(400),
        map(q => q.trim()),
        // Compared against the live filters (not the last emission) so a search typed
        // again after clearFilters() still applies.
        filter(search => search !== (this.filters().search ?? '')),
        takeUntilDestroyed()
      )
      .subscribe(search => this.patchFilters({ search: search || undefined }));
  }

  /** Starts loading on first call; later calls refresh, so returning to the tab shows new operations. */
  activate(): void {
    if (this.active()) {
      this.reload();
    } else {
      this.active.set(true);
    }
  }

  // ── Filters ────────────────────────────────────────────────
  setSearch(query: string): void {
    // Past 100 characters the API answers 400 LIST_SEARCH_TOO_LONG (BUG-3700).
    this.search$.next(clampSearch(query));
  }

  setDepartment(departmentId: string): void {
    this.patchFilters({ departmentId: departmentId || undefined });
  }

  setActionCode(actionCode: string): void {
    this.patchFilters({ actionCode: actionCode || undefined });
  }

  setStatus(status: string): void {
    this.patchFilters({ status: (status as AdminAuditStatus) || undefined });
  }

  setDatePreset(preset: AuditDatePreset | ''): void {
    this.datePreset.set(preset);
    this.patchFilters({ from: preset ? toOffsetIso(presetStart(preset)) : undefined, to: undefined });
  }

  /** Drops every filter at once, so clearing costs a single request. */
  clearFilters(): void {
    this.datePreset.set('');
    this.filters.update(f => ({ page: 1, pageSize: f.pageSize }));
  }

  goToPage(page: number): void {
    if (page < 1 || page > this.totalPages() || page === this.filters().page) return;
    this.filters.update(f => ({ ...f, page }));
  }

  reload(): void {
    this.reload$.next();
  }

  // ── Details ────────────────────────────────────────────────
  getById(id: string): Observable<AdminOperationAuditDetail> {
    return this.http.get<AdminOperationAuditDetail>(`${this.apiUrl}/${encodeURIComponent(id)}`);
  }

  // ── Helpers ────────────────────────────────────────────────
  private patchFilters(patch: Partial<AdminOperationAuditFilters>): void {
    this.filters.update(f => ({ ...f, ...patch, page: 1 }));
  }

  private handleListError(err: HttpErrorResponse): void {
    if (err.status === 403) {
      this.accessDenied.set(true);
      this.list.set(null);
      return;
    }

    if (err.status === 400) {
      // The rejected filters are still applied, so the previous rows and counts no longer
      // match them (BUG-3700): show an empty table and "—" in the stat cards instead.
      this.list.set(emptyAuditList(this.filters()));
      // The API localizes `message` by Accept-Language.
      this.toastr.error(err.error?.message || this.translate.instant('d3.toast.errorOp'));
      return;
    }

    this.loadFailed.set(true);
  }

  // URLSearchParams (unlike Angular's HttpParams) encodes "+" in timezone
  // offsets such as +03:00, which the API would otherwise read as a space.
  private buildUrl(filters: AdminOperationAuditFilters): string {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
    });
    return `${this.apiUrl}?${params}`;
  }
}

/** No rows, and a summary of unknown counts so the stat cards show "—" rather than 0. */
function emptyAuditList(filters: AdminOperationAuditFilters): AdminOperationAuditList {
  return {
    items: [],
    totalCount: 0,
    page: filters.page,
    pageSize: filters.pageSize,
    totalPages: 1,
    summary: {
      totalOperations: null,
      successfulOperations: null,
      failedOperations: null,
      userErrorOperations: null,
      deniedOperations: null
    }
  };
}

function presetStart(preset: AuditDatePreset): Date {
  const start = new Date();
  start.setHours(0, 0, 0, 0);
  if (preset === 'week') start.setDate(start.getDate() - 6);
  if (preset === 'month') start.setDate(start.getDate() - 29);
  return start;
}

// Local wall-clock time with its UTC offset, e.g. 2026-09-01T00:00:00+03:00.
function toOffsetIso(date: Date): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const offset = -date.getTimezoneOffset();
  const sign = offset >= 0 ? '+' : '-';
  const abs = Math.abs(offset);

  return (
    `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}` +
    `T${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}` +
    `${sign}${pad(Math.floor(abs / 60))}:${pad(abs % 60)}`
  );
}

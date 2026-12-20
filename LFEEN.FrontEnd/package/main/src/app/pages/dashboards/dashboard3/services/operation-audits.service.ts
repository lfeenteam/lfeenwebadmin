import { Injectable, computed, inject, signal } from '@angular/core';
import { HttpClient, HttpErrorResponse } from '@angular/common/http';
import { takeUntilDestroyed, toObservable } from '@angular/core/rxjs-interop';
import { EMPTY, Observable, Subject, defer, merge, of } from 'rxjs';
import { catchError, debounceTime, filter, finalize, map, switchMap, tap } from 'rxjs/operators';
import { ToastrService } from 'ngx-toastr';
import { TranslateService } from '@ngx-translate/core';
import { CoreService } from 'src/app/services/core.service';
import { environment } from 'src/environments/environment';
import {
  AdminAuditActionGroup,
  AdminAuditStatus,
  AdminOperationAuditDetail,
  AdminOperationAuditFilters,
  AdminOperationAuditList,
  AdminOperationAuditStats,
  AuditDatePreset,
  AuditFilterSelection
} from '../interfaces/operation-audit.model';
import { clampSearch } from '../utils/search-text.util';
import { FORBIDDEN_ACTION_KEY } from '../utils/api-error.util';
import { saveBlob } from '../pages-d3/demo-accounts/demo-accounts.util';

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

  /**
   * Action groups from GET operation-audits/catalog, named in the current language
   * (BUG-3701). Null until loaded or when the catalog is unavailable, in which case
   * the page keeps using the built-in ADMIN_AUDIT_ACTION_GROUPS.
   */
  readonly catalogGroups = signal<AdminAuditActionGroup[] | null>(null);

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

    // Re-read on a language change: harmless for the current bilingual body (nameAr/nameEn),
    // and keeps names right if the API ever localizes by Accept-Language instead.
    toObservable(computed(() => ({ active: this.active(), lang: this.lang() })))
      .pipe(
        filter(({ active }) => active),
        switchMap(({ lang }) =>
          this.http.get<unknown>(`${this.apiUrl}/catalog`).pipe(
            map(res => parseCatalogGroups(res, lang)),
            // Any failure (older API without the endpoint, 403, network) keeps the built-in list.
            catchError(() => of(null))
          )
        ),
        takeUntilDestroyed()
      )
      .subscribe(groups => this.catalogGroups.set(groups));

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

  /**
   * A page read from the URL (BUG-3952): set before the first load, when totalPages isn't
   * known yet — so no upper bound here (goToPage keeps it for the pager).
   */
  setPage(page: number): void {
    if (!Number.isInteger(page) || page < 1 || page === this.filters().page) return;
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

  // ── Export (BUG-4286) ──────────────────────────────────────
  /** A CSV download is running: the button is disabled meanwhile. */
  readonly exporting = signal(false);

  /**
   * Downloads the operations of the current filters as CSV: GET operation-audits/export takes the
   * list's filters without page/pageSize (OperationAudits.Export). Over 20,000 rows the API answers
   * 400 OPERATION_AUDITS_EXPORT_TOO_MANY_ROWS: the admin is asked to narrow the period or filters.
   */
  exportCsv(): void {
    if (this.exporting()) return;
    const { page: _page, pageSize: _pageSize, ...filters } = this.filters();
    this.exporting.set(true);
    this.http
      .get(this.buildUrl(filters, 'export'), { observe: 'response', responseType: 'blob' })
      .pipe(finalize(() => this.exporting.set(false)))
      .subscribe({
        next: res => {
          if (!res.body || res.body.size === 0) {
            this.toastr.error(this.translate.instant('d3.teamManagement.opsLog.export.failed'));
            return;
          }
          saveBlob(res.body, auditExportFileName(res.headers.get('Content-Disposition')));
          this.toastr.success(this.translate.instant('d3.teamManagement.opsLog.export.success'));
        },
        error: (err: HttpErrorResponse) => void this.handleExportError(err)
      });
  }

  private async handleExportError(err: HttpErrorResponse): Promise<void> {
    // responseType 'blob' also delivers the error body as a Blob.
    const body = await readErrorBody(err?.error);
    if (body?.['errorCode'] === AUDIT_EXPORT_TOO_MANY_ROWS) {
      this.toastr.warning(this.translate.instant('d3.teamManagement.opsLog.export.tooManyRows'));
      return;
    }
    const message = typeof body?.['message'] === 'string' ? body['message'].trim() : '';
    if (message) {
      this.toastr.error(message);
      return;
    }
    this.toastr.error(this.translate.instant(
      err?.status === 403 ? FORBIDDEN_ACTION_KEY : 'd3.teamManagement.opsLog.export.failed'
    ));
  }

  // URLSearchParams (unlike Angular's HttpParams) encodes "+" in timezone
  // offsets such as +03:00, which the API would otherwise read as a space.
  private buildUrl(filters: Partial<AdminOperationAuditFilters>, path = ''): string {
    const params = new URLSearchParams();
    Object.entries(filters).forEach(([key, value]) => {
      if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
    });
    return `${this.apiUrl}${path ? `/${path}` : ''}?${params}`;
  }
}

/** Error code of GET operation-audits/export when the filters match more than 20,000 rows. */
export const AUDIT_EXPORT_TOO_MANY_ROWS = 'OPERATION_AUDITS_EXPORT_TOO_MANY_ROWS';

/**
 * The file name from `Content-Disposition` (filename* or filename). The header is only readable
 * when the API exposes it over CORS; otherwise the same pattern the API uses is built here.
 */
export function auditExportFileName(contentDisposition: string | null, now = new Date()): string {
  const header = contentDisposition ?? '';
  const star = /filename\*\s*=\s*(?:UTF-8'')?"?([^";]+)"?/i.exec(header)?.[1];
  if (star) {
    try {
      return decodeURIComponent(star.trim());
    } catch {
      return star.trim();
    }
  }
  const plain = /filename\s*=\s*"?([^";]+)"?/i.exec(header)?.[1]?.trim();
  if (plain) return plain;
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${now.getFullYear()}${pad(now.getMonth() + 1)}${pad(now.getDate())}-`
    + `${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
  return `operation-audits-${stamp}.csv`;
}

/** An error body as an object: a JSON Blob (responseType 'blob') is read and parsed. */
async function readErrorBody(error: unknown): Promise<Record<string, unknown> | null> {
  if (error instanceof Blob) {
    try {
      const parsed = JSON.parse(await error.text());
      return parsed && typeof parsed === 'object' ? parsed : null;
    } catch {
      return null;
    }
  }
  return error && typeof error === 'object' ? (error as Record<string, unknown>) : null;
}

type CatalogRecord = Record<string, unknown>;

function asRecord(value: unknown): CatalogRecord | null {
  return value && typeof value === 'object' && !Array.isArray(value) ? (value as CatalogRecord) : null;
}

function firstText(record: CatalogRecord, keys: string[]): string {
  for (const key of keys) {
    const value = record[key];
    if (typeof value === 'string' && value.trim()) return value.trim();
  }
  return '';
}

/** Groups list, wherever the body puts it. */
function catalogGroupList(res: unknown): unknown[] | null {
  if (Array.isArray(res)) return res;
  const body = asRecord(res);
  if (!body) return null;
  const data = body['data'];
  const dataRecord = asRecord(data);
  const list =
    body['actionGroups'] ??
    body['groups'] ??
    dataRecord?.['actionGroups'] ??
    dataRecord?.['groups'] ??
    (Array.isArray(data) ? data : null);
  return Array.isArray(list) ? list : null;
}

/**
 * Reads GET operation-audits/catalog. The API sends both languages:
 *   { actionGroups: [{ group, nameAr, nameEn, actions: [{ actionCode, textAr, textEn }] }] }
 * and the name for `lang` is picked here (the other language is the fallback).
 * A single-language body ({ groups: [{ key, name, actions: [{ code, name }] }] }), one
 * wrapped in `data`, or a bare array are read too. Returns null when nothing usable came
 * back, so the caller falls back to the built-in groups.
 */
export function parseCatalogGroups(res: unknown, lang = 'ar'): AdminAuditActionGroup[] | null {
  const rawGroups = catalogGroupList(res);
  if (!rawGroups) return null;

  const isAr = (lang || 'ar').toLowerCase().startsWith('ar');
  const [own, other] = isAr ? ['Ar', 'En'] : ['En', 'Ar'];
  const localized = (record: CatalogRecord, bases: string[], plain: string[]) =>
    firstText(record, [...bases.map(b => b + own), ...plain, ...bases.map(b => b + other)]);

  const seen = new Set<string>();
  const groups: AdminAuditActionGroup[] = [];

  for (const raw of rawGroups) {
    const group = asRecord(raw);
    if (!group) continue;
    const key = firstText(group, ['group', 'key', 'code']);
    const rawActions = group['actions'] ?? group['codes'] ?? group['items'];
    if (!key || !Array.isArray(rawActions)) continue;

    const codes: string[] = [];
    const codeNames: Record<string, string> = {};
    for (const rawAction of rawActions) {
      const action = asRecord(rawAction);
      const code = typeof rawAction === 'string' ? rawAction.trim() : action ? firstText(action, ['actionCode', 'code']) : '';
      // A code belongs to one group only; a duplicate would render twice in mat-select.
      if (!code || seen.has(code)) continue;
      seen.add(code);
      codes.push(code);
      const name = action ? localized(action, ['text', 'name'], ['name', 'text', 'actionText', 'displayName']) : '';
      if (name) codeNames[code] = name;
    }
    if (!codes.length) continue;

    const name = localized(group, ['name', 'text'], ['name', 'text', 'displayName']);
    groups.push({ key, codes, ...(name ? { name } : {}), codeNames });
  }

  return groups.length ? groups : null;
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

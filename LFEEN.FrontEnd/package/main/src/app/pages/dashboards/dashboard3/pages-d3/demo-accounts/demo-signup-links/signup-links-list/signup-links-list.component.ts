import { Component, DestroyRef, OnInit, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { Clipboard } from '@angular/cdk/clipboard';
import { MatDialog } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subject, Subscription } from 'rxjs';
import { debounceTime, map } from 'rxjs/operators';
import { MaterialModule } from 'src/app/material.module';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { formatLocalizedNumber, getVisiblePages } from 'src/app/utils/pagination.util';
import { LoginService } from '../../../../services/login/login.service';
import { DemoSignupLinksService } from '../../../../services/demo-signup-links.service';
import { ShellScrollRestorationService } from '../../../../services/shell-scroll-restoration.service';
import { canOpenDemoSignupLinks } from 'src/app/guards/page-access';
import { DEMO_KIND_ICONS, DEMO_LIMITS, toLocalPhone } from '../../../../interfaces/demo-account.model';
import {
  DEMO_SIGNUP_STATES,
  DemoSignupBatch,
  DemoSignupCancelResult,
  DemoSignupLink,
  DemoSignupLinkState
} from '../../../../interfaces/demo-signup-link.model';
import { formatRiyadhDate, readDemoError } from '../../demo-accounts.util';
import { DEMO_DEFAULT_PAGE_SIZE, DEMO_PAGE_SIZES } from '../../demo-list-state';
import { DemoTabsComponent } from '../../components/demo-tabs/demo-tabs.component';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { CancelLinksDialogComponent, CancelLinksDialogData } from '../components/cancel-links-dialog.component';
import {
  EditLinkMetaDialogComponent,
  EditLinkMetaDialogData,
  EditLinkMetaDialogResult
} from '../components/edit-link-meta-dialog.component';
import {
  accountStatusKey,
  countText,
  shortLink,
  signupErrorMessage,
  signupLinkUrl,
  signupStateClass,
  signupStateLabel
} from '../demo-signup-links.util';
import { RovingFocusDirective } from '../../../../directives/roving-focus.directive';

const EMPTY = '—';
/** Batch ids are GUIDs; anything else in ?batchId= is a 400 from the server. */
const BATCH_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// /demo-accounts/signup-links — "Track links" (guide §4): one row per link — who it is for (area /
// notes, own or from the batch), whether and how often it was opened, the account's state and the
// first-open window. Edit a link's or a batch's area / notes; cancel one link, the checked ones or a
// whole batch (an opened link's account stops with it).
// The filters live in the URL (?state=&batchId=&search=&page=&size=).
@Component({
  selector: 'app-signup-links-list',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, DemoTabsComponent, AppPluralPipe, RovingFocusDirective],
  templateUrl: './signup-links-list.component.html',
  styleUrls: ['../../demo-accounts.component.scss', './signup-links-list.component.scss', '../../demo-accounts-layout.scss', './signup-links-list-layout.scss']
})
export class SignupLinksListComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);
  private readonly service = inject(DemoSignupLinksService);
  private readonly login = inject(LoginService);
  private readonly dialog = inject(MatDialog);
  private readonly toastr = inject(ToastrService);
  private readonly clipboard = inject(Clipboard);
  /** The d3 shell's scroller; optional so the page still works (and tests) outside the shell. */
  private readonly shellScroll = inject(ShellScrollRestorationService, { optional: true });

  /** Same permission the API checks (DemoSignupLinks.Manage), not DemoAccounts.Manage (BUG-4157). */
  readonly canManage = computed(() => canOpenDemoSignupLinks(this.login.permissions()));

  readonly states = DEMO_SIGNUP_STATES;
  readonly all = 'all';
  readonly kindIcons = DEMO_KIND_ICONS;
  readonly searchMax = DEMO_LIMITS.search;
  readonly emptyValue = EMPTY;
  readonly pageSizes = DEMO_PAGE_SIZES;
  readonly shortLink = shortLink;
  readonly stateClass = signupStateClass;
  readonly accountStatus = accountStatusKey;

  currentLang = this.translate.currentLang || 'ar';

  // Mirrors the URL query — the URL is the source of truth.
  searchText = '';
  state: DemoSignupLinkState | null = null;
  batchId: string | null = null;
  page = 1;
  pageSize: number = DEMO_DEFAULT_PAGE_SIZE;

  items: DemoSignupLink[] = [];
  totalCount = 0;
  loading = false;
  loadError: string | null = null;
  /** Retry only helps network / server / rate-limit errors, not a 400 or 404. */
  loadRetryable = true;
  /** DEMO_SIGNUP_DISABLED: the feature is off on the server. */
  featureDisabled = false;

  batches: DemoSignupBatch[] = [];
  /** The first page of batches has arrived (until then an unknown ?batchId= can't be judged). */
  private batchesLoaded = false;
  /** ?batchId= is not a GUID, or GET batches/{id} answered 404 — no batch actions then. */
  batchMissing = false;
  private batchLookup?: Subscription;
  /** Checked links (kept across pages until a cancel or a filter change). */
  private readonly selectedLinks = new Map<string, DemoSignupLink>();
  copiedId: string | null = null;

  private readonly searchInput$ = new Subject<string>();
  private listRequest?: Subscription;

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => { this.currentLang = event.lang; });
  }

  ngOnInit(): void {
    this.loadBatches();

    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const state = params.get('state') as DemoSignupLinkState | null;
      const page = Number(params.get('page'));
      const size = Number(params.get('size'));
      const filtersChanged = state !== this.state || params.get('batchId') !== this.batchId
        || (params.get('search') ?? '') !== this.searchText;
      this.searchText = (params.get('search') ?? '').slice(0, DEMO_LIMITS.search);
      // Pick-list values only: anything else would be a 400 VALIDATION_ERROR — ignore it.
      this.state = state && DEMO_SIGNUP_STATES.includes(state) ? state : null;
      const batchId = params.get('batchId') || null;
      if (batchId !== this.batchId) {
        this.batchLookup?.unsubscribe();
        this.batchMissing = !!batchId && !BATCH_ID.test(batchId);
      }
      this.batchId = batchId;
      this.page = Number.isInteger(page) && page > 0 ? page : 1;
      this.pageSize = (DEMO_PAGE_SIZES as readonly number[]).includes(size) ? size : DEMO_DEFAULT_PAGE_SIZE;
      if (filtersChanged) this.selectedLinks.clear();
      if (this.batchMissing) {
        this.showNoBatch();
        return;
      }
      this.load();
      this.checkBatch();
    });

    this.searchInput$
      .pipe(map(v => v.trim()), debounceTime(400), takeUntilDestroyed(this.destroyRef))
      .subscribe(search => {
        if (search !== this.searchText) this.updateQuery({ search: search || null, page: null });
      });
  }

  get dir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get hasFilters(): boolean {
    return !!this.searchText || !!this.state || !!this.batchId;
  }

  get totalPages(): number {
    return Math.max(1, Math.ceil(this.totalCount / this.pageSize));
  }

  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.page, this.totalPages);
  }

  /** The batch picked in the filter (its counters come from GET batches). */
  get batch(): DemoSignupBatch | null {
    return this.batchId ? this.batches.find(b => b.id === this.batchId) ?? null : null;
  }

  /** Links of the batch that can still be cancelled (not opened yet + opened). */
  get batchCancellable(): number | null {
    const b = this.batch;
    return b ? (b.openLinks ?? 0) + (b.usedLinks ?? 0) : null;
  }

  // ── Loading ───────────────────────────────────────────────

  load(): void {
    this.listRequest?.unsubscribe();
    this.loading = true;
    this.loadError = null;

    this.listRequest = this.service.list({
      batchId: this.batchId,
      state: this.state,
      search: this.searchText || null,
      pageNumber: this.page,
      pageSize: this.pageSize,
    }).subscribe({
      next: res => {
        this.featureDisabled = false;
        this.items = res?.items ?? [];
        this.totalCount = res?.totalCount ?? 0;
        this.loading = false;
        // Replace, not push: otherwise Back lands on the bad page again and loops (BUG-4048).
        if (!this.items.length && this.page > this.totalPages) {
          this.updateQuery({ page: this.totalPages > 1 ? this.totalPages : null }, true);
        }
      },
      error: err => {
        const e = readDemoError(err);
        this.items = [];
        this.totalCount = 0;
        this.loading = false;
        if (this.batchId && e.code === 'DEMO_SIGNUP_BATCH_NOT_FOUND') {
          this.batchMissing = true;
          return;
        }
        this.featureDisabled = e.code === 'DEMO_SIGNUP_DISABLED';
        this.loadRetryable = !e.status || e.status >= 500 || e.status === 429;
        if (!this.featureDisabled) this.loadError = signupErrorMessage(e, this.translate);
      },
    });
  }

  /** An unknown batch: nothing to list, and no request that can only fail. */
  private showNoBatch(): void {
    this.listRequest?.unsubscribe();
    this.items = [];
    this.totalCount = 0;
    this.loading = false;
    this.loadError = null;
  }

  /** The batch filter list; newest first, up to 100 (the page size limit). */
  loadBatches(): void {
    this.service.batches(1, 100).subscribe({
      next: res => {
        this.batches = res?.items ?? [];
        this.batchesLoaded = true;
        this.checkBatch();
      },
      error: () => {
        this.batches = [];
        this.batchesLoaded = true;
        this.checkBatch();
      },
    });
  }

  /**
   * ?batchId= that is not among the first 100 batches: an older batch (fetched and added to the
   * list, so its name, counters and actions show) or one that doesn't exist (404 → "not found").
   */
  private checkBatch(): void {
    const id = this.batchId;
    if (!id || !this.batchesLoaded || this.batchMissing || this.batch) return;
    this.batchLookup?.unsubscribe();
    this.batchLookup = this.service.batch(id).subscribe({
      next: b => {
        if (id !== this.batchId || !b) return;
        if (!this.batches.some(x => x.id === b.id)) this.batches = [...this.batches, { ...b, links: undefined }];
      },
      error: err => {
        if (id !== this.batchId) return;
        const e = readDemoError(err);
        if (e.status === 404 || e.status === 400) {
          this.batchMissing = true;
          this.showNoBatch();
        }
      },
    });
  }

  // ── Filters / paging ──────────────────────────────────────

  onSearchInput(value: string): void {
    this.searchInput$.next(value);
  }

  onStateChange(value: string): void {
    this.updateQuery({ state: value === this.all ? null : value, page: null });
  }

  onBatchChange(value: string): void {
    this.updateQuery({ batchId: value === this.all ? null : value, page: null });
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages || page === this.page) return;
    this.shellScroll?.scrollToTop();
    this.updateQuery({ page: page === 1 ? null : page });
  }

  onPageSizeChange(size: number): void {
    this.updateQuery({ size: size === DEMO_DEFAULT_PAGE_SIZE ? null : size, page: null });
  }

  showAllBatches(): void {
    this.updateQuery({ batchId: null, page: null });
  }

  clearFilters(): void {
    this.updateQuery({ search: null, state: null, batchId: null, page: null });
  }

  openCreate(): void {
    if (!this.canManage() || this.featureDisabled) return;
    this.router.navigate(['/', this.currentLang, 'd3', 'demo-accounts', 'signup-links', 'new']);
  }

  // ── Rows ──────────────────────────────────────────────────

  /** An opened link opens its demo account (new PIN, extend, stop live there). */
  canOpen(link: DemoSignupLink): boolean {
    return !!link.demoAccountId;
  }

  open(link: DemoSignupLink): void {
    if (!link.demoAccountId) return;
    this.router.navigate(['/', this.currentLang, 'd3', 'demo-accounts', link.demoAccountId]);
  }

  copy(link: DemoSignupLink, event?: Event): void {
    event?.stopPropagation();
    const value = signupLinkUrl(link) ?? link.code;
    if (!this.clipboard.copy(value)) {
      this.toastr.error(this.translate.instant('d3.demoAccounts.copyFailed'));
      return;
    }
    this.copiedId = link.id;
    setTimeout(() => { if (this.copiedId === link.id) this.copiedId = null; }, 1500);
  }

  // ── Selection ─────────────────────────────────────────────

  get selectedCount(): number {
    return this.selectedLinks.size;
  }

  isSelected(link: DemoSignupLink): boolean {
    return this.selectedLinks.has(link.id);
  }

  get cancellableOnPage(): DemoSignupLink[] {
    return this.items.filter(l => l.canCancel);
  }

  get allOnPageSelected(): boolean {
    const rows = this.cancellableOnPage;
    return rows.length > 0 && rows.every(l => this.selectedLinks.has(l.id));
  }

  get someOnPageSelected(): boolean {
    return this.cancellableOnPage.some(l => this.selectedLinks.has(l.id)) && !this.allOnPageSelected;
  }

  toggle(link: DemoSignupLink, checked: boolean): void {
    if (!link.canCancel) return;
    if (checked) this.selectedLinks.set(link.id, link);
    else this.selectedLinks.delete(link.id);
  }

  toggleAll(checked: boolean): void {
    for (const l of this.cancellableOnPage) {
      if (checked) this.selectedLinks.set(l.id, l);
      else this.selectedLinks.delete(l.id);
    }
  }

  clearSelection(): void {
    this.selectedLinks.clear();
  }

  // ── Area / notes (admin only) ─────────────────────────────

  /** "Edit" on a row: this link's area / notes, any time (before or after it's opened). */
  editLink(link: DemoSignupLink, event?: Event): void {
    event?.stopPropagation();
    const b = this.batches.find(x => x.id === link.batchId);
    this.openEdit({ mode: 'link', link, batchValues: b ? { area: b.area, additionalNotes: b.additionalNotes } : null });
  }

  /** "Edit batch": every link without its own value follows. */
  editBatch(): void {
    const b = this.batch;
    if (b) this.openEdit({ mode: 'batch', batch: b });
  }

  private openEdit(data: EditLinkMetaDialogData): void {
    if (!this.canManage()) return;
    this.dialog.open<EditLinkMetaDialogComponent, EditLinkMetaDialogData, EditLinkMetaDialogResult>(EditLinkMetaDialogComponent, {
      width: '520px',
      maxWidth: '94vw',
      direction: this.dir,
      data,
    }).afterClosed().subscribe(result => {
      if (!result) return;
      this.toastr.success(this.translate.instant(`d3.demoAccounts.signupLinks.edit.${result.mode === 'batch' ? 'savedBatch' : 'saved'}`));
      if (result.mode === 'link') {
        // The row as the server returns it — no need to reload the page.
        this.items = this.items.map(l => (l.id === result.link.id ? result.link : l));
      } else {
        this.batches = this.batches.map(b => (b.id === result.batch.id ? { ...b, ...result.batch, links: undefined } : b));
        this.load();
      }
    });
  }

  // ── Cancelling ────────────────────────────────────────────

  cancelOne(link: DemoSignupLink, event?: Event): void {
    event?.stopPropagation();
    if (!link.canCancel) return;
    this.confirmCancel({ mode: 'links', linkIds: [link.id], openedCount: link.demoAccountId ? 1 : 0 });
  }

  cancelSelected(): void {
    const links = [...this.selectedLinks.values()];
    if (!links.length) return;
    this.confirmCancel({ mode: 'links', linkIds: links.map(l => l.id), openedCount: links.filter(l => !!l.demoAccountId).length });
  }

  /** Only for a batch we know (from the list or GET batches/{id}). */
  cancelBatch(): void {
    const b = this.batch;
    if (!b) return;
    this.confirmCancel({
      mode: 'batch',
      batchId: b.id,
      total: this.batchCancellable,
      openedCount: b.usedLinks ?? 0,
    });
  }

  private confirmCancel(data: CancelLinksDialogData): void {
    if (!this.canManage()) return;
    this.dialog.open<CancelLinksDialogComponent, CancelLinksDialogData, DemoSignupCancelResult>(CancelLinksDialogComponent, {
      width: '480px',
      maxWidth: '94vw',
      direction: this.dir,
      data,
    }).afterClosed().subscribe(result => {
      if (!result) return;
      this.toastr.success(this.cancelDoneMessage(result));
      this.selectedLinks.clear();
      this.load();
      this.loadBatches();
    });
  }

  /** "تم إلغاء 3 روابط، وإيقاف حساب واحد" (+ skipped when some were already closed). */
  private cancelDoneMessage(r: DemoSignupCancelResult): string {
    const t = (key: string, params?: object) => this.translate.instant(`d3.demoAccounts.signupLinks.cancel.${key}`, params);
    let text = t('done', { links: countText(r.cancelled ?? 0, 'link', this.translate) });
    if (r.accountsStopped) text += t('doneStopped', { accounts: countText(r.accountsStopped, 'account', this.translate) });
    if (r.skipped) text += t('doneSkipped', { links: countText(r.skipped, 'link', this.translate) });
    return text;
  }

  // ── Display helpers ───────────────────────────────────────

  stateLabel(link: DemoSignupLink): string {
    return signupStateLabel(link, this.translate);
  }

  stateFilterLabel(state: DemoSignupLinkState): string {
    return this.translate.instant(`d3.demoAccounts.signupLinks.states.${state}`);
  }

  batchLabel(b: DemoSignupBatch): string {
    const date = formatRiyadhDate(b.createdAt, this.currentLang) ?? '';
    const kind = this.translate.instant(`d3.demoAccounts.kinds.${b.kind}`);
    const head = b.area?.trim() ? `${b.area.trim()} · ${date}` : date;
    return `${head} · ${kind} · ${countText(b.totalLinks ?? 0, 'link', this.translate)}`;
  }

  url(link: DemoSignupLink): string | null {
    return signupLinkUrl(link);
  }

  phone(value: string | null): string {
    return toLocalPhone(value) ?? value ?? EMPTY;
  }

  date(value: string | null, withTime = true): string {
    return formatRiyadhDate(value, this.currentLang, withTime) ?? EMPTY;
  }

  /**
   * Opened = it has a first open (links from the earlier flow have firstOpenedAt but openCount 0,
   * so the count alone would say "not opened" next to an "Opened" badge).
   */
  wasOpened(link: DemoSignupLink): boolean {
    return !!link.firstOpenedAt || (link.openCount ?? 0) > 0;
  }

  /** "25/11 02:49 م" — the year is the current one in practice, so it is left out of the cell. */
  shortDate(value: string | null): string {
    const full = formatRiyadhDate(value, this.currentLang, true);
    return full ? full.replace(/\/\d{4}/, '') : EMPTY;
  }

  /** First and last open with the year, for the tooltip. */
  opensTooltip(link: DemoSignupLink): string {
    const t = (k: string) => this.translate.instant(`d3.demoAccounts.signupLinks.table.${k}`);
    const parts = [`${t('firstOpen')}: ${this.date(link.firstOpenedAt)}`];
    if (link.lastOpenedAt) parts.push(`${t('lastOpen')}: ${this.date(link.lastOpenedAt)}`);
    return parts.join(' · ');
  }

  /** "3 مرات" / "مرة واحدة" — how often the link was opened (at least once when it has a first open). */
  opens(link: DemoSignupLink): string {
    const n = Math.max(link.openCount ?? 0, link.firstOpenedAt ? 1 : 0);
    const key = n === 0 ? 'zero' : n === 1 ? 'one' : n === 2 ? 'two' : (n % 100 >= 3 && n % 100 <= 10) ? 'few' : 'many';
    return this.translate.instant(`d3.demoAccounts.signupLinks.table.opens.${this.currentLang === 'en' && n > 1 ? 'many' : key}`, {
      count: this.fmt(n),
    });
  }

  /** "3 روابط" / "رابطين" — counted links with the right Arabic plural. */
  count(n: number): string {
    return countText(n, 'link', this.translate);
  }

  /** Share of the batch (0–100) for one state in the split bar. */
  batchShare(b: DemoSignupBatch, n: number): number {
    const total = b.usedLinks + b.openLinks + b.cancelledLinks + b.expiredLinks;
    return total > 0 ? (Math.max(0, n) / total) * 100 : 0;
  }

  fmt(value: number | null | undefined): string {
    return formatLocalizedNumber(value ?? 0, this.currentLang);
  }

  private updateQuery(changes: Record<string, string | number | null>, replaceUrl = false): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: changes, queryParamsHandling: 'merge', replaceUrl });
  }
}

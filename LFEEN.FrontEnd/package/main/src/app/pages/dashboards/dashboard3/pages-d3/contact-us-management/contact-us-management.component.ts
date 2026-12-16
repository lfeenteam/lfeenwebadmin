import { CommonModule } from '@angular/common';
import { Component, ElementRef, HostListener, OnDestroy, OnInit, QueryList, ViewChildren, afterNextRender, computed, inject, signal, DestroyRef, NgZone } from '@angular/core';
import { A11yModule } from '@angular/cdk/a11y';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, ParamMap, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subject, Subscription, debounceTime, distinctUntilChanged, takeUntil } from 'rxjs';
import { CoreService } from 'src/app/services/core.service';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { getVisiblePages, formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { extractApiErrorMessage } from '../../utils/api-error.util';
import { ADMIN_SEARCH_MAX_LENGTH, clampSearch } from '../../utils/search-text.util';
import { LoginService } from '../../services/login/login.service';
import { ContactUsAttachment, ContactUsDetail, ContactUsListItem, ContactUsStatus } from './interfaces/contact-us.model';
import { ContactUsService } from './services/contact-us.service';
import { appLocale } from 'src/app/utils/locale-format.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { CopyService } from '../../services/copy.service';
import { ShellScrollRestorationService } from '../../services/shell-scroll-restoration.service';

@Component({
  selector: 'app-contact-us-management', standalone: true,
  imports: [CommonModule, FormsModule, TranslateModule, TablerIconsModule, DashboardLoadingComponent, DashboardEmptyComponent, A11yModule, AppPluralPipe],
  templateUrl: './contact-us-management.component.html', styleUrls: ['./contact-us-management.component.scss', './contact-us-layout.scss']
})
export class ContactUsManagementComponent implements OnInit, OnDestroy {
  private readonly copier = inject(CopyService);
  private readonly service = inject(ContactUsService);
  private readonly translate = inject(TranslateService);
  private readonly toastr = inject(ToastrService);
  private readonly core = inject(CoreService);
  private readonly login = inject(LoginService);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  /** The d3 shell's scroller; optional so the page still works (and tests) outside the shell. */
  private readonly shellScroll = inject(ShellScrollRestorationService, { optional: true });
  private readonly searchChanges = new Subject<string>();
  private readonly destroy$ = new Subject<void>();
  private detailRequest?: Subscription;
  private listRequest?: Subscription;
  private drawerTrigger?: HTMLElement;
  private previewTrigger?: HTMLElement;

  readonly dir = computed(() => this.core.getOptionsSignal()().dir);
  readonly canClose = computed(() => this.login.permissions().some(p => p.toLowerCase() === 'contactus.close'.toLowerCase()));
  items = signal<ContactUsListItem[]>([]); loading = signal(false); error = signal(''); forbidden = signal(false);
  selected = signal<ContactUsDetail | null>(null); detailLoading = signal(false); detailError = signal('');
  /** Small screens clamp a long subject in the drawer header; tapping it shows the whole subject. */
  subjectOpen = signal(false);
  status = signal<ContactUsStatus | 'all'>('all'); search = ''; page = signal(1); pageSize = 20;
  totalCount = signal(0); totalPages = signal(1); closeDialogOpen = signal(false); closing = signal(false); closeNote = '';
  previewAttachment = signal<ContactUsAttachment | null>(null);
  /** The API rejects a longer search with a 400 (BUG-3872). */
  readonly searchMax = ADMIN_SEARCH_MAX_LENGTH;
  /** Whether the list on screen was loaded with a search term (decides the empty message). */
  hasSearch = signal(false);

  // ── Layout state (display only) ──

  readonly statusOptions: (ContactUsStatus | 'all')[] = ['all', 'New', 'Viewed', 'Closed'];
  readonly statusParts: { id: ContactUsStatus; tone: string }[] = [
    { id: 'New', tone: 'amber' },
    { id: 'Viewed', tone: 'grey' },
    { id: 'Closed', tone: 'green' },
  ];
  /** Total per status for the summary and tab badges (one page-size-1 request each); null until known. */
  counts = signal<Record<ContactUsStatus | 'all', number | null>>({ all: null, New: null, Viewed: null, Closed: null });
  private countRequests: { unsubscribe(): void }[] = [];

  @ViewChildren('tabBtn') private tabBtns!: QueryList<ElementRef<HTMLButtonElement>>;
  thumb: { width: number; height: number; x: number; y: number } | null = null;
  /** False for the first placement, so the thumb appears in place instead of sliding in. */
  thumbReady = false;

  constructor() {
    afterNextRender(() => {
      this.observeTabs();
      this.moveThumb();
      this.tabBtns?.changes.subscribe(() => this.observeTabs());
    });
    inject(DestroyRef).onDestroy(() => this.tabsObserver?.disconnect());
  }

  private readonly thumbZone = inject(NgZone);

  private tabsObserver?: ResizeObserver;


  /** Watches every tab's size so the thumb always matches the active tab. */

  private observeTabs() {

    this.tabsObserver?.disconnect();

    if (typeof ResizeObserver === 'undefined') return;

    this.tabsObserver = new ResizeObserver(() => this.thumbZone.run(() => this.moveThumb()));

    this.tabBtns?.forEach((b) => this.tabsObserver!.observe(b.nativeElement));


    // The bar too: a tab can move (another one grew) without its own size changing.


    const bar = this.tabBtns?.first?.nativeElement.parentElement;


    if (bar) this.tabsObserver.observe(bar);

  }


  @HostListener('window:resize')
  moveThumb(): void {
    const btn = this.tabBtns?.find(b => b.nativeElement.dataset['tab'] === this.status())?.nativeElement;
    if (!btn) return;
    const first = !this.thumb;
    this.thumb = { width: btn.offsetWidth, height: btn.offsetHeight, x: btn.offsetLeft, y: btn.offsetTop };
    if (first) {
      // Tab widths change once the web font is in: measure again (still without sliding).
      document.fonts?.ready.then(() => this.moveThumb());
    }
  }

  /** Status counts ignore the search box, like the tabs themselves. */
  loadCounts(): void {
    this.countRequests.forEach(r => r.unsubscribe());
    this.countRequests = this.statusOptions.map(option =>
      this.service.getRequests({ status: option === 'all' ? undefined : option, page: 1, pageSize: 1 }).subscribe({
        next: r => { this.counts.update(c => ({ ...c, [option]: r.totalCount ?? 0 })); setTimeout(() => this.moveThumb()); },
        error: () => this.counts.update(c => ({ ...c, [option]: null })),
      })
    );
  }

  /** Copies an email / phone from the side panel. */
  copy(value: string): void {
    this.copier.copy(value, { successKey: 'd3.contactUs.layout.copied' });
  }

  private get currentIndex(): number {
    const id = this.selected()?.externalId;
    return id ? this.items().findIndex(r => r.externalId === id) : -1;
  }

  /** Previous / next message of the current list page, without closing the panel. */
  canStep(delta: number): boolean {
    const i = this.currentIndex;
    return i >= 0 && !this.detailLoading() && !!this.items()[i + delta];
  }

  step(delta: number): void {
    if (!this.canStep(delta)) return;
    const next = this.items()[this.currentIndex + delta];
    this.openById(next.externalId, undefined, next.status);
  }

  ngOnInit(): void {
    this.loadCounts();
    this.searchChanges.pipe(debounceTime(350), distinctUntilChanged(), takeUntil(this.destroy$)).subscribe(() => { this.page.set(1); this.syncUrl(); this.load(); });
    // BUG-3952: the status tab and page live in the URL so a copied link opens on them.
    // Followed (not read once) since the side menu reuses this page when only the query
    // changes; the first emission (synchronous) sets the state and makes the first load.
    this.route.queryParamMap.pipe(takeUntil(this.destroy$)).subscribe(q => this.applyUrl(q));
    // ?id=<externalId> (from a "new contact request" notification) opens that request's
    // details. The param is dropped once read, so a reload or closing the drawer doesn't
    // reopen it; the list keeps loading underneath as usual.
    this.route.queryParamMap.pipe(takeUntil(this.destroy$)).subscribe(params => {
      const id = params.get('id')?.trim();
      if (!id) return;
      this.openById(id);
      this.router.navigate([], { relativeTo: this.route, queryParams: { id: null }, queryParamsHandling: 'merge', replaceUrl: true });
    });
  }
  ngOnDestroy(): void { this.countRequests.forEach(r => r.unsubscribe()); this.detailRequest?.unsubscribe(); this.listRequest?.unsubscribe(); this.destroy$.next(); this.destroy$.complete(); }
  onSearch(value: string): void { value = clampSearch(value); this.search = value; this.searchChanges.next(value.trim()); }
  clearSearch(): void { this.onSearch(''); }
  setStatus(value: ContactUsStatus | 'all'): void {
    // The thumb slides only when the user changes tab.
    this.thumbReady = true; this.status.set(value); this.page.set(1); this.syncUrl(); setTimeout(() => this.moveThumb()); this.load(); }
  /** The status/page last read from or written to the URL — skips the echo of our own writes. */
  private urlKey = '';
  private applyUrl(q: ParamMap): void {
    const s = q.get('status')?.trim().toLowerCase();
    const status = this.statusOptions.find(o => o.toLowerCase() === s) ?? 'all';
    const n = Number(q.get('page'));
    const page = Number.isInteger(n) && n >= 1 ? n : 1;
    const key = `${status}:${page}`;
    if (key === this.urlKey) return;
    const statusChanged = status !== this.status();
    this.urlKey = key;
    this.status.set(status);
    this.page.set(page);
    this.load();
    if (statusChanged) setTimeout(() => this.moveThumb());
  }
  /** Writes the status tab and page to the URL — defaults (and the search text) stay out of it. */
  private syncUrl(): void {
    this.urlKey = `${this.status()}:${this.page()}`;
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { status: this.status() === 'all' ? null : this.status(), page: this.page() > 1 ? this.page() : null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }
  load(): void {
    this.listRequest?.unsubscribe();
    this.loading.set(true); this.error.set('');
    this.hasSearch.set(!!this.search.trim());
    this.listRequest = this.service.getRequests({ status: this.status() === 'all' ? undefined : this.status() as ContactUsStatus, search: this.search.trim() || undefined, page: this.page(), pageSize: this.pageSize }).subscribe({
      next: r => {
        const pages = Math.max(1, r.totalPages || 1);
        if (this.page() > pages) { this.page.set(pages); this.syncUrl(); this.load(); return; }
        this.items.set(r.data || []); this.totalCount.set(r.totalCount || 0); this.totalPages.set(pages); this.loading.set(false);
      },
      // The list's own error state only shows the localized fallback text — the raw
      // backend/network message (e.g. an infra-level "API request failed.") is a
      // debugging detail, not something to surface on this page. 403 is the one status
      // this API returns directly (missing ContactUs.View), so it gets its own message.
      error: (e: HttpErrorResponse) => {
        this.forbidden.set(e?.status === 403);
        this.error.set(this.translate.instant(this.forbidden() ? 'd3.contactUs.errors.forbidden' : 'd3.contactUs.errors.load')); this.loading.set(false);
      }
    });
  }
  changePage(value: number): void { if (value < 1 || value > this.totalPages() || value === this.page()) return; this.page.set(value); this.syncUrl(); this.shellScroll?.scrollToTop(); this.load(); }
  open(item: ContactUsListItem, trigger?: Event): void { this.openById(item.externalId, trigger, item.status); }
  /** listedStatus: the row's status as shown, when opened from the list (a change reloads a filtered list). */
  private openById(externalId: string, trigger?: Event, listedStatus?: ContactUsStatus): void {
    this.detailRequest?.unsubscribe();
    this.drawerTrigger = trigger?.currentTarget as HTMLElement | undefined;
    this.detailLoading.set(true); this.detailError.set(''); this.selected.set(null); this.subjectOpen.set(false);
    this.detailRequest = this.service.getRequest(externalId).subscribe({
      next: detail => { if (listedStatus !== undefined && listedStatus !== detail.status) this.loadCounts(); this.selected.set(detail); this.detailLoading.set(false); this.items.update(rows => rows.map(r => r.externalId === externalId ? { ...r, status: detail.status } : r)); if (listedStatus !== undefined && listedStatus !== detail.status && this.status() !== 'all') this.load(); },
      error: e => { this.detailError.set(extractApiErrorMessage(e, this.translate.instant('d3.contactUs.errors.detail'))); this.detailLoading.set(false); }
    });
  }
  closePanel(): void { this.closePreview(false); this.detailRequest?.unsubscribe(); this.detailRequest = undefined; this.detailLoading.set(false); this.selected.set(null); this.detailError.set(''); const trigger = this.drawerTrigger; this.drawerTrigger = undefined; setTimeout(() => trigger?.focus()); }
  statusKey(value: ContactUsStatus): string { return `d3.contactUs.status.${value.toLowerCase()}`; }
  formatBytes(bytes: number): string { if (!bytes) return '0 KB'; const units = ['B', 'KB', 'MB', 'GB']; const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), 3); return `${(bytes / Math.pow(1024, i)).toFixed(i ? 1 : 0)} ${units[i]}`; }
  readonly visiblePages = computed(() => getVisiblePages(this.page(), this.totalPages()));
  fmt(value: number): string { return formatLocalizedNumber(value, this.translate.currentLang); }

  // Same locale as the page header's date (ar-EG = Gregorian months, Arabic digits), e.g. "٦ أكتوبر ٢٠٢٦" / "١١:٠٩ ص".
  private dateLocale(): string { return appLocale(this.translate.currentLang); }
  fmtDate(value: string | null | undefined): string {
    return value ? new Intl.DateTimeFormat(this.dateLocale(), { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date(value)) : '';
  }
  fmtTime(value: string | null | undefined): string {
    return value ? new Intl.DateTimeFormat(this.dateLocale(), { hour: 'numeric', minute: '2-digit' }).format(new Date(value)) : '';
  }
  fmtDateTime(value: string | null | undefined): string {
    return value ? `${this.fmtDate(value)} — ${this.fmtTime(value)}` : '';
  }
  /** The API stores the closing note in a 2000-char column and rejects anything longer. */
  readonly closeNoteMax = 2000;
  get closeNoteLength(): number { return this.closeNote.trim().length; }
  get closeNoteTooLong(): boolean { return this.closeNoteLength > this.closeNoteMax; }
  showCloseDialog(): void { if (!this.canClose()) return; this.closeNote = ''; this.closeDialogOpen.set(true); }
  dismissCloseDialog(): void { if (!this.closing()) this.closeDialogOpen.set(false); }
  isImage(file: ContactUsAttachment): boolean { return file.contentType?.toLowerCase().startsWith('image/') || /\.(png|jpe?g|gif|webp|bmp|avif)$/i.test(file.fileName); }
  openPreview(file: ContactUsAttachment, event: Event): void { this.previewTrigger = event.currentTarget as HTMLElement; this.previewAttachment.set(file); }
  closePreview(restoreFocus = true): void { if (!this.previewAttachment()) return; this.previewAttachment.set(null); const trigger = this.previewTrigger; this.previewTrigger = undefined; if (restoreFocus) setTimeout(() => trigger?.focus()); }
  @HostListener('document:keydown.escape')
  onEscape(): void { if (this.previewAttachment()) this.closePreview(); else if (this.closeDialogOpen()) this.dismissCloseDialog(); else if (this.detailLoading() || this.selected() || this.detailError()) this.closePanel(); }
  confirmClose(): void {
    // BUG-2739: the button is already hidden without ContactUs.Close; guard the handler too.
    const detail = this.selected(); if (!detail || !this.canClose() || this.closing() || this.closeNoteTooLong) return;
    this.closing.set(true);
    this.service.closeRequest(detail.externalId, this.closeNote.trim() || undefined).subscribe({
      next: () => {
        const optimistic = { ...detail, status: 'Closed' as ContactUsStatus, closingNote: this.closeNote.trim() || null, closedAtUtc: new Date().toISOString() };
        this.applyDetail(optimistic); this.closeDialogOpen.set(false); this.closing.set(false); this.loadCounts(); if (this.status() !== 'all') this.load(); this.toastr.success(this.translate.instant('d3.contactUs.close.success'));
        // Re-read the server's copy: if another admin closed it first the API answers
        // "Already closed." and keeps the original note/time, which the optimistic copy
        // above would otherwise misreport. Safe to call — the request is no longer New.
        this.detailRequest?.unsubscribe();
        this.detailRequest = this.service.getRequest(detail.externalId).subscribe({ next: fresh => { if (this.selected()?.externalId === fresh.externalId) this.applyDetail(fresh); } });
      },
      error: e => { this.closing.set(false); this.toastr.error(extractApiErrorMessage(e, this.translate.instant('d3.contactUs.errors.close'))); }
    });
  }
  private applyDetail(detail: ContactUsDetail): void {
    this.selected.set(detail);
    this.items.update(rows => rows.map(r => r.externalId === detail.externalId ? { ...r, status: detail.status, closingNote: detail.closingNote } : r));
  }
}

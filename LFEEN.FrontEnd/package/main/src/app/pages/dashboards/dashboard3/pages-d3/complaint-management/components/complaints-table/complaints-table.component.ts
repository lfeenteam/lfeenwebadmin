import { Component, ElementRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, ViewChild, computed, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MaterialModule } from 'src/app/material.module';
import { MatMenu } from '@angular/material/menu';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';
import { Subject, Subscription, debounceTime, distinctUntilChanged, finalize } from 'rxjs';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ToastrService } from 'ngx-toastr';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { ASSIGN_DELAY_THRESHOLD_HOURS, AssignableEmployee, CLIENT_TICKET_DEPARTMENT_OPTIONS, Complaint, canAssignTicket, canOpenTicketType, ComplaintTab, clientPhoneUnlessName, isInactiveEmployee, isUnengagedStatus, ticketSubjectLabelKey } from '../../interfaces/complaint.model';
import { LoginService } from '../../../../services/login/login.service';
import { ComplaintService } from '../../services/complaint.service';
import { appLocale } from 'src/app/utils/locale-format.util';
import { formatRelativeTime, parseApiUtc } from 'src/app/utils/date-format.util';
import { getVisiblePages } from 'src/app/utils/pagination.util';
import { ADMIN_SEARCH_MAX_LENGTH, clampSearch, normalizeSearchText } from '../../../../utils/search-text.util';
import { nameInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';
import { RouterLink } from '@angular/router';
import { PAGE_ACCESS, canAccessPage } from 'src/app/guards/page-access';
import { isForbiddenError } from '../../../../utils/transport-error.util';

@Component({
  selector: 'app-complaints-table',
  standalone: true,
  imports: [CommonModule, FormsModule, MaterialModule, TablerIconsModule, TranslateModule, DashboardLoadingComponent, RouterLink],
  templateUrl: './complaints-table.component.html',
  styleUrl: './complaints-table.component.scss'
})
export class ComplaintsTableComponent implements OnChanges {
  @Input() complaints: Complaint[] = [];
  @Input() selectedId: string | null = null;
  @Input() activeTab: ComplaintTab = 'customers';
  @Input() compact = false;
  @Input() loading = false;

  /** Server-driven pagination/filtering (used for the customers/client-tickets tab). When null, the table falls back to local client-side filtering & pagination. */
  @Input() serverTotalCount: number | null = null;
  @Input() serverTotalPages: number | null = null;
  @Input() serverCurrentPage: number | null = null;
  /** Page size the parent requests from the API. Falls back to the local `pageSize` when not provided. */
  @Input() serverPageSize: number | null = null;
  @Input() statusFilterValue: number | string | null = null;
  @Input() statusOptions: { value: number | string; labelKey: string }[] = [];
  @Input() allOptionLabelKey = 'd3.complaints.table.allStatuses';
  /** Overrides the generic empty-state text (e.g. a host-tab-specific "no tickets match the current filters" message). */
  @Input() emptyMessageKey = 'd3.complaints.table.empty';
  /** Shows a "clear filters" action inside the empty state — only meaningful when filters are actually active. */
  @Input() showClearFiltersInEmpty = false;

  @Output() rowSelect = new EventEmitter<Complaint>();
  @Output() detailSelect = new EventEmitter<Complaint>();
  /** Fired once an employee is picked from the inline assign popover and the assignment call succeeds. */
  @Output() assignConfirm = new EventEmitter<{ complaintId: string; employee: AssignableEmployee }>();
  /** Fired when the API rejects an assign because the ticket's assignee changed under us —
   * the row is stale, so the parent refetches the list. */
  @Output() assignConflict = new EventEmitter<void>();
  @Output() searchChange = new EventEmitter<string>();
  @Output() statusFilterChange = new EventEmitter<number | string | null>();
  @Output() pageChange = new EventEmitter<number>();
  @Output() clearFilters = new EventEmitter<void>();

  @ViewChild('assignMenu') assignMenu!: MatMenu;
  @ViewChild('assignSearchInput') assignSearchInput?: ElementRef<HTMLInputElement>;

  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private loginService = inject(LoginService);
  private complaintService = inject(ComplaintService);
  /** BUG-2739: view-only admins see who a ticket is assigned to but can't (re)assign it.
   * BUG-4460: a client ticket needs ClientTickets.Assign itself — Reply/Update/Claim opened a
   * popover whose employee list the API refuses. See canAssignTicket. */
  private readonly canAssignClient = computed(() => canAssignTicket(this.loginService.permissions(), 'customer'));
  private readonly canAssignHost = computed(() => canAssignTicket(this.loginService.permissions(), 'host'));
  canAssign(complaint: Complaint): boolean {
    return complaint.type === 'customer' ? this.canAssignClient() : this.canAssignHost();
  }
  /** BUG-4459: the resolved tab's open arrow is off for a ticket type the admin can't read
   * (client → ClientTickets.View, host → MerchantTickets.View) instead of leading to a 403. */
  private readonly canOpenClient = computed(() => canOpenTicketType(this.loginService.permissions(), 'customer'));
  private readonly canOpenHost = computed(() => canOpenTicketType(this.loginService.permissions(), 'host'));
  canOpenResolved(complaint: Complaint): boolean {
    return complaint.type === 'customer' ? this.canOpenClient() : this.canOpenHost();
  }
  /** BUG-4108: the account name links to its page only for admins who can open account-management. */
  private readonly canOpenAccounts = computed(() =>
    canAccessPage(PAGE_ACCESS.accounts, this.loginService.permissions(), this.loginService.sidebar()));
  /** BUG-4107: the client's phone links to their profile only for admins who can open the clients page. */
  private readonly canOpenClients = computed(() =>
    canAccessPage(PAGE_ACCESS.clients, this.loginService.permissions(), this.loginService.sidebar()));
  private searchSubject = new Subject<string>();
  private assignSearchSubject = new Subject<string>();

  searchQuery = '';
  /** The API rejects a longer search with a 400 (BUG-3634). */
  readonly searchMax = ADMIN_SEARCH_MAX_LENGTH;
  currentPage = 1;
  readonly pageSize = 8;

  // ── Inline assign popover state ──────────────────────────────────────────
  assigningComplaint: Complaint | null = null;
  assignSearchTerm = '';
  assignEmployees: AssignableEmployee[] = [];
  assignLoading = false;
  /** BUG-4123: the employee list failed to load — shown as an error with retry, not as "no matching employees". */
  assignError = false;
  assignForbidden = false;
  assignSubmitting = false;
  private assignPage = 1;
  private assignTotalPages = 1;
  readonly assignPageSize = 10;
  /** Only the latest employee-list request may update the popover — an older search answering
   * late used to overwrite (or, failing, flag an error over) the newer results. */
  private assignSub?: Subscription;

  constructor() {
    this.searchSubject
      .pipe(debounceTime(400), distinctUntilChanged(), takeUntilDestroyed())
      .subscribe(term => this.searchChange.emit(term.trim()));

    this.assignSearchSubject
      .pipe(debounceTime(300), distinctUntilChanged(), takeUntilDestroyed())
      .subscribe(term => this.loadAssignEmployees(term, true));
  }

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['complaints'] && !this.serverMode) {
      this.currentPage = 1;
    }
    if (changes['serverCurrentPage'] && this.serverCurrentPage != null) {
      this.currentPage = this.serverCurrentPage;
    }
  }

  get serverMode(): boolean {
    return this.serverTotalCount !== null;
  }

  get filtered(): Complaint[] {
    // Arabic / Persian digits as Latin, case and hamza forms folded (BUG-3888).
    const q = normalizeSearchText(this.searchQuery);
    if (!q) return this.complaints;
    return this.complaints.filter(c =>
      [c.clientName, c.clientNameEn, c.clientCode, c.subject, c.subjectEn]
        .some(field => normalizeSearchText(field).includes(q))
    );
  }

  get pagedComplaints(): Complaint[] {
    if (this.serverMode) return this.complaints;
    const start = (this.currentPage - 1) * this.pageSize;
    return this.filtered.slice(start, start + this.pageSize);
  }

  get hostSupportMode(): boolean {
    return this.activeTab === 'hosts';
  }

  get resolvedMode(): boolean {
    return this.activeTab === 'resolved';
  }

  get totalPages(): number {
    if (this.serverMode) return Math.max(1, this.serverTotalPages ?? 1);
    return Math.max(1, Math.ceil(this.filtered.length / this.pageSize));
  }

  // Compact list (1 2 3 4 … 13 14 15) so the pager fits a phone screen.
  get visiblePages(): (number | '...')[] {
    return getVisiblePages(this.currentPage, this.totalPages);
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages) return;
    this.currentPage = page;
    if (this.serverMode) {
      this.pageChange.emit(page);
    }
  }

  onSearchInput(value: string): void {
    this.currentPage = 1;
    if (this.serverMode) {
      this.searchSubject.next(clampSearch(value));
    }
  }

  get selectedStatusLabel(): string {
    if (this.statusFilterValue == null) return this.allOptionLabelKey;
    return this.statusOptions.find(o => o.value === this.statusFilterValue)?.labelKey ?? this.allOptionLabelKey;
  }

  onStatusSelect(value: number | string | null): void {
    this.currentPage = 1;
    this.statusFilterChange.emit(value);
  }

  displayPage(page: number): string {
    return new Intl.NumberFormat(appLocale(this.currentDir === 'rtl' ? 'ar' : 'en')).format(page);
  }

  get paginationSummary(): string {
    const formatter = new Intl.NumberFormat(appLocale(this.currentDir === 'rtl' ? 'ar' : 'en'));

    if (this.serverMode) {
      // BUG-2602: the range of rows on this page ("21–22 of 22"), not a fixed/cumulative count.
      const totalCount = this.serverTotalCount ?? 0;
      const pageSize = this.serverPageSize ?? this.pageSize;
      const total = formatter.format(totalCount);
      if (this.complaints.length === 0) {
        return this.currentDir === 'rtl'
          ? `عرض ${formatter.format(0)} من أصل ${total} تذكرة`
          : `Showing ${formatter.format(0)} of ${total} tickets`;
      }
      const startCount = Math.min((this.currentPage - 1) * pageSize + 1, totalCount);
      const endCount = Math.min(startCount + this.complaints.length - 1, totalCount);
      const range = startCount === endCount
        ? formatter.format(startCount)
        : `${formatter.format(startCount)}–${formatter.format(endCount)}`;
      return this.currentDir === 'rtl'
        ? `عرض ${range} من أصل ${total} تذكرة`
        : `Showing ${range} of ${total} tickets`;
    }

    const total = formatter.format(this.filtered.length);
    const shown = formatter.format(Math.min(this.currentPage * this.pageSize, this.filtered.length));

    return this.currentDir === 'rtl'
      ? `عرض ${shown} من أصل ${total} شكوى`
      : `Showing ${shown} of ${total} complaints`;
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  statusLabelKey(status: Complaint['status']): string {
    const map: Record<string, string> = {
      new:         'd3.complaints.status.new',
      bot:         'd3.complaints.status.bot',
      in_progress: 'd3.complaints.status.inProgress',
      closed:      'd3.complaints.status.closed',
      pending:     'd3.complaints.status.pending',
      replied:     'd3.complaints.status.replied',
      resolved:    'd3.complaints.status.resolved',
    };
    return map[status] ?? '';
  }

  /** "resolved" tab badge — the ticket's real ending, not a blanket "replied & resolved". */
  resolvedOutcomeLabelKey(complaint: Complaint): string {
    switch (complaint.resolvedOutcome) {
      case 'closedBySelf':
        // BUG-4822: a captain's own close reads "closed by the captain", not "by the host".
        if (complaint.isFromDriver) return 'd3.complaints.resolvedOutcome.closedByDriver';
        // BUG-5236: likewise a worker's own close reads "closed by the worker".
        if (complaint.isFromWorker) return 'd3.complaints.resolvedOutcome.closedByWorker';
        return complaint.type === 'host'
          ? 'd3.complaints.resolvedOutcome.closedByHost'
          : 'd3.complaints.resolvedOutcome.closedByClient';
      case 'closedByAdmin':
        return 'd3.complaints.resolvedOutcome.closedByAdmin';
      case 'autoClosed':
        return 'd3.complaints.resolvedOutcome.autoClosed';
      default:
        return 'd3.complaints.resolvedOutcome.resolvedByAgent';
    }
  }

  displayClientName(complaint: Complaint): string {
    return this.translate.currentLang === 'en'
      ? complaint.clientNameEn ?? complaint.clientName
      : complaint.clientName;
  }

  /** Last-activity cell: "3 days ago", how far a 30-day bar is filled, and a tone that turns
   * amber after 2 days and red after 14 days without activity. Null when the API sent no time. */
  activityOf(complaint: Complaint): { ago: string; pct: number; tone: '' | 'late' | 'overdue' } | null {
    const iso = complaint.lastMessageAtUtc;
    if (!iso) return null;
    const lang = this.translate.currentLang === 'en' ? 'en' : 'ar';
    const key = `${iso}|${lang}`;
    const cached = this.activityCache.get(complaint);
    if (cached?.key === key) return cached.value;

    // The API's UTC timestamps sometimes come without a zone suffix; an offset (+03:00) is kept as-is.
    const parsed = parseApiUtc(iso);
    if (!parsed) return null;

    const now = Date.now();
    // A time slightly ahead of the local clock reads as "1 minute ago", never "in 1 minute".
    const time = Math.min(parsed.getTime(), now);
    const days = (now - time) / 86_400_000;
    const ago = formatRelativeTime(time, lang === 'ar' ? 'ar-u-nu-latn' : 'en', { now, minUnit: 'minute' });

    const value = {
      ago,
      pct: Math.max(4, Math.min(100, Math.round((days / 30) * 100))),
      tone: (days > 14 ? 'overdue' : days > 2 ? 'late' : '') as '' | 'late' | 'overdue',
    };
    this.activityCache.set(complaint, { key, value });
    return value;
  }

  private readonly activityCache = new WeakMap<Complaint, { key: string; value: { ago: string; pct: number; tone: '' | 'late' | 'overdue' } }>();

  displayDate(complaint: Complaint): string {
    return this.translate.currentLang === 'en'
      ? complaint.dateEn ?? complaint.date
      : complaint.date;
  }

  /** Truncates by word count (not characters) so short words aren't cut mid-word —
   * used for the subject column, which only has room for a few words per row. */
  private truncateWords(text: string, wordLimit = 4): string {
    const words = text.trim().split(/\s+/);
    return words.length > wordLimit ? `${words.slice(0, wordLimit).join(' ')}...` : text;
  }

  displaySubject(complaint: Complaint): string {
    const subject = complaint.subject?.trim();
    if (subject) {
      // Raw subject first, then the API's English label (covers topics missing from the local list).
      const key = ticketSubjectLabelKey(subject) ?? ticketSubjectLabelKey(complaint.subjectEn);
      if (key) return this.translate.instant(key);
      const text = this.translate.currentLang === 'en'
        ? complaint.subjectEn?.trim() || subject
        : subject;
      return this.truncateWords(text);
    }

    // BUG-2951: list mappers always send messages: [], so a ticket with no subject must fall
    // back to a translated "No subject" label — never to placeholder text.
    const firstMessage = complaint.messages?.[0];
    const content = (firstMessage
      ? this.translate.currentLang === 'en'
        ? firstMessage.contentEn ?? firstMessage.content
        : firstMessage.content
      : '')?.trim();

    return content ? this.truncateWords(content) : this.translate.instant('d3.complaints.subjects.none');
  }

  displayResolvedSubject(complaint: Complaint): string {
    const subject = complaint.subject?.trim();
    if (subject) {
      // Raw subject first, then the API's English label (covers topics missing from the local list).
      const key = ticketSubjectLabelKey(subject) ?? ticketSubjectLabelKey(complaint.subjectEn);
      if (key) return this.translate.instant(key);
      const text = this.translate.currentLang === 'en'
        ? complaint.subjectEn?.trim() || subject
        : subject;
      return text.length > 50 ? `${text.slice(0, 50)}...` : text;
    }
    return this.displaySubject(complaint);
  }

  displayReplyDate(complaint: Complaint): string {
    if (complaint.replyDate) {
      return this.translate.currentLang === 'en'
        ? complaint.replyDateEn ?? complaint.replyDate
        : complaint.replyDate;
    }
    return this.displayDate(complaint);
  }

  /** BUG-4108: the account a host ticket was opened from, shown under the user's name.
   * Hidden when unknown (old tickets) or when it is already the name shown (resolved tab
   * falls back to the account name when the user name is empty). */
  accountLabel(complaint: Complaint): string | null {
    if (complaint.type !== 'host' || !complaint.accountName) return null;
    return complaint.accountName === complaint.clientName ? null : complaint.accountName;
  }

  /** Router commands to the account's review page, or null when it can't be opened. */
  accountLink(complaint: Complaint): string[] | null {
    if (complaint.type !== 'host' || !complaint.accountId || !this.canOpenAccounts()) return null;
    const lang = this.translate.currentLang === 'en' ? 'en' : 'ar';
    return ['/', lang, 'd3', 'account-management', 'review', complaint.accountId];
  }

  /** BUG-4107: router commands to a customer ticket's client profile, or null when it can't be opened. */
  clientLink(complaint: Complaint): string[] | null {
    if (complaint.type !== 'customer' || !complaint.clientUserId || !this.canOpenClients()) return null;
    const lang = this.translate.currentLang === 'en' ? 'en' : 'ar';
    return ['/', lang, 'd3', 'clients', complaint.clientUserId];
  }

  /** BUG-4107: the phone to show under the name — null when there is none, or when the name shown
   * already is that phone (a client with no name: the API sends the phone as the name). */
  clientPhoneLine(complaint: Complaint): string | null {
    if (complaint.type !== 'customer') return null;
    return clientPhoneUnlessName(this.displayClientName(complaint), complaint.clientPhone);
  }

  displayPropertyName(complaint: Complaint): string {
    // A captain's ticket has no building: "-" like any ticket without one. The captain badge
    // under the opener's name already says who opened it.
    return complaint.propertyName ?? '-';
  }

  displayDepartmentName(complaint: Complaint): string {
    return complaint.departmentName ?? '-';
  }

  /** Client tickets return the raw department enum ("General"…); map it to its i18n key
   * so the label follows the current language. Falls back to the raw value. */
  clientDepartmentLabel(complaint: Complaint): string {
    if (!complaint.department) return '-';
    const key = CLIENT_TICKET_DEPARTMENT_OPTIONS.find(o => o.value === complaint.department)?.labelKey;
    return key ? this.translate.instant(key) : complaint.department;
  }

  displayAssignedAdminName(complaint: Complaint): string {
    return complaint.assignedAdminName ?? this.translate.instant('d3.complaints.hostFilters.notAssigned');
  }

  get searchPlaceholder(): string {
    if (this.resolvedMode) {
      // BUG-4107: the resolved search also matches a client's phone.
      return this.translate.instant('d3.complaints.table.resolvedSearchPlaceholder');
    }
    // BUG-4107: the client-tickets search also matches the client's phone.
    if (this.activeTab === 'customers') {
      return this.translate.instant('d3.complaints.table.customerSearchPlaceholder');
    }
    return this.translate.instant('d3.complaints.table.searchPlaceholder');
  }

  isAssignedToMe(complaint: Complaint): boolean {
    const user = this.loginService.getUser();
    if (!user) return false;
    // Host tickets carry a real assignedAdminUserId — compare by id when we have one.
    // Client tickets never get an id back from the backend (only the assignee's name),
    // so fall back to a name match for those.
    if (complaint.assignedAdminUserId) {
      return complaint.assignedAdminUserId === user.userId;
    }
    return !!user.fullName && user.fullName === complaint.assignedAdminName;
  }

  /** When the current assignee last acted on the ticket: the later of the assignment and their
   * last reply. Until the API sends those fields, lastMessageAtUtc stands in as an approximation
   * (it can't tell who sent the last message or when the ticket was assigned). */
  private lastAgentActivityMs(complaint: Complaint): number | null {
    const agentTimes = [complaint.assignedAtUtc, complaint.lastAgentReplyAtUtc]
      .filter((t): t is string => !!t)
      .map(t => new Date(t).getTime());
    if (agentTimes.length) return Math.max(...agentTimes);
    return complaint.lastMessageAtUtc ? new Date(complaint.lastMessageAtUtc).getTime() : null;
  }

  /** Whole hours since the assignee last acted, or null when there's nothing to measure from. */
  delayedHours(complaint: Complaint): number | null {
    const since = this.lastAgentActivityMs(complaint);
    return since === null ? null : Math.floor((Date.now() - since) / (60 * 60 * 1000));
  }

  /** True once an assigned ticket has sat with no agent activity past the threshold while still
   * awaiting the agent's own action — 'replied'/'resolved'/'closed' mean the ball is elsewhere
   * (client/host, or done), so those never count as the agent stalling. */
  isDelayed(complaint: Complaint): boolean {
    if (!complaint.assignedAdminName) return false;
    if (complaint.status === 'replied' || complaint.status === 'resolved' || complaint.status === 'closed') return false;
    const hours = this.delayedHours(complaint);
    return hours !== null && hours >= ASSIGN_DELAY_THRESHOLD_HOURS;
  }

  assignButtonTitle(complaint: Complaint): string {
    if (this.isDelayed(complaint)) {
      return `${complaint.assignedAdminName} · ${translatePlural(this.translate, 'd3.complaints.table.assignDelayedMsg', this.delayedHours(complaint))}`;
    }
    if (this.isAssignLocked(complaint)) {
      return `${complaint.assignedAdminName} · ${this.translate.instant('d3.complaints.table.assignLockedMsg')}`;
    }
    return complaint.assignedAdminName || this.translate.instant('d3.complaints.table.assign');
  }

  /** BUG-3693: the assign button's accessible name carries the ticket number so screen readers
   * don't list «Assign» × N. It starts with the visible text (WCAG 2.5.3); the lock/delay note
   * in [title] is still read as the description. */
  assignAriaLabel(complaint: Complaint, visibleText: string): string {
    const ticket = complaint.ticketId || complaint.id;
    return visibleText === this.translate.instant('d3.complaints.table.assign')
      ? this.translate.instant('d3.complaints.table.assignTicketAria', { ticket })
      : this.translate.instant('d3.complaints.table.assigneeTicketAria', { label: visibleText, ticket });
  }

  /** Locked only once someone has actually engaged with the ticket (status moved past 'new') —
   * a bare assignment with no reply yet still lets anyone reassign it. My own tickets are never
   * locked, and neither are stalled ones (isDelayed) — a non-responsive assignee shouldn't block
   * someone else from picking it up. */
  isAssignLocked(complaint: Complaint): boolean {
    if (!complaint.assignedAdminName || this.isAssignedToMe(complaint)) return false;
    if (this.isDelayed(complaint)) return false;
    return !isUnengagedStatus(complaint.status);
  }

  onAssignBtnClick(complaint: Complaint): void {
    if (!this.canAssign(complaint)) return;
    if (this.isAssignLocked(complaint)) {
      this.toastr.info(this.assignButtonTitle(complaint));
      return;
    }
    this.assigningComplaint = complaint;
    this.assignSearchTerm = '';
    this.assignEmployees = [];
    this.assignPage = 1;
    this.assignTotalPages = 1;
    this.loadAssignEmployees();
  }

  /** null closes the popover for locked rows without opening the shared mat-menu instance. */
  assignMenuFor(complaint: Complaint): MatMenu | null {
    return !this.canAssign(complaint) || this.isAssignLocked(complaint) ? null : this.assignMenu;
  }

  onAssignMenuClosed(): void {
    this.assignSub?.unsubscribe();
    this.assigningComplaint = null;
    this.assignEmployees = [];
    this.assignSearchTerm = '';
    this.assignError = false;
    this.assignForbidden = false;
  }

  /** BUG-3326: MatMenu focuses its first item once it renders, which leaves the search out of reach
   * from the keyboard — move focus to the search after that. */
  focusAssignSearch(): void {
    setTimeout(() => this.assignSearchInput?.nativeElement.focus());
  }

  /** Keeps the menu's typeahead and Tab-to-close away from the search; ArrowDown moves to the first
   * employee and Escape still closes the menu. */
  onAssignSearchKeydown(event: KeyboardEvent): void {
    if (event.key === 'Escape') return;
    event.stopPropagation();
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      this.assignMenu.focusFirstItem('keyboard');
    }
  }

  /** ArrowUp on the first selectable employee goes back to the search. */
  onAssignItemKeydown(event: KeyboardEvent, employee: AssignableEmployee): void {
    if (event.key !== 'ArrowUp') return;
    const firstEnabled = this.assignEmployees.find(e => !this.isAssignInactive(e));
    if (employee !== firstEnabled) return;
    event.preventDefault();
    event.stopPropagation();
    this.assignSearchInput?.nativeElement.focus();
  }

  onAssignSearchChange(term: string): void {
    this.assignSearchTerm = term;
    this.assignSearchSubject.next(term);
  }

  private loadAssignEmployees(search = this.assignSearchTerm, reset = false): void {
    if (reset) {
      this.assignPage = 1;
      this.assignEmployees = [];
    }
    // Cancel first: its finalize clears assignLoading, which is set again just below.
    this.assignSub?.unsubscribe();
    this.assignLoading = true;
    this.assignError = false;
    this.assignForbidden = false;
    this.assignSub = this.complaintService.getAssignableEmployees(search || undefined, this.assignPage, this.assignPageSize)
      .pipe(finalize(() => this.assignLoading = false))
      .subscribe({
        next: result => {
          this.assignEmployees = this.assignPage === 1 ? result.data : [...this.assignEmployees, ...result.data];
          this.assignTotalPages = result.totalPages;
        },
        error: err => {
          // A failed "load more" keeps the rows already shown; step back so retry refetches the same page.
          if (this.assignPage > 1) this.assignPage -= 1;
          this.assignForbidden = isForbiddenError(err);
          this.assignError = true;
        },
      });
  }

  retryAssignEmployees(event: Event): void {
    // Keep the mat-menu open — a click inside it would otherwise close it.
    event.stopPropagation();
    // Rows on screen mean the failure was a "load more" — refetch the page after them.
    if (this.assignEmployees.length > 0) this.assignPage += 1;
    this.loadAssignEmployees(this.assignSearchTerm);
  }

  /** The retry is a menu item (reachable with the arrow keys) — ArrowUp from it goes back to the
   * search when no employee row sits above it. */
  onAssignRetryKeydown(event: KeyboardEvent): void {
    if (event.key !== 'ArrowUp' || this.assignEmployees.some(e => !this.isAssignInactive(e))) return;
    event.preventDefault();
    event.stopPropagation();
    this.assignSearchInput?.nativeElement.focus();
  }

  onAssignListScroll(event: Event): void {
    if (this.assignLoading || this.assignPage >= this.assignTotalPages) return;
    const el = event.target as HTMLElement;
    if (el.scrollTop + el.clientHeight >= el.scrollHeight - 48) {
      this.assignPage += 1;
      this.loadAssignEmployees(this.assignSearchTerm);
    }
  }

  isAssignSelected(employee: AssignableEmployee): boolean {
    return this.assigningComplaint?.assignedAdminUserId === employee.userId;
  }

  getAssignInitials(name: string): string {
    return nameInitials(name, { fallback: '', singleWord: 1 });
  }

  isAssignInactive(employee: AssignableEmployee): boolean {
    return isInactiveEmployee(employee);
  }

  selectAssignEmployee(employee: AssignableEmployee): void {
    const complaint = this.assigningComplaint;
    // A deactivated employee can't sign in to handle the ticket (BUG-2501).
    if (!complaint || this.assignSubmitting || isInactiveEmployee(employee) || !this.canAssign(complaint)) return;

    this.assignSubmitting = true;
    const request$ = complaint.type === 'customer'
      ? this.complaintService.assignClientTicket(complaint.id, employee.userId)
      : this.complaintService.assignTicket(complaint.id, employee.userId);
    request$
      .pipe(finalize(() => this.assignSubmitting = false))
      .subscribe({
        next: () => {
          this.toastr.success(this.translate.instant('d3.complaints.assignDialog.success'));
          this.assignConfirm.emit({ complaintId: complaint.id, employee });
        },
        error: err => {
          this.toastr.error(this.complaintService.assignErrorMessage(err) ?? this.translate.instant('d3.toast.errorOp'));
          if (this.complaintService.isAssignConflict(err)) this.assignConflict.emit();
        },
      });
  }

  onResolvedAction(complaint: Complaint): void {
    if (!this.canOpenResolved(complaint)) return;
    if (complaint.type === 'customer') {
      this.rowSelect.emit(complaint);
    } else {
      this.detailSelect.emit(complaint);
    }
  }
}

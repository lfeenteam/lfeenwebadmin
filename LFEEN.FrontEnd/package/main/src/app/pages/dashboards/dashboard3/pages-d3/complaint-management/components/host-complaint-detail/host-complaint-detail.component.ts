import { Component, inject, signal, computed, OnInit, OnDestroy, effect, DestroyRef, HostListener } from '@angular/core';
import { A11yModule } from '@angular/cdk/a11y';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { PAGE_ACCESS, canAccessPage } from 'src/app/guards/page-access';
import { Observable, Subject, catchError, combineLatest, map, of, startWith, switchMap, tap } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { ComplaintService } from '../../services/complaint.service';
import {
  AR_DATE_LOCALE, ComplaintStatus, TICKET_ATTACHMENT_ACCEPT, TICKET_ATTACHMENT_MAX_BYTES,
  TICKET_ATTACHMENT_NAME_MAX_LENGTH, TICKET_ATTACHMENT_URL_FRESH_MS, TicketAttachment, TicketDetail, TicketMessage,
  findTicketAttachment, isClosedTicketStatus, messageAttachments, ticketAccount, ticketActions, ticketAttachmentRejection,
  ticketClosure, ticketLastUpdate,
} from '../../interfaces/complaint.model';
import { PageTitleOverrideService } from '../../../../services/page-title-override.service';
import { LoginService } from '../../../../services/login/login.service';
import { DashboardEmptyComponent } from '../../../../../../../components/dashboard3/dashboard-empty/dashboard-empty.component';
import { TextDirPipe } from '../../../../../../../pipes/text-dir.pipe';
import { nameInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';
import { isForbiddenError } from 'src/app/pages/dashboards/dashboard3/utils/transport-error.util';

/** 'forbidden': the ticket read was refused with a 403 — "no permission", not a connection error (BUG-3836). */
type LoadState = 'loading' | 'ready' | 'notFound' | 'forbidden' | 'error';

type LoadResult =
  | { kind: 'ok'; detail: TicketDetail }
  | { kind: 'notFound' | 'forbidden' | 'error' };

@Component({
  selector: 'app-host-complaint-detail',
  standalone: true,
  imports: [A11yModule, CommonModule, FormsModule, RouterLink, TablerIconsModule, TranslateModule, DashboardEmptyComponent, TextDirPipe],
  templateUrl: './host-complaint-detail.component.html',
  styleUrl: './host-complaint-detail.component.scss'
})
export class HostComplaintDetailComponent implements OnInit, OnDestroy {
  private translate = inject(TranslateService);
  private route     = inject(ActivatedRoute);
  private router    = inject(Router);
  private service   = inject(ComplaintService);
  private pageTitleOverride = inject(PageTitleOverrideService);
  private loginService = inject(LoginService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  /** BUG-2739 / BUG-4117: what this admin may do on a host ticket, one MerchantTickets
   * permission per action — kept apart from readOnly so an open ticket isn't shown with
   * the "closed" banner to a view-only admin. */
  private readonly actions = computed(() => ticketActions(this.loginService.permissions(), 'host'));
  /** «الرد الرسمي» and its send / attach — MerchantTickets.Reply. */
  readonly canReply = computed(() => this.actions().reply);
  /** «إغلاق وحل الشكوى» here and in the page header — MerchantTickets.Update. */
  readonly canClose = computed(() => this.actions().update);
  /** BUG-4108: the account name links to its page only for admins who can open account-management. */
  private readonly canOpenAccounts = computed(() =>
    canAccessPage(PAGE_ACCESS.accounts, this.loginService.permissions(), this.loginService.sidebar()));

  replyText       = '';
  closeNote       = '';
  loading         = signal(true);
  sendingReply    = signal(false);
  showCloseDialog = signal(false);
  closingTicket   = signal(false);
  closeError      = signal<string | null>(null);
  ticket          = signal<TicketDetail | null>(null);
  selectedFile    = signal<File | null>(null);
  loadState       = signal<LoadState>('loading');
  viewOnly        = signal(false);
  /** Attachment whose fresh link is being fetched (BUG-2409) — its button shows busy. */
  refreshingAttachmentId = signal<string | null>(null);
  readonly attachmentAccept = TICKET_ATTACHMENT_ACCEPT;

  /** The ticket itself is finished (Resolved / Closed) — decided by its own status,
   * not by the link it was opened from (?mode=view), so a closed ticket can never be
   * replied to or closed again however it was reached. */
  isClosed = computed(() => {
    const t = this.ticket();
    return !!t && isClosedTicketStatus(t.status, t.closedAtUtc);
  });

  /** Read-only when opened from the resolved tab or when the ticket is already finished. */
  readOnly = computed(() => this.viewOnly() || this.isClosed());

  /** Mapped status for the badge, e.g. 'closed' → d3.complaints.status.closed. */
  statusKey = computed<ComplaintStatus | null>(() => {
    const t = this.ticket();
    return t ? this.service.mapTicketStatus(t.status) : null;
  });

  /** Id of the ticket currently in the URL — every write targets this, and
   * async results are dropped if it changed while they were in flight. */
  private ticketId = '';
  private reload$ = new Subject<void>();
  /** When the current ticket (and so its signed attachment links) was last fetched. */
  private loadedAt = 0;

  private lastTrigger = this.service.closeDialogTrigger();

  constructor() {
    effect(() => {
      const n = this.service.closeDialogTrigger();
      if (n > this.lastTrigger) {
        this.lastTrigger = n;
        this.openCloseDialog();
      }
    });

    // Tell the page header (outside this component) to hide "Close & resolve" unless a ticket
    // is actually on screen (not while loading, not found or failed — BUG-2813), on a finished
    // ticket, or for an admin who can't close tickets (BUG-2739, BUG-4117: MerchantTickets.Update).
    effect(() => this.service.detailReadOnly.set(
      this.loadState() !== 'ready' || this.isClosed() || !this.canClose()));
  }

  ngOnInit(): void {
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(q => this.viewOnly.set(q.get('mode') === 'view'));

    // The component is reused when only :id changes (address bar, back/forward,
    // notifications), so follow the param instead of reading the snapshot once.
    combineLatest([this.route.paramMap, this.reload$.pipe(startWith(undefined))]).pipe(
      map(([params]) => params.get('id') ?? ''),
      tap(id => this.resetFor(id)),
      switchMap((id): Observable<LoadResult> => !id
        ? of({ kind: 'notFound' })
        : this.service.getTicketById(id).pipe(
            map((detail): LoadResult => ({ kind: 'ok', detail })),
            catchError(err => of<LoadResult>({
              kind: err?.status === 404 || err?.status === 400 ? 'notFound'
                : isForbiddenError(err) ? 'forbidden'
                : 'error',
            })),
          )),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(result => {
      if (result.kind === 'ok') {
        this.ticket.set(result.detail);
        this.loadedAt = Date.now();
        this.pageTitleOverride.set(result.detail.subject);
        this.loadState.set('ready');
      } else {
        this.loadState.set(result.kind);
      }
      this.loading.set(false);
    });
  }

  retryLoad(): void {
    this.reload$.next();
  }

  backToList(): void {
    // BUG-2602: return to the tab and page the ticket was opened from.
    const q = this.route.snapshot.queryParamMap;
    const tab = q.get('tab');
    const page = q.get('page');
    this.router.navigate(['../'], {
      relativeTo: this.route,
      queryParams: tab ? { tab, ...(page ? { page } : {}) } : {},
    });
  }

  /** Clears everything tied to the previous ticket so a draft reply, an open close
   * dialog or stale details can never be applied to the ticket now in the URL. */
  private resetFor(id: string): void {
    this.ticketId = id;
    this.ticket.set(null);
    this.replyText = '';
    this.closeNote = '';
    this.selectedFile.set(null);
    this.refreshingAttachmentId.set(null);
    this.loadedAt = 0;
    this.showCloseDialog.set(false);
    this.closeError.set(null);
    this.sendingReply.set(false);
    this.closingTicket.set(false);
    this.pageTitleOverride.clear();
    this.loading.set(true);
    this.loadState.set('loading');
  }

  /** A ticket is on screen and still open — whether this admin may act on it is checked apart. */
  private get isWritable(): boolean {
    return this.loadState() === 'ready' && !!this.ticket() && !!this.ticketId && !this.readOnly();
  }

  ngOnDestroy(): void {
    this.pageTitleOverride.clear();
    this.service.detailReadOnly.set(false);
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  getInitials(name: string | null | undefined): string {
    return nameInitials(name, { fallback: '', singleWord: 1 });
  }

  /** BUG-4108: the account (business) the ticket was opened from — SupportTicket.AccountId.
   * Null on old tickets saved without one; never replaced by the user's name, which is
   * shown as its own party (it used to appear twice, once as host and once as merchant). */
  get accountName(): string | null {
    return ticketAccount(this.ticket()).accountName;
  }

  /** Router commands to the account's review page — only when the ticket carries an
   * account id and the admin can open account-management. */
  get accountLink(): string[] | null {
    const { accountId } = ticketAccount(this.ticket());
    if (!accountId || !this.canOpenAccounts()) return null;
    const lang = this.translate.currentLang === 'en' ? 'en' : 'ar';
    return ['/', lang, 'd3', 'account-management', 'review', accountId];
  }

  /** The user who opened the ticket (host or worker). */
  get openerName(): string {
    const t = this.ticket();
    return t?.createdByName?.trim() || t?.initialMessage?.senderName?.trim() || '-';
  }

  formatDate(dateStr: string): string {
    return new Date(dateStr).toLocaleDateString(
      this.currentDir === 'rtl' ? AR_DATE_LOCALE : 'en-US',
      { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' }
    );
  }

  /** BUG-2409: small files used to show "0 KB" (bytes/1024 rounded to 0). Bytes are shown
   * as bytes under 1 KB; an unknown size returns '' so the template hides it. */
  formatBytes(bytes: number | null | undefined): string {
    if (bytes == null || !Number.isFinite(bytes) || bytes < 0) return '';
    const unit = (key: 'bytes' | 'kb' | 'mb') => this.translate.instant(`d3.complaints.hostDetail.${key}`);
    if (bytes < 1024) return `${Math.round(bytes)} ${unit('bytes')}`;
    if (bytes < 1024 * 1024) {
      const kb = bytes / 1024;
      return `${kb < 10 ? Number(kb.toFixed(1)) : Math.round(kb)} ${unit('kb')}`;
    }
    return `${Number((bytes / (1024 * 1024)).toFixed(1))} ${unit('mb')}`;
  }

  isImageAttachment(contentType: string | null | undefined): boolean {
    return !!contentType && contentType.startsWith('image/');
  }

  getFileIcon(contentType: string | null | undefined): string {
    if (!contentType) return 'file';
    if (contentType.startsWith('image/')) return 'photo';
    if (contentType === 'application/pdf') return 'file-type-pdf';
    if (contentType.includes('word') || contentType === 'application/msword') return 'file-type-doc';
    if (contentType.includes('sheet') || contentType === 'application/vnd.ms-excel') return 'file-type-xls';
    if (contentType.startsWith('video/')) return 'video';
    return 'file';
  }

  /** Swaps a broken image thumbnail for the generic file icon instead of leaving a broken-image box. */
  onThumbnailError(event: Event): void {
    (event.target as HTMLImageElement).style.display = 'none';
  }

  /**
   * BUG-2409: `fileUrl` is an R2 link signed for 15 minutes when the ticket was fetched,
   * so after the page sat open it opened a raw "Request has expired" XML page. A link
   * older than TICKET_ATTACHMENT_URL_FRESH_MS is replaced by fetching the ticket again
   * (the API signs new links on every GET) before the file is downloaded.
   */
  openAttachment(att: TicketAttachment | null | undefined, mode: 'download' | 'preview' = 'download'): void {
    const urlOf = (a: TicketAttachment | null | undefined) => (mode === 'preview' ? a?.previewUrl : a?.fileUrl) || null;
    const current = urlOf(att);
    if (!current && !att?.externalId) {
      this.showFileUnavailable();
      return;
    }
    if (current && Date.now() - this.loadedAt < TICKET_ATTACHMENT_URL_FRESH_MS) {
      if (mode === 'preview') window.open(current, '_blank', 'noopener,noreferrer');
      else this.downloadFile(current);
      return;
    }
    if (!att?.externalId || this.refreshingAttachmentId()) return;

    // A preview needs a tab: open it now, inside the click, so the popup blocker allows it,
    // and point it at the fresh link once it arrives. (A `noopener` window can't be
    // navigated later, so the opener is cut by hand.) The preview link is inline, so the
    // tab shows the file instead of flashing closed like a download would.
    const tab = mode === 'preview' ? window.open('', '_blank') : null;
    if (tab) tab.opener = null;
    const id = this.ticketId;
    const attachmentId = att.externalId;
    this.refreshingAttachmentId.set(attachmentId);
    this.service.getTicketById(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: detail => {
        this.refreshingAttachmentId.set(null);
        if (id !== this.ticketId) { tab?.close(); return; }
        this.ticket.set(detail);
        this.loadedAt = Date.now();
        const fresh = urlOf(findTicketAttachment(detail, attachmentId));
        if (!fresh) {
          tab?.close();
          this.showFileUnavailable();
        } else if (mode === 'download') {
          this.downloadFile(fresh);
        } else if (tab && !tab.closed) {
          tab.location.href = fresh;
        } else {
          window.open(fresh, '_blank', 'noopener,noreferrer');
        }
      },
      error: () => {
        this.refreshingAttachmentId.set(null);
        tab?.close();
        if (id === this.ticketId) this.showFileUnavailable();
      },
    });
  }

  /** Only images and PDFs are previewed in the browser, and only when the API sent an inline link. */
  canPreview(att: TicketAttachment | null | undefined): boolean {
    if (!att?.previewUrl) return false;
    const type = (att.contentType || '').toLowerCase();
    return type.startsWith('image/') || type === 'application/pdf';
  }

  /**
   * The signed link now carries `Content-Disposition: attachment; filename="<name>"`, so a new
   * tab only flashed open and closed again while the file downloaded. Loading it in a hidden
   * iframe downloads it under its real name without leaving or opening a page, and — unlike
   * window.open — isn't stopped by the popup blocker after waiting for a fresh link.
   */
  private downloadFile(url: string): void {
    const frame = document.createElement('iframe');
    frame.hidden = true;
    frame.setAttribute('aria-hidden', 'true');
    frame.src = url;
    document.body.appendChild(frame);
    // Long enough for the download to start; the frame itself is never shown.
    setTimeout(() => frame.remove(), 60_000);
  }

  private showFileUnavailable(): void {
    this.toastr.error(this.translate.instant('d3.complaints.hostDetail.fileUnavailable'));
  }

  /** Top-level `attachments` can legitimately repeat a file already shown under the
   * initial message or a reply (older data / previous mapping) — filter those out by
   * externalId so nothing is shown twice on the page. */
  legacyAttachments(ticket: TicketDetail): TicketAttachment[] {
    const shownIds = new Set<string>();
    for (const m of [ticket.initialMessage, ...(ticket.messages ?? [])]) {
      for (const a of messageAttachments(m)) {
        if (a.externalId) shownIds.add(a.externalId);
      }
    }
    return (ticket.attachments ?? []).filter(a => a && !shownIds.has(a.externalId));
  }

  /** BUG-4465: every file of a message (up to 5 from the host), not only the first. */
  messageAttachments(m: TicketMessage | null | undefined): TicketAttachment[] {
    return messageAttachments(m);
  }

  /** Full conversation after the initial message — replies from the merchant/guest
   * must be shown too, not only admin replies. */
  get threadMessages(): TicketMessage[] {
    return (this.ticket()?.messages ?? []).filter(m => m != null);
  }

  isAdminMessage(m: TicketMessage): boolean {
    return m.senderTypeName === 'Admin' || m.senderType === 'Admin' || +m.senderType === 2;
  }

  /** Internal notes are visible to support staff only — they are never sent to the merchant. */
  isInternalNote(m: TicketMessage): boolean {
    const v: unknown = m.isInternalNote;
    return v === true || (typeof v === 'string' && v.toLowerCase() === 'true');
  }

  /** Opened from the service (worker) app. Only isFromWorker decides this — worker
   * messages still come back as senderType "Merchant" on purpose. */
  get isFromWorker(): boolean {
    return this.ticket()?.isFromWorker === true;
  }

  /** The server's ready label ("عامل" / "Worker"), with a local fallback. */
  get workerLabel(): string {
    return this.ticket()?.sourceName || this.translate.instant('d3.complaints.hostFilters.source.worker');
  }

  /** TAS-3545: opened by a Lfeen Ride captain. Only isFromDriver decides this — captain
   * messages come back as senderType "Merchant", and the ticket has no account or building. */
  get isFromDriver(): boolean {
    return this.ticket()?.isFromDriver === true;
  }

  /** The server's ready label ("كابتن" / "Driver"), with a local fallback. */
  get driverLabel(): string {
    return this.ticket()?.sourceName || this.translate.instant('d3.complaints.hostFilters.source.driver');
  }

  /** Role shown under a non-admin sender: the worker / captain label instead of "Merchant". */
  senderRoleLabel(m: TicketMessage): string {
    if (this.isFromDriver) return this.driverLabel;
    return this.isFromWorker ? this.workerLabel : m.senderTypeName;
  }

  /** BUG-4985: the reply box texts name the real recipient and channel — a captain is
   * notified by a Lfeen Ride push only (no email), a worker through the services app.
   * Host tickets keep the original keys unchanged. */
  private recipientKey(key: 'replyPlaceholder' | 'notice' | 'supportReplySentNotice'): string {
    const base = 'd3.complaints.hostDetail.';
    if (this.isFromDriver) return `${base}${key}Driver`;
    if (this.isFromWorker) return `${base}${key}Worker`;
    return `${base}${key}`;
  }

  get replyPlaceholderKey(): string {
    return this.recipientKey('replyPlaceholder');
  }

  get replyNoticeKey(): string {
    return this.recipientKey('notice');
  }

  get supportReplySentNoticeKey(): string {
    return this.recipientKey('supportReplySentNotice');
  }

  get hostSubtitle(): string {
    const t = this.ticket();
    if (!t) return '';
    // TAS-3545: a captain has no building — "Lfeen Ride captain" stands alone.
    if (this.isFromDriver) return this.translate.instant('d3.complaints.hostDetail.rideCaptain');
    const role = this.isFromWorker ? this.workerLabel : this.translate.instant('d3.complaints.table.host');
    return t.propertyName ? `${role} · ${t.propertyName}` : role;
  }

  /** BUG-4256: updatedAt / closedAtUtc / status changes count too — an auto-closed ticket
   * used to show the date of its last message instead of the day it was closed. */
  get lastUpdateDate(): string {
    const at = ticketLastUpdate(this.ticket());
    return at ? this.formatDate(at) : '-';
  }

  /** How the finished ticket was finished — null while it is open (BUG-4256). */
  readonly closure = computed(() => ticketClosure(this.ticket()));

  /**
   * BUG-4256: the read-only banner said "answered and closed successfully" however the ticket
   * ended. A Closed ticket now says who closed it and when (the system for no merchant reply
   * within 3 days, the merchant, or an admin). Resolved tickets, Closed tickets without a
   * history entry, and the view-only mode keep the original text.
   */
  get closedBannerText(): string {
    const c = this.closure();
    const fallback = this.translate.instant('d3.complaints.closeDialog.closedBanner');
    if (!c || c.kind !== 'closed' || c.by === 'unknown') return fallback;
    const date = c.at ? this.formatDate(c.at) : '';
    const base = 'd3.complaints.hostDetail.closedBy';
    switch (c.by) {
      case 'system':
        return this.translate.instant(date ? `${base}.system` : `${base}.systemNoDate`, { date });
      case 'merchant':
        return this.translate.instant(date ? `${base}.merchant` : `${base}.merchantNoDate`, { date });
      case 'admin':
        if (c.byName) {
          return this.translate.instant(date ? `${base}.admin` : `${base}.adminNoDate`, { name: c.byName, date });
        }
        return this.translate.instant(date ? `${base}.adminUnnamed` : `${base}.adminUnnamedNoDate`, { date });
    }
  }

  trackById(_: number, item: TicketAttachment | TicketMessage): string {
    return item.externalId;
  }

  get canSendReply(): boolean {
    return !!this.replyText.trim() || !!this.selectedFile();
  }

  onFileSelected(event: Event): void {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0] ?? null;
    input.value = '';
    if (!file) return;

    // BUG-2409: same type/size checks as the server and the host app (BUG-1926), so a
    // refused file is never sent; the previously chosen file (if any) is kept.
    const rejection = ticketAttachmentRejection(file);
    if (rejection) {
      this.toastr.error(this.translate.instant(`d3.complaints.hostDetail.attachmentErrors.${rejection}`, {
        name: file.name,
        maxMb: TICKET_ATTACHMENT_MAX_BYTES / (1024 * 1024),
        maxLength: TICKET_ATTACHMENT_NAME_MAX_LENGTH,
      }));
      return;
    }
    this.selectedFile.set(file);
  }

  clearSelectedFile(): void {
    this.selectedFile.set(null);
  }

  sendReply(): void {
    const body = this.replyText.trim();
    const attachment = this.selectedFile();
    if ((!body && !attachment) || this.sendingReply() || !this.isWritable || !this.canReply()) return;

    // Pin the target once: the whole assign → reply → refresh chain goes to the
    // ticket that was on screen when the admin pressed send.
    const id = this.ticketId;
    this.sendingReply.set(true);
    this.assignToCurrentUserIfUnassigned(id).then(() => {
      if (id !== this.ticketId) return;
      this.service.sendTicketReply(id, body, attachment).subscribe({
        next: result => {
          if (id !== this.ticketId) return;
          this.replyText = '';
          this.selectedFile.set(null);
          const newMsg = result?.reply ?? null;
          if (newMsg) {
            this.ticket.update(t =>
              t ? { ...t, messages: [...t.messages, newMsg] } : t
            );
            this.sendingReply.set(false);
          } else {
            this.service.getTicketById(id).subscribe({
              next: detail => {
                if (id !== this.ticketId) return;
                this.ticket.set(detail);
                this.loadedAt = Date.now();
                this.sendingReply.set(false);
              },
              error: () => {
                if (id === this.ticketId) this.sendingReply.set(false);
              },
            });
          }
        },
        error: err => {
          if (id !== this.ticketId) return;
          this.sendingReply.set(false);
          // BUG-3911: show the server's own reason (e.g. the ticket was closed elsewhere)
          // and re-read the ticket so the page stops offering a reply it will refuse.
          this.toastr.error(this.service.assignErrorMessage(err) ?? this.translate.instant('d3.toast.errorOp'));
          this.refreshAfterRejectedWrite(id, err);
        },
      });
    });
  }

  /**
   * BUG-3911: there is no live update on this page, so the ticket can be closed elsewhere
   * (by the host or another admin) while it is open here. When a write is refused as invalid
   * or missing, re-read the ticket quietly — without resetting the page or the draft — so a
   * now-closed ticket locks the reply box and the close button on its own. `onDone` is told
   * whether the fresh ticket turned out closed.
   */
  private refreshAfterRejectedWrite(id: string, err: unknown, onDone?: (closed: boolean) => void): void {
    const status = err instanceof HttpErrorResponse ? err.status : 0;
    if (status !== 400 && status !== 404 && status !== 409) { onDone?.(false); return; }
    this.service.getTicketById(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: detail => {
        if (id !== this.ticketId) return;
        this.ticket.set(detail);
        this.loadedAt = Date.now();
        onDone?.(this.isClosed());
      },
      error: () => { if (id === this.ticketId) onDone?.(false); },
    });
  }

  /** Assigns the ticket to the current user only when they actually reply — merely
   * viewing the ticket must not claim it and lock out reassignment. BUG-4117: skipped without
   * MerchantTickets.Assign — the API would refuse it, and the reply doesn't need it (the API
   * takes a reply on any open ticket, assigned or not). */
  private assignToCurrentUserIfUnassigned(id: string): Promise<void> {
    const t = this.ticket();
    if (!t || t.assignedAdminUserId || !this.actions().assign) return Promise.resolve();
    const user = this.loginService.getUser();
    if (!user?.userId) return Promise.resolve();

    return new Promise(resolve => {
      this.service.assignTicket(id, user.userId).subscribe({
        next: () => {
          if (id === this.ticketId) {
            this.ticket.update(curr =>
              curr ? { ...curr, assignedAdminUserId: user.userId, assignedAdminName: user.fullName } : curr
            );
          }
          resolve();
        },
        error: () => resolve(),
      });
    });
  }

  openCloseDialog(): void {
    // The header "resolve" button doesn't know the page state — never offer to
    // close a ticket that failed to load, doesn't exist, or is still loading.
    if (!this.isWritable || !this.canClose()) return;
    this.closeError.set(null);
    this.showCloseDialog.set(true);
  }

  cancelClose(): void {
    this.showCloseDialog.set(false);
    this.closeNote  = '';
    this.closeError.set(null);
  }

  /** BUG-4093: Esc dismisses the close dialog — but not while the close request is in flight. */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (!this.showCloseDialog() || this.closingTicket()) return;
    this.cancelClose();
  }

  confirmClose(): void {
    if (this.closingTicket() || !this.isWritable || !this.canClose()) return;
    const id = this.ticketId;
    this.closingTicket.set(true);
    this.closeError.set(null);
    // BUG-4117: the status goes by name — the API now hands it to the core as-is, and the core
    // reads names ('Closed' is 5 in mapTicketStatus, the same outcome as before).
    this.service.updateTicketStatus(id, 'Closed', this.closeNote.trim() || undefined).subscribe({
      next: () => {
        if (id !== this.ticketId) return;
        this.closingTicket.set(false);
        this.showCloseDialog.set(false);
        this.router.navigate(['../'], {
          relativeTo: this.route,
          queryParams: { tab: 'resolved' },
        });
      },
      error: err => {
        if (id !== this.ticketId) return;
        this.closingTicket.set(false);
        // BUG-3911: the server's reason first; the generic text only when it sent none.
        const message = this.service.assignErrorMessage(err) ?? this.translate.instant('d3.complaints.closeDialog.error');
        this.closeError.set(message);
        this.refreshAfterRejectedWrite(id, err, closed => {
          // Already closed elsewhere: the dialog has nothing left to do — drop it and keep
          // the reason visible as a toast while the page now shows the closed ticket.
          if (!closed || !this.showCloseDialog()) return;
          this.showCloseDialog.set(false);
          this.closeNote = '';
          this.closeError.set(null);
          this.toastr.error(message);
        });
      },
    });
  }
}

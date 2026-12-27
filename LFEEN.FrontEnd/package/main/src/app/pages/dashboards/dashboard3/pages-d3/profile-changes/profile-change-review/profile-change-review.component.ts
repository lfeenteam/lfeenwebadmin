import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { A11yModule } from '@angular/cdk/a11y';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MatDialog } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { ReviewConfirmDialogComponent } from '../../build-review/review-confirm-dialog/review-confirm-dialog.component';
import { AccountProfileChangesService } from '../../../services/account-profile-changes.service';
import { CrossTabSyncService } from 'src/app/services/cross-tab-sync.service';
import { LoginService } from '../../../services/login/login.service';
import {
  AccountProfile,
  BankValues,
  BrandingValues,
  CertificateVersion,
  CommercialRegisterValues,
  PROFILE_REJECTION_REASON_MAX,
  ProfileDecision,
  ProfileSection,
  ProfileSectionView,
  toProfileSectionRoute
} from '../../../interfaces/account-profile-change.model';

type AnySectionView =
  | ProfileSectionView<BrandingValues>
  | ProfileSectionView<CommercialRegisterValues>
  | ProfileSectionView<BankValues>;

/** Compared ignoring spaces and case — the IBAN is typed with or without grouping. */
const normalizeIban = (iban: string | null | undefined): string => (iban ?? '').replace(/\s+/g, '').toUpperCase();
/** Names compared ignoring case, extra spaces and Arabic letter variants (أ/إ/آ → ا, ة → ه, ى → ي). */
const normalizeName = (name: string | null | undefined): string =>
  (name ?? '')
    .trim()
    .toLowerCase()
    .replace(/[ً-ْـ]/g, '')
    .replace(/[أإآ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/\s+/g, ' ');

// BUG-3633: only Branding (name + logo) is shown to guests. Bank and Commercial
// Register get their own wording so the admin isn't told an IBAN is public.
const CURRENT_COLUMN_KEY: Record<ProfileSection, string> = {
  Branding:           'd3.profileChanges.compare.current',
  CommercialRegister: 'd3.profileChanges.compare.currentPlain',
  Bank:               'd3.profileChanges.compare.currentPlain'
};
const PENDING_NOTE_KEY: Record<ProfileSection, string> = {
  Branding:           'd3.profileChanges.layout.guestsNote',
  CommercialRegister: 'd3.profileChanges.layout.pendingNoteCommercialRegister',
  Bank:               'd3.profileChanges.layout.pendingNoteBank'
};
const APPROVE_MESSAGE_KEY: Record<ProfileSection, string> = {
  Branding:           'd3.profileChanges.confirm.approveMessage',
  CommercialRegister: 'd3.profileChanges.confirm.approveMessageCommercialRegister',
  Bank:               'd3.profileChanges.confirm.approveMessageBank'
};

// One account's pending settings changes: each section shows current vs requested
// and is approved / rejected on its own with the section's changeId (guide sections 5–7).
import { AppDatePipe } from 'src/app/pipes/app-date.pipe';
import { ReviewEmptyStateComponent } from 'src/app/components/dashboard3/review-empty-state/review-empty-state.component';

@Component({
  selector: 'app-profile-change-review',
  standalone: true,
  imports: [CommonModule, FormsModule, A11yModule, TranslateModule, TablerIconsModule, AppDatePipe, ReviewEmptyStateComponent],
  templateUrl: './profile-change-review.component.html',
  styleUrl: './profile-change-review.component.scss'
})
export class ProfileChangeReviewComponent implements OnInit {
  private service = inject(AccountProfileChangesService);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private dialog = inject(MatDialog);
  private destroyRef = inject(DestroyRef);
  private crossTab = inject(CrossTabSyncService);

  readonly reasonMax = PROFILE_REJECTION_REASON_MAX;
  readonly canReview = computed(() => this.login.permissions().some(p => p.toLowerCase() === 'accounts.review'));

  accountId = '';
  profile: AccountProfile | null = null;
  isLoading = false;
  isError = false;
  /** BUG-2744: the account doesn't exist (404) — shown without a retry, since it won't change. */
  notFound = false;

  rejecting: ProfileSection | null = null;
  // Keyed by ProfileSection; string-keyed so the template context (untyped) can index it.
  reasons: Record<string, string> = { Branding: '', CommercialRegister: '', Bank: '' };
  submitting: ProfileSection | null = null;
  downloading: CertificateVersion | null = null;
  /** BUG-1486: the IBAN letter is being fetched. */
  downloadingLetter = false;

  /** BUG-2667: full-size logo preview; `requested` tells which column it came from. */
  readonly logoPreview = signal<{ url: string; requested: boolean } | null>(null);
  /** Original pixel size of the previewed logo, shown once it loads. */
  readonly previewSize = signal<string | null>(null);
  private previewTrigger?: HTMLElement;

  get dir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  ngOnInit(): void {
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        this.accountId = params.get('accountId') ?? '';
        this.load();
      });

    // legalName comes back localized per Accept-Language.
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.load());

    // TAS-3308: this account's changes were reviewed in another tab — reload them. Changes to
    // other accounts are ignored. With a rejection reason typed (or a decision running), ask instead.
    this.crossTab.watch({
      entities: ['profile-changes'],
      id: () => this.accountId,
      reload: () => this.load(),
      hasUnsavedChanges: () => this.hasWorkInProgress(),
      destroyRef: this.destroyRef,
    });
  }

  /** A reload now would lose what the admin is doing: a rejection reason, or a decision on its way. */
  private hasWorkInProgress(): boolean {
    return this.submitting !== null
      || this.rejecting !== null
      || Object.values(this.reasons).some(r => !!r?.trim());
  }

  load(): void {
    if (!this.accountId) return;
    this.isLoading = true;
    this.isError = false;
    this.notFound = false;
    this.service.getProfile(this.accountId).subscribe({
      next: (profile) => {
        this.profile = profile;
        this.isLoading = false;
      },
      error: (err) => {
        this.isLoading = false;
        if (err?.status === 404 || err?.status === 400) {
          // The page itself says the account is missing; no toast on top of it.
          this.profile = null;
          this.notFound = true;
          return;
        }
        this.isError = true;
        this.toastr.error(this.translate.instant('d3.toast.errorOp'));
      }
    });
  }

  goToAccounts(): void {
    const lang = this.translate.currentLang || 'ar';
    this.router.navigate([lang, 'd3', 'account-management'], { queryParams: { tab: 'profile-changes' } });
  }

  businessTypeLabel(type: string | null | undefined): string {
    if (!type) return '—';
    const key = `d3.profileChanges.businessTypes.${type}`;
    const label = this.translate.instant(key);
    return label === key ? type : label;
  }

  isPending(view: AnySectionView | null | undefined): boolean {
    return view?.status === 'PendingReview';
  }

  canDecide(view: AnySectionView | null | undefined): boolean {
    return this.canReview() && this.isPending(view) && !!view?.changeId;
  }

  // Requested values are shown next to the current ones while pending, and after a
  // rejection (so the admin sees what was turned down).
  showRequested(view: AnySectionView | null | undefined): boolean {
    return !!view?.requested && (view.status === 'PendingReview' || view.status === 'Rejected');
  }

  // Empty, blank and null all mean "no value" — clearing a name counts as a change,
  // but leading/trailing spaces alone don't (they're invisible to the admin).
  differs(a: unknown, b: unknown): boolean {
    const norm = (v: unknown) => {
      const s = typeof v === 'string' ? v.trim() : v;
      return s === '' || s === undefined ? null : s;
    };
    return norm(a) !== norm(b);
  }

  // ── Layout helpers ─────────────────────────────────────────────────────

  /** BUG-3633: "Current" column title — only Branding mentions guests. */
  currentColumnKey(section: ProfileSection): string {
    return CURRENT_COLUMN_KEY[section] ?? CURRENT_COLUMN_KEY.Branding;
  }

  /** BUG-3633: line beside Reject / Approve while the section is pending. */
  pendingNoteKey(section: ProfileSection): string {
    return PENDING_NOTE_KEY[section] ?? PENDING_NOTE_KEY.Branding;
  }

  /** Header name: the trade name guests see now, falling back to the legal name. */
  get heroName(): string {
    const cur = this.profile?.branding?.current;
    const byLang = this.translate.currentLang === 'en' ? cur?.tradeNameEn : cur?.tradeNameAr;
    return byLang || cur?.tradeNameAr || cur?.tradeNameEn || this.profile?.locked.legalName || '—';
  }

  get heroInitials(): string {
    return this.heroName.trim().slice(0, 2);
  }

  /** Pill tone for a section status (same palette as the accounts pages). */
  toneOf(view: AnySectionView | null | undefined): string {
    switch (view?.status) {
      case 'PendingReview': return 'warn';
      case 'Approved':      return 'ok';
      case 'Rejected':      return 'bad';
      default:              return 'mute';
    }
  }

  scrollToSection(id: string): void {
    document.getElementById(id)?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  statusClass(view: AnySectionView): string {
    switch (view.status) {
      case 'PendingReview': return 'pending';
      case 'Approved':      return 'approved';
      case 'Rejected':      return 'rejected';
      default:              return 'none';
    }
  }

  // BUG-3640: the swap between the footer and the reject box removes the focused button,
  // so focus is moved to what replaced it instead of falling to <body>.
  startReject(section: ProfileSection): void {
    this.rejecting = section;
    setTimeout(() => document.getElementById(`pcr-reason-${section}`)?.focus());
  }

  cancelReject(): void {
    const section = this.rejecting;
    this.rejecting = null;
    if (section) setTimeout(() => document.getElementById(`pcr-reject-${section}`)?.focus());
  }

  approve(section: ProfileSection): void {
    const view = this.viewOf(section);
    if (!this.canDecide(view) || this.submitting) return;
    this.confirm('approve', () => this.submit(section, view!.changeId!, 'Approved'), APPROVE_MESSAGE_KEY[section]);
  }

  reject(section: ProfileSection): void {
    const view = this.viewOf(section);
    if (!this.canDecide(view) || this.submitting) return;
    const reason = this.reasons[section].trim();
    if (!reason) {
      this.toastr.warning(this.translate.instant('d3.profileChanges.errors.reasonRequired'));
      return;
    }
    if (reason.length > this.reasonMax) {
      this.toastr.warning(this.translate.instant('d3.profileChanges.errors.reasonTooLong', { max: this.reasonMax }));
      return;
    }
    this.confirm('reject', () => this.submit(section, view!.changeId!, 'Rejected', reason));
  }

  openCertificate(version: CertificateVersion): void {
    if (this.downloading) return;
    // Opened synchronously so the popup blocker treats it as a user action; the
    // blob is loaded into it once it arrives.
    const win = window.open('', '_blank');
    this.downloading = version;
    this.service.downloadCertificate(this.accountId, version).subscribe({
      next: (blob) => {
        this.downloading = null;
        const url = URL.createObjectURL(blob);
        if (win) {
          win.location.href = url;
        } else {
          window.open(url, '_blank');
        }
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      },
      error: (err) => {
        this.downloading = null;
        win?.close();
        this.toastr.error(this.translate.instant(
          err?.status === 404 ? 'd3.profileChanges.errors.certificateNotFound' : 'd3.toast.errorOp'
        ));
      }
    });
  }

  // ── Bank account (BUG-1486) ──────────────────────────────────────────────

  /** IBAN in groups of 4 so it can be read against the letter. */
  formatIban(iban: string | null | undefined): string {
    const clean = normalizeIban(iban);
    return clean ? clean.replace(/(.{4})(?=.)/g, '$1 ') : '';
  }

  ibanDiffers(a: string | null | undefined, b: string | null | undefined): boolean {
    return normalizeIban(a) !== normalizeIban(b);
  }

  /**
   * The beneficiary has to be the establishment itself. Compared with the legal name and both
   * trade names; false only when there's a name on each side and none of them match.
   */
  beneficiaryMismatch(beneficiary: string | null | undefined): boolean {
    const target = normalizeName(beneficiary);
    if (!target || !this.profile) return false;
    const names = [
      this.profile.locked.legalName,
      this.profile.branding?.current?.tradeNameAr,
      this.profile.branding?.current?.tradeNameEn
    ].map(normalizeName).filter(Boolean);
    return names.length > 0 && !names.includes(target);
  }

  openBankLetter(): void {
    if (this.downloadingLetter) return;
    // Opened synchronously so the popup blocker treats it as a user action.
    const win = window.open('', '_blank');
    this.downloadingLetter = true;
    this.service.downloadBankLetter(this.accountId).subscribe({
      next: (blob) => {
        this.downloadingLetter = false;
        const url = URL.createObjectURL(blob);
        if (win) {
          win.location.href = url;
        } else {
          window.open(url, '_blank');
        }
        setTimeout(() => URL.revokeObjectURL(url), 60_000);
      },
      error: (err) => {
        this.downloadingLetter = false;
        win?.close();
        this.toastr.error(this.translate.instant(
          err?.status === 404 ? 'd3.profileChanges.errors.letterNotFound' : 'd3.toast.errorOp'
        ));
      }
    });
  }

  openLogoPreview(url: string, requested: boolean, event: Event): void {
    this.previewTrigger = event.currentTarget as HTMLElement;
    this.previewSize.set(null);
    this.logoPreview.set({ url, requested });
  }

  closeLogoPreview(): void {
    if (!this.logoPreview()) return;
    this.logoPreview.set(null);
    this.previewSize.set(null);
    const trigger = this.previewTrigger;
    this.previewTrigger = undefined;
    setTimeout(() => trigger?.focus());
  }

  onPreviewLoad(event: Event): void {
    const img = event.target as HTMLImageElement;
    if (img.naturalWidth && img.naturalHeight) {
      this.previewSize.set(`${img.naturalWidth} × ${img.naturalHeight} px`);
    }
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.closeLogoPreview();
  }

  private viewOf(section: ProfileSection): AnySectionView | null {
    if (!this.profile) return null;
    switch (section) {
      case 'Branding':           return this.profile.branding;
      case 'CommercialRegister': return this.profile.commercialRegister;
      case 'Bank':               return this.profile.bank ?? null;
    }
  }

  private confirm(kind: 'approve' | 'reject', onConfirmed: () => void, messageKey?: string): void {
    const ref = this.dialog.open(ReviewConfirmDialogComponent, {
      width: '440px',
      maxWidth: '92vw',
      panelClass: 'review-confirm-panel',
      data: {
        titleKey:   `d3.profileChanges.confirm.${kind}Title`,
        messageKey: messageKey ?? `d3.profileChanges.confirm.${kind}Message`,
        confirmKey: kind === 'reject' ? 'd3.buildReview.confirm.rejectAction' : 'd3.buildReview.confirm.approveAction',
        tone:       kind
      }
    });
    ref.afterClosed().subscribe(confirmed => {
      if (confirmed) onConfirmed();
    });
  }

  private submit(section: ProfileSection, changeId: string, decision: ProfileDecision, rejectionReason?: string): void {
    this.submitting = section;
    this.service.review(this.accountId, toProfileSectionRoute(section), {
      changeId,
      decision,
      ...(decision === 'Rejected' ? { rejectionReason } : {})
    }).subscribe({
      next: () => {
        this.submitting = null;
        this.rejecting = null;
        this.reasons[section] = '';
        this.toastr.success(this.translate.instant(
          decision === 'Approved' ? 'd3.profileChanges.toast.approveSuccess' : 'd3.profileChanges.toast.rejectSuccess'
        ));
        this.load();
      },
      error: (err) => {
        this.submitting = null;
        this.handleError(err);
      }
    });
  }

  // The API only sends English messages, so known cases are mapped to our own keys.
  private handleError(err: any): void {
    const status: number | undefined = err?.status;
    const message: string = (err?.error?.message ?? '').toString();
    let key = 'd3.toast.errorOp';
    let reload = false;

    if (status === 409) {
      key = 'd3.profileChanges.errors.stale';
      reload = true;
    } else if (status === 404) {
      key = 'd3.profileChanges.errors.accountNotFound';
    } else if (status === 403) {
      key = 'd3.profileChanges.errors.forbidden';
    } else if (status === 400 && /no draft/i.test(message)) {
      key = 'd3.profileChanges.errors.noDraft';
      reload = true;
    } else if (status === 400 && /reason is required/i.test(message)) {
      key = 'd3.profileChanges.errors.reasonRequired';
    } else if (status === 400 && /at most/i.test(message)) {
      key = 'd3.profileChanges.errors.reasonTooLong';
    }

    this.toastr.error(this.translate.instant(key, { max: this.reasonMax }));
    if (reload) {
      this.rejecting = null;
      this.load();
    }
  }
}

import { Component, OnInit, OnDestroy, inject, DestroyRef, computed, ViewChild } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subscription } from 'rxjs';
import { MatDialog } from '@angular/material/dialog';
import { AccountService } from '../../../../services/account.service';
import { AccountDetail, isSubmittedForReview } from '../../../../interfaces/account.model';
import { ReviewConfirmDialogComponent } from '../../../build-review/review-confirm-dialog/review-confirm-dialog.component';
import { PageTitleOverrideService } from '../../../../services/page-title-override.service';
import { PermissionService } from '../../../../services/permission.service';
import { REVIEW_PERMISSION } from 'src/app/guards/page-access';
import { AdditionalConditionsReviewComponent } from 'src/app/components/dashboard3/additional-conditions-review/additional-conditions-review.component';
import { AdminAdditionalCondition } from '../../../../interfaces/additional-condition.model';

import { LoginService } from '../../../../services/login/login.service';
import { AppDatePipe } from 'src/app/pipes/app-date.pipe';
import { ReviewEmptyStateComponent } from 'src/app/components/dashboard3/review-empty-state/review-empty-state.component';
import { SanctionPanelComponent } from 'src/app/components/dashboard3/sanctions/sanction-panel/sanction-panel.component';
import { SanctionBadgesComponent } from 'src/app/components/dashboard3/sanctions/sanction-badges/sanction-badges.component';
import { SanctionDialogsService } from 'src/app/components/dashboard3/sanctions/sanction-dialogs.service';
import { sanctionAbilities } from 'src/app/components/dashboard3/sanctions/sanction-ui.util';
import { SanctionState, SanctionTarget } from '../../../../interfaces/sanction.model';
import { CopyService } from '../../../../services/copy.service';
import { RequestBankUpdateDialogComponent, RequestBankUpdateDialogData } from '../request-bank-update-dialog/request-bank-update-dialog.component';
import { AccountProfileChangesService } from '../../../../services/account-profile-changes.service';
import {
  AccountProfile,
  BankValues,
  BrandingValues,
  CommercialRegisterValues,
  ProfileSectionView
} from '../../../../interfaces/account-profile-change.model';
import { PAGE_FLAGS } from 'src/app/config/page-flags';
import { RovingFocusDirective } from '../../../../directives/roving-focus.directive';
import { isStaleError } from 'src/app/guards/stale-state.util';

/** Shown when the account was already accepted/rejected (ACCOUNT_NOT_PENDING_REVIEW) */
const NOT_PENDING_KEY = 'd3.reviewAccount.decision.errors.notPending';

@Component({
  selector: 'app-review-account',
  standalone: true,
  imports: [RovingFocusDirective, CommonModule, FormsModule, RouterLink, MaterialModule, TablerIconsModule, TranslateModule, AdditionalConditionsReviewComponent, AppDatePipe, ReviewEmptyStateComponent, SanctionPanelComponent, SanctionBadgesComponent],
  templateUrl: './review-account.component.html',
  styleUrl: './review-account.component.scss'
})
export class ReviewAccountComponent implements OnInit, OnDestroy {
  private readonly copier = inject(CopyService);
  private route      = inject(ActivatedRoute);
  private router     = inject(Router);
  private service    = inject(AccountService);
  private translate  = inject(TranslateService);
  private toastr     = inject(ToastrService);
  private dialog     = inject(MatDialog);
  private destroyRef = inject(DestroyRef);
  private pageTitleOverride = inject(PageTitleOverrideService);
  private perms = inject(PermissionService);
  private login = inject(LoginService);
  private profileChanges = inject(AccountProfileChangesService);

  /**
   * BUG-2739: a view-only admin sees the account but not the accept/reject decision.
   * BUG-4116: accept and reject need Accounts.Review; other write permissions
   * (ReleasePayouts, Sanction…) don't.
   */
  readonly canManage = computed(() => this.perms.has(REVIEW_PERMISSION.account));

  private accountId: string | null = null;
  private loadSub?: Subscription;

  account: AccountDetail | null = null;
  isLoading    = true;
  /** BUG-2744: a missing account (404 / malformed id) gets its own state, without a retry. */
  loadState: 'loaded' | 'notFound' | 'error' = 'loaded';
  isSubmitting = false;
  rejectionReason = '';
  isUnifiedNumberInvalid = false;
  additionalConditions: AdminAdditionalCondition[] = [];

  basicNameAr = '';
  basicNameEn = '';
  showBasicNameSecondary = false;

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }

  get primaryBasicName(): string {
    return this.currentLang === 'ar' ? this.basicNameAr : this.basicNameEn;
  }
  set primaryBasicName(value: string) {
    if (this.currentLang === 'ar') this.basicNameAr = value;
    else this.basicNameEn = value;
  }

  // ── BUG-1486: ask the owner to update the payout bank account ──────────

  /** Approved merchants only, and Accounts.Review (the same permission as approving a bank change). */
  get canRequestBankUpdate(): boolean {
    return !!this.accountId
      && this.account?.onboardingStatus === 'Approved'
      && this.login.permissions().some(p => p.toLowerCase() === 'accounts.review');
  }

  openRequestBankUpdate(): void {
    // BUG-4199: the owner already sent a new IBAN — review it instead of asking again.
    if (!this.accountId || !this.canRequestBankUpdate || this.pendingBank) return;
    // BUG-3632: an individual/demo account may have no legal or beneficiary name — fall back to the
    // name the header shows, then the reference code; the dialog has its own wording when all are empty.
    const tradeName = this.tradeName !== '—' ? this.tradeName.trim() : '';
    this.dialog.open(RequestBankUpdateDialogComponent, {
      width: '480px',
      maxWidth: '92vw',
      panelClass: 'review-confirm-panel',
      data: {
        accountId: this.accountId,
        accountName: this.primaryBasicName?.trim()
          || this.account?.bank?.beneficiaryName?.trim()
          || tradeName
          || this.account?.referenceCode?.trim()
          || ''
      } as RequestBankUpdateDialogData
    }).afterClosed().subscribe(() => {
      // The owner may have submitted meanwhile (the API then refuses the request) — show it.
      if (this.account?.accountId) this.loadPendingProfile(this.account.accountId, true);
    });
  }

  // ── BUG-4199: settings changes the owner submitted and the admin hasn't decided yet ──

  /** GET accounts/{id}/profile-changes — null until loaded, when it fails, or for a non-approved account. */
  pendingProfile: AccountProfile | null = null;
  private pendingProfileFor: string | null = null;
  private pendingProfileSub?: Subscription;

  private pendingOf<T>(view: ProfileSectionView<T> | null | undefined): ProfileSectionView<T> | null {
    return view?.status === 'PendingReview' && view.requested ? view : null;
  }

  get pendingBank(): ProfileSectionView<BankValues> | null {
    return this.pendingOf(this.pendingProfile?.bank);
  }

  get pendingBranding(): ProfileSectionView<BrandingValues> | null {
    return this.pendingOf(this.pendingProfile?.branding);
  }

  get pendingCommercialRegister(): ProfileSectionView<CommercialRegisterValues> | null {
    return this.pendingOf(this.pendingProfile?.commercialRegister);
  }

  /** The review screen of this account's pending changes (opened with ?tab=profile-changes, like the queue). */
  get profileChangesLink(): string[] {
    return ['/', this.currentLang, 'd3', 'account-management', 'profile-changes', this.account?.accountId ?? ''];
  }

  /**
   * Changes are submitted after approval only, so other accounts aren't asked. Loaded once per
   * account (not on a language switch); `force` re-reads it. A failure (403, 404, older API) only
   * leaves the cards as they were — it never breaks the page.
   */
  private loadPendingProfile(accountId: string, force = false): void {
    if (!PAGE_FLAGS['profile-changes']) return;
    if (!force && this.pendingProfileFor === accountId) return;
    this.pendingProfileFor = accountId;
    this.pendingProfileSub?.unsubscribe();
    this.pendingProfileSub = this.profileChanges.getProfile(accountId).subscribe({
      next: profile => {
        if (this.accountId !== accountId) return;
        this.pendingProfile = profile ?? null;
      },
      error: () => {
        if (this.accountId === accountId) this.pendingProfile = null;
      }
    });
  }

  // ── TAS-2552: platform actions on an approved merchant ─────────────────

  @ViewChild(SanctionPanelComponent) private sanctionPanel?: SanctionPanelComponent;
  private sanctionDialogs = inject(SanctionDialogsService);

  /** "details" (the review content) or "sanctions" — kept in ?tab= so links and Back land on it. */
  activeTab: 'details' | 'sanctions' = 'details';
  /** Built once per loaded account, so the panel isn't reset on every change detection. */
  sanctionTarget: SanctionTarget | null = null;
  private sanctionRefreshSub?: Subscription;

  get sanctionAbilities() {
    return sanctionAbilities('Merchant', this.login.permissions());
  }

  /** Only an approved account can be acted on — a pending or rejected one has the review decision instead. */
  get showSanctions(): boolean {
    return this.account?.onboardingStatus === 'Approved' && this.sanctionAbilities.view;
  }

  get showSanctionsTab(): boolean {
    return this.showSanctions && this.activeTab === 'sanctions';
  }

  setTab(tab: 'details' | 'sanctions'): void {
    if (tab === this.activeTab) return;
    this.activeTab = tab;
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: tab === 'sanctions' ? 'sanctions' : null },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  openSanctionAction(): void {
    if (!this.sanctionTarget) return;
    if (this.sanctionPanel) {
      this.sanctionPanel.openAction();
      return;
    }
    this.sanctionDialogs.openAction(this.sanctionTarget).subscribe(result => {
      if (result === 'notFound') { this.navigateBack(); return; }
      if (result) this.refreshSanctionFields();
    });
  }

  /** Header badges after an action — without the full-page spinner that would drop the open tab. */
  refreshSanctionFields(): void {
    const id = this.accountId;
    if (!id) return;
    this.sanctionRefreshSub?.unsubscribe();
    this.sanctionRefreshSub = this.service.getAccountById(id).subscribe({
      next: data => {
        if (!this.account || data.accountId !== this.account.accountId) return;
        this.account = {
          ...this.account,
          sanctionKey: data.sanctionKey ?? null,
          sanctionEndsAtUtc: data.sanctionEndsAtUtc ?? null,
          payoutsOnHold: !!data.payoutsOnHold,
        };
      },
      error: () => { /* the panel already shows the new state */ },
    });
  }

  /** The panel's state is fresher than the account response — keep the header in step with it. */
  onSanctionState(state: SanctionState): void {
    if (!this.account) return;
    this.account = {
      ...this.account,
      sanctionKey: state.sanctionKey,
      sanctionEndsAtUtc: state.sanctionEndsAtUtc,
      payoutsOnHold: state.payoutsOnHold,
    };
  }

  ngOnInit(): void {
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(q => this.activeTab = q.get('tab') === 'sanctions' ? 'sanctions' : 'details');

    // Angular reuses this component when only :id changes (notification, Back, URL edit),
    // so react to every param change instead of reading the snapshot once.
    this.route.paramMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        this.accountId = params.get('id');
        this.resetState();
        this.loadAccount();
      });

    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadAccount());
  }

  reloadAccount(): void {
    this.loadAccount();
  }

  // Clear the previous account so its decision buttons and form input never show under another id
  private resetState(): void {
    this.account = null;
    this.sanctionTarget = null;
    this.additionalConditions = [];
    this.rejectionReason = '';
    this.isUnifiedNumberInvalid = false;
    this.isSubmitting = false;
    this.basicNameAr = '';
    this.basicNameEn = '';
    this.showBasicNameSecondary = false;
    this.pendingProfileSub?.unsubscribe();
    this.pendingProfile = null;
    this.pendingProfileFor = null;
  }

  private loadAccount(): void {
    const id = this.accountId;
    if (!id) return;
    this.loadSub?.unsubscribe();
    this.isLoading = true;
    this.loadState = 'loaded';
    this.loadSub = this.service.getAccountById(id).subscribe({
      next: data => {
        this.account = data;
        this.additionalConditions = data.additionalConditions ?? [];
        // Prefill each language from its own field only: basicName follows the request language,
        // so using it here put the English name in the Arabic box (BUG-0888).
        // Keep what the reviewer already typed when the page reloads on a language switch.
        const business = data.business;
        this.basicNameAr ||= business?.basicNameAr || business?.tradeNameAr || '';
        this.basicNameEn ||= business?.basicNameEn || business?.tradeNameEn || '';
        this.isLoading = false;
        this.pageTitleOverride.set(this.tradeName !== '—' ? this.tradeName : null);
        if (data.onboardingStatus === 'Approved') this.loadPendingProfile(data.accountId);
        const isDemo = data.isDemo === true;
        if (this.sanctionTarget?.id !== data.accountId || this.sanctionTarget.name !== this.tradeName
          || (this.sanctionTarget.isDemo === true) !== isDemo) {
          this.sanctionTarget = {
            type: 'Merchant', id: data.accountId, name: this.tradeName, isDemo,
            contacts: [data.contact?.phoneNumber, data.contact?.email],
            isDisabled: data.isDisabled === true,
          };
        }
      },
      error: (err) => {
        this.isLoading = false;
        // The API answers 404 for an unknown or malformed id; that won't change on retry,
        // so the page shows its own "not found" state instead of a generic toast.
        if (err?.status === 404 || err?.status === 400) {
          this.account = null;
          this.loadState = 'notFound';
          return;
        }
        this.loadState = 'error';
        // A failed reload (e.g. on a language switch) keeps the account on screen, so say why.
        if (this.account) this.toastr.error(this.translate.instant('d3.toast.errorOp'));
      }
    });
  }

  goToAccounts(): void {
    this.navigateBack();
  }

  ngOnDestroy(): void {
    this.loadSub?.unsubscribe();
    this.sanctionRefreshSub?.unsubscribe();
    this.pendingProfileSub?.unsubscribe();
    clearTimeout(this.refCopiedTimer);
    this.pageTitleOverride.clear();
  }

  accept(): void {
    if (!this.canManage() || !this.account || this.isSubmitting) return;
    // Both languages are required: never copy one into the other, or the approved name is saved in the wrong language
    const basicNameAr = this.basicNameAr.trim();
    const basicNameEn = this.basicNameEn.trim();
    if (!basicNameAr || !basicNameEn) {
      // Open the other-language box so the reviewer can see which one is missing
      this.showBasicNameSecondary = true;
      this.toastr.warning(this.translate.instant('d3.reviewAccount.decision.basicNameRequired'));
      return;
    }
    const accountId = this.account.accountId;
    const dialogRef = this.dialog.open(ReviewConfirmDialogComponent, {
      width: '440px',
      maxWidth: '92vw',
      panelClass: 'review-confirm-panel',
      data: {
        titleKey:          'd3.reviewAccount.decision.confirm.approveTitle',
        messageKey:        'd3.reviewAccount.decision.confirm.approveMessage',
        confirmKey:        'd3.reviewAccount.decision.confirm.approveAction',
        tone:              'approve',
        successTitleKey:   'common.done',
        successMessageKey: 'd3.reviewAccount.decision.acceptSuccess',
        onConfirm: () => this.service.acceptAccount(accountId, { basicNameAr, basicNameEn }),
        errorKeyFor: (err: any) => {
          const key = this.decisionErrorKey(err);
          if (key === NOT_PENDING_KEY) {
            // BUG-3639: another admin already decided — retrying can never succeed, so close the
            // dialog (false = no tab switch / navigation) and show the account's current state
            this.toastr.warning(this.translate.instant(key));
            dialogRef.close(false);
          }
          // The screen showed a stale state — reload so the decision actions disappear
          if (key) this.reloadAccount();
          return key;
        }
      }
    });
    dialogRef.afterClosed().subscribe(confirmed => {
      if (!confirmed) return;
      this.service.setTab('active');
      this.navigateBack();
    });
  }

  reject(): void {
    if (!this.canManage() || !this.account || this.isSubmitting) return;
    if (!this.rejectionReason.trim()) {
      this.toastr.warning(this.translate.instant('d3.reviewAccount.decision.rejectionRequired'));
      return;
    }
    const dialogRef = this.dialog.open(ReviewConfirmDialogComponent, {
      width: '440px',
      maxWidth: '92vw',
      panelClass: 'review-confirm-panel',
      data: {
        titleKey:   'd3.reviewAccount.decision.confirm.rejectTitle',
        messageKey: 'd3.reviewAccount.decision.confirm.rejectMessage',
        confirmKey: 'd3.reviewAccount.decision.confirm.rejectAction',
        tone:       'reject'
      }
    });
    dialogRef.afterClosed().subscribe(confirmed => {
      if (!confirmed) return;
      this.isSubmitting = true;
      this.service.rejectAccount(this.account!.accountId, {
        rejectionReason: this.rejectionReason.trim(),
        isUnifiedNumberInvalid: this.isUnifiedNumberInvalid
      }).subscribe({
        next: () => {
          this.toastr.success(this.translate.instant('d3.reviewAccount.decision.rejectSuccess'));
          this.service.setTab('rejected');
          this.navigateBack();
        },
        error: (err) => {
          const key = this.decisionErrorKey(err);
          const msg = this.translate.instant(key ?? 'd3.toast.errorOp');
          // Already decided by another admin isn't a failure of this action — warn, don't alarm
          if (key === NOT_PENDING_KEY) this.toastr.warning(msg); else this.toastr.error(msg);
          this.isSubmitting = false;
          if (key) this.reloadAccount();
        }
      });
    });
  }

  private navigateBack(): void {
    const lang = this.translate.currentLang || 'ar';
    this.router.navigate([lang, 'd3', 'account-management']);
  }

  // Draft accounts haven't been submitted for review yet, so there's nothing to
  // accept/reject. A draft also has onboardingStatus=PendingReview, so the decision
  // actions need submittedForReviewAtUtc too (BUG-2530).
  get isPending(): boolean {
    return isSubmittedForReview(this.account);
  }

  /** Created but never submitted: show a notice instead of the decision actions. */
  get isDraft(): boolean {
    return this.account?.onboardingStatus === 'PendingReview' && !this.account.submittedForReviewAtUtc;
  }

  /** Backend errorCode → translation key; null = fall back to the generic error. */
  private decisionErrorKey(err: any): string | null {
    const code: string | undefined = err?.error?.errorCode ?? err?.error?.code;
    switch (code) {
      case 'ACCOUNT_NOT_SUBMITTED':      return 'd3.reviewAccount.decision.errors.notSubmitted';
      // BUG-3639: accepted/rejected meanwhile (another admin or a stale tab)
      case 'ACCOUNT_NOT_PENDING_REVIEW': return NOT_PENDING_KEY;
      // TAS-3308: the same case caught by the server's guarded update (accept and reject at the
      // same moment) — handled the same way: close, reload, no retry. The shared message is shown.
      default:                           return isStaleError(err) ? NOT_PENDING_KEY : null;
    }
  }

  get tradeName(): string {
    const business = this.account?.business;
    return (this.translate.currentLang === 'ar' ? business?.tradeNameAr : business?.tradeNameEn)
      || business?.tradeName
      || business?.tradeNameAr
      || business?.tradeNameEn
      || '—';
  }

  get companyInitials(): string {
    return this.tradeName.trim().slice(0, 2);
  }

  get hasLogo(): boolean {
    return !!this.account?.business?.logoUrl;
  }

  openDocument(url: string): void {
    window.open(url, '_blank');
  }

  getDocumentFileName(url: string): string {
    const name = url.split('/').pop()?.split('?')[0] || 'document.pdf';
    return name;
  }

  get dir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'ar' ? 'rtl' : 'ltr';
  }

  get businessCategoryLabel(): string {
    const cat = this.account?.business?.businessCategory;
    if (!cat) return '—';
    const match = cat.match(/PropertyType\.(.+)\.Name/);
    if (match) {
      const key = `d3.businessCategories.${match[1]}`;
      const translated = this.translate.instant(key);
      return translated !== key ? translated : cat;
    }
    return cat;
  }

  sectionStatusLabel(status: string | null | undefined): string {
    if (!status) return '—';
    const key = `d3.reviewAccount.sectionStatus.${status}`;
    const translated = this.translate.instant(key);
    return translated !== key ? translated : status;
  }

  // ── Layout helpers ─────────────────────────────────────────────────────

  /** Overall status pill in the header — same labels and colours as the accounts list. */
  get statusPill(): { key: string; tone: 'ok' | 'warn' | 'bad' | 'mute' } {
    if (this.isDraft) return { key: 'd3.accountManagement.card.statusIncomplete', tone: 'mute' };
    switch (this.account?.onboardingStatus) {
      case 'Approved':      return { key: 'd3.accountManagement.card.statusActive',   tone: 'ok' };
      case 'Rejected':      return { key: 'd3.accountManagement.card.statusRejected', tone: 'bad' };
      case 'PendingReview': return { key: 'd3.accountManagement.card.statusPending',  tone: 'warn' };
      default:              return { key: '', tone: 'mute' };
    }
  }

  /**
   * BUG-4260: SoleProprietorship is the individual account — core stores the owner's national ID in
   * unifiedNationalNumber/companyNumber and there is no commercial register. Same split as the list.
   */
  get isIndividual(): boolean {
    return !!this.account && this.account.businessType !== 'RegisteredEntity';
  }

  get typeLabelKey(): string {
    return this.isIndividual
      ? 'd3.accountManagement.card.actionIndividual'
      : 'd3.accountManagement.card.actionCompany';
  }

  /** For an individual, companyNumber is the national ID again — shown only if it is a different number. */
  get showCompanyNumber(): boolean {
    const b = this.account?.business;
    return !this.isIndividual || (!!b?.companyNumber && b.companyNumber !== b.unifiedNationalNumber);
  }

  /** Commercial-register fields don't apply to an individual: shown for one only when they actually hold a value. */
  get showLegalEntityName(): boolean {
    return !this.isIndividual || !!this.account?.business?.legalEntityName;
  }

  get showCommercialExpiryDate(): boolean {
    return !this.isIndividual || !!this.account?.business?.commercialExpiryDate;
  }

  get showWathqStatus(): boolean {
    return !this.isIndividual || this.wathqChecked;
  }

  /** The four review sections, in the order the host fills them. */
  get reviewSteps(): { labelKey: string; status: string; tone: 'ok' | 'warn' | 'bad' | 'mute'; icon: string }[] {
    const a = this.account;
    if (!a) return [];
    const toneOf = (st: string) => st === 'Approved' ? 'ok' : st === 'PendingReview' ? 'warn' : st === 'Rejected' ? 'bad' : 'mute';
    const iconOf = { ok: 'check', warn: 'clock', bad: 'x', mute: 'pencil' } as const;
    return [
      { labelKey: 'd3.reviewAccount.layout.sectionBusiness',  status: a.businessInfoStatus },
      { labelKey: 'd3.reviewAccount.layout.sectionBank',      status: a.bankInfoStatus },
      { labelKey: 'd3.reviewAccount.layout.sectionTax',       status: a.taxInfoStatus },
      { labelKey: 'd3.reviewAccount.layout.sectionDocuments', status: a.documentsStatus },
    ].map(step => {
      const tone = toneOf(step.status) as 'ok' | 'warn' | 'bad' | 'mute';
      return { ...step, tone, icon: iconOf[tone] };
    });
  }

  get approvedSteps(): number {
    return this.reviewSteps.filter(s => s.tone === 'ok').length;
  }

  /** BUG-4493: shown only when it has a value (no "not added" state), so the counter must follow the same rule. */
  get showNationalCategory(): boolean {
    return !!this.account?.business?.nationalCategory;
  }

  get showBusinessSubcategory(): boolean {
    return !!this.account?.business?.businessSubcategory;
  }

  /** How many of the shown facility fields have a value (header hint). */
  get facilityFilled(): { done: number; total: number } {
    const b = this.account?.business;
    const values = [b?.unifiedNationalNumber, b?.businessCategory,
      ...(this.showCompanyNumber ? [b?.companyNumber] : []),
      ...(this.showLegalEntityName ? [b?.legalEntityName] : []),
      ...(this.showNationalCategory ? [b?.nationalCategory] : []),
      ...(this.showBusinessSubcategory ? [b?.businessSubcategory] : []),
      ...(this.showCommercialExpiryDate ? [b?.commercialExpiryDate] : [])];
    return { done: values.filter(v => !!v).length, total: values.length };
  }

  /** Wathq said the commercial registry is suspended or struck off. Null means "not checked", not inactive. */
  get wathqInactive(): boolean {
    return this.account?.business?.wathqStatusActive === false;
  }

  get wathqChecked(): boolean {
    const b = this.account?.business;
    return b?.wathqStatusActive != null || !!b?.wathqStatusName || !!b?.wathqCheckedAtUtc;
  }

  get wathqTone(): 'ok' | 'bad' | 'mute' {
    const active = this.account?.business?.wathqStatusActive;
    return active === true ? 'ok' : active === false ? 'bad' : 'mute';
  }

  /** Status label from Wathq, or a generic active/inactive label when Wathq sent no name. */
  get wathqStatusLabel(): string {
    const name = this.account?.business?.wathqStatusName?.trim();
    if (name) return name;
    const active = this.account?.business?.wathqStatusActive;
    if (active == null) return '';
    return this.translate.instant(active ? 'd3.reviewAccount.facilityInfo.wathqActive' : 'd3.reviewAccount.facilityInfo.wathqInactive');
  }

  /** The API sends the check time in UTC; a value without an offset would otherwise be read as local time. */
  get wathqCheckedAt(): string | null {
    const v = this.account?.business?.wathqCheckedAtUtc;
    if (!v) return null;
    return /(Z|[+-]\d{2}:?\d{2})$/i.test(v) ? v : `${v}Z`;
  }

  get taxFilled(): { done: number; total: number } {
    const a = this.account;
    const values = [a?.business?.taxNumber || a?.tax?.vatNumber, a?.contact?.region, a?.contact?.city, a?.contact?.district,
      a?.contact?.streetName, a?.contact?.buildingNumber, a?.contact?.postalCode, a?.tax?.vatNumber,
      a?.business?.taxRate != null ? 'x' : null];
    return { done: values.filter(v => !!v).length, total: values.length };
  }

  refCopied = false;
  private refCopiedTimer?: ReturnType<typeof setTimeout>;

  copyReference(): void {
    const code = this.account?.referenceCode;
    if (!this.copier.copy(code)) return;
    this.refCopied = true;
    clearTimeout(this.refCopiedTimer);
    this.refCopiedTimer = setTimeout(() => this.refCopied = false, 1500);
  }

  get canViewWallet(): boolean {
    return this.login.permissions().some(p => p.toLowerCase() === 'wallet.view');
  }

  goToWallet(): void {
    if (!this.account) return;
    const lang = this.translate.currentLang || 'ar';
    this.router.navigate([lang, 'd3', 'wallet', this.account.accountId]);
  }

  sectionStatusClass(status: string | null | undefined): string {
    switch (status) {
      case 'Approved':      return 'approved';
      case 'PendingReview': return 'pending';
      case 'Rejected':      return 'rejected';
      default:               return 'draft';
    }
  }
}

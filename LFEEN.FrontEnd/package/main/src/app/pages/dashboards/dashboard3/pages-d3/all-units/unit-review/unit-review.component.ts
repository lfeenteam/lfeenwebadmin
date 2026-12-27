import { Component, DestroyRef, computed, inject, OnDestroy, OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MatDialog } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { ToastrService } from 'ngx-toastr';
import { ReviewConfirmDialogComponent } from '../../build-review/review-confirm-dialog/review-confirm-dialog.component';
import { UnitReviewDecision, UnitsService } from '../../../services/units.service';
import { BuildingWithUnits, UnitApiDetailItem, UnitCardItem, totalGuests } from '../../../interfaces/unit-card.model';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { PageTitleOverrideService } from '../../../services/page-title-override.service';
import { PermissionService } from '../../../services/permission.service';
import { REVIEW_PERMISSION } from 'src/app/guards/page-access';
import { PageBreadcrumbTrailService } from '../../../services/page-breadcrumb-trail.service';
import { ListingBanBannerComponent } from 'src/app/components/dashboard3/ban-listing/listing-ban-banner/listing-ban-banner.component';
import { BanListingButtonComponent } from 'src/app/components/dashboard3/ban-listing/ban-listing-button/ban-listing-button.component';
import { formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { UnitLoadStateComponent } from 'src/app/components/dashboard3/unit-load-state/unit-load-state.component';
import { classifyLoadError, LoadFailure } from '../../../utils/api-error.util';
import { isStaleError } from 'src/app/guards/stale-state.util';
import { REVIEW_FINAL_NOTES_MAX, reviewTextTooLongMessage } from '../../../interfaces/review-text-limits.model';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';

interface UnitReviewSection {
  key: string;
  titleKey: string;
  descKey: string;
  icon: string;
  reviewBtnKey?: string;
}

@Component({
  selector: 'app-unit-review',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, MaterialModule, DashboardLoadingComponent, ListingBanBannerComponent, BanListingButtonComponent, UnitLoadStateComponent, AppPluralPipe],
  templateUrl: './unit-review.component.html',
  styleUrls: ['./unit-review.component.scss', './unit-review-layout.scss']
})
export class UnitReviewComponent implements OnInit, OnDestroy {
  private readonly destroyRef = inject(DestroyRef);
  private readonly pageTitleOverride = inject(PageTitleOverrideService);
  private readonly pageBreadcrumbTrail = inject(PageBreadcrumbTrailService);
  private readonly perms = inject(PermissionService);
  building: BuildingWithUnits | undefined;
  unit: UnitCardItem | undefined;
  unitDetail: UnitApiDetailItem | undefined;

  finalNotes = '';
  readonly finalNotesMax = REVIEW_FINAL_NOTES_MAX;
  buildingId = '';
  unitId = '';
  reviewDecisions: Record<string, UnitReviewDecision> = {};
  isLoading = false;
  // The page body (section cards, final notes, approve/reject) renders only once this is
  // 'loaded', so an unknown or deleted unit never shows an empty review with decision buttons.
  loadState: 'loaded' | LoadFailure = 'loaded';
  private forcedViewOnly = false;
  private originTab = '';

  readonly reviewSections: UnitReviewSection[] = [
    { key: 'basicInfo',    titleKey: 'd3.unitReview.sections.basicInfo.title',    descKey: 'd3.unitReview.sections.basicInfo.desc',    icon: 'home',            reviewBtnKey: 'd3.unitReview.sections.basicInfo.btn'    },
    { key: 'photos',       titleKey: 'd3.unitReview.sections.photos.title',       descKey: 'd3.unitReview.sections.photos.desc',       icon: 'photo',           reviewBtnKey: 'd3.unitReview.sections.photos.btn'       },
    { key: 'terms',        titleKey: 'd3.unitReview.sections.terms.title',        descKey: 'd3.unitReview.sections.terms.desc',        icon: 'file-text',       reviewBtnKey: 'd3.unitReview.sections.terms.btn'        },
    { key: 'pricing',      titleKey: 'd3.unitReview.sections.pricing.title',      descKey: 'd3.unitReview.sections.pricing.desc',      icon: 'currency-dollar', reviewBtnKey: 'd3.unitReview.sections.pricing.btn'      },
    { key: 'access',       titleKey: 'd3.unitReview.sections.access.title',       descKey: 'd3.unitReview.sections.access.desc',       icon: 'map-pin',         reviewBtnKey: 'd3.unitReview.sections.access.btn'       },
    { key: 'cancelPolicy', titleKey: 'd3.unitReview.sections.cancelPolicy.title', descKey: 'd3.unitReview.sections.cancelPolicy.desc', icon: 'calendar-event',  reviewBtnKey: 'd3.unitReview.sections.cancelPolicy.btn' },
    { key: 'deposit',      titleKey: 'd3.unitReview.sections.deposit.title',      descKey: 'd3.unitReview.sections.deposit.desc',      icon: 'shield-check',    reviewBtnKey: 'd3.unitReview.sections.deposit.btn'      },
    { key: 'services',     titleKey: 'd3.unitReview.sections.services.title',     descKey: 'd3.unitReview.sections.services.desc',     icon: 'settings',        reviewBtnKey: 'd3.unitReview.sections.services.btn'     },
    { key: 'license',      titleKey: 'd3.unitReview.sections.license.title',      descKey: 'd3.unitReview.sections.license.desc',      icon: 'certificate',     reviewBtnKey: 'd3.unitReview.sections.license.btn'      }
  ];

  // Computed from reviewableSections rather than the backend's completedSections/
  // totalSections, because those count informational-only sections (deposit when
  // hasSecurityDeposit=false) toward the total without ever marking them
  // "completed" — that mismatch is what made the header progress ("8 of 9") disagree
  // with the final-review tally ("7 approved") for units with a non-applicable deposit.
  get completedCount(): number {
    return this.approvedCount + this.rejectedCount;
  }

  get totalCount(): number {
    return this.reviewableSections.length;
  }

  get progressPercent(): number {
    return this.totalCount > 0 ? Math.round((this.completedCount / this.totalCount) * 100) : 0;
  }

  // The header badge must reflect the unit's actual overallStatus, not the tab
  // you navigated from — otherwise a Draft/Approved unit opened for viewing
  // still shows "under admin review". But 'Draft' (status=0) and 'new' (status=1)
  // units both come back from the single-unit API with the literal overallStatus
  // 'Pending' — there's no distinct backend value for Draft yet (same gap noted
  // in units.service.ts/getAllUnitPages) — so overallStatus alone can't tell a
  // never-submitted Draft apart from a unit genuinely awaiting its first review.
  // originTab (the ?tab= query param the unit lists pass along) disambiguates them.
  // ── Layout helpers ─────────────────────────────────────────────────────

  /** Pill tone for the header status modifier. */
  statusTone(mod: string): string {
    return mod === 'approved' ? 'ok' : mod === 'rejected' ? 'bad' : mod === 'pending' ? 'warn' : 'mute';
  }

  /** "type · floor · capacity", skipping the empty ones. */
  get unitFacts(): string {
    return [this.unit?.type, this.unit?.floor, this.unit?.capacity].filter(Boolean).join(' · ');
  }

  /** First reviewable section still waiting for a decision (marked "next"). */
  get nextSectionKey(): string | null {
    const next = this.visibleSections.find(s => !this.isInformationalSection(s) && !this.isSectionDecided(s.key));
    return next ? next.key : null;
  }

  readonly ringLength = 2 * Math.PI * 24;

  get ringOffset(): number {
    const total = this.totalCount || 1;
    return this.ringLength * (1 - this.completedCount / total);
  }

  get ringColor(): string {
    if (this.hasAnyRejectedSection) return 'var(--d3-red-600)';
    return this.allSectionsDecided ? 'var(--d3-green-600)' : 'var(--d3-ink-900)';
  }

  get headerStatusConfig(): { labelKey: string; icon: string; mod: string } {
    const status = this.unitDetail?.overallStatus?.trim();
    if (status === 'Banned') return { labelKey: 'd3.listingBan.card.badge', icon: 'ban', mod: 'rejected' };
    // overallStatus flips to 'Approved' as soon as every section is approved, but the
    // unit isn't actually live until the final approval action is submitted (isDisplayed).
    // Labeling that in-between state "Approved" reads as done when it isn't yet.
    if (status === 'Approved' && !this.unitDetail?.isDisplayed) {
      return { labelKey: 'd3.unitReview.status.readyToPublish', icon: 'circle-check', mod: 'approved' };
    }
    // Approved *and* live — the final approval action has been submitted, so the unit is
    // adopted, not merely "accepted" section-by-section (the section badges keep that wording).
    if (status === 'Approved') return { labelKey: 'd3.unitReview.status.adopted', icon: 'circle-check', mod: 'approved' };
    if (status === 'Rejected') return { labelKey: 'd3.unitReview.status.rejected', icon: 'circle-x',     mod: 'rejected' };
    if (this.originTab === 'draft' || !status) {
      return { labelKey: 'd3.unitReview.status.draftLabel', icon: 'file-text', mod: 'draft' };
    }
    if (this.originTab === 'new') {
      return { labelKey: 'd3.unitReview.status.newLabel', icon: 'file-text', mod: 'pending' };
    }
    return { labelKey: 'd3.unitReview.status.adminReviewLabel', icon: 'clock', mod: 'pending' };
  }

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private unitsService: UnitsService,
    private translate: TranslateService,
    private dialog: MatDialog,
    private toastr: ToastrService
  ) {}

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  // The page is closed for review only once the unit has a final decision.
  // Anything else (Pending, PendingUpdate, HasPendingChanges, PendingAfterRejection)
  // must stay open for review, regardless of which tab/link got you here.
  // overallStatus flips to 'Approved' as soon as every section is individually
  // approved — before the admin has submitted final approval (isDisplayed still
  // false) — so 'Approved' alone doesn't mean there's nothing left to do here;
  // without the isDisplayed check the final-approve button would vanish exactly
  // when it's needed (same distinction already made in headerStatusConfig/isFinalApproved).
  // A banned unit rejects every review/approve/reject call (LISTING_BANNED), so it's locked too.
  get isViewMode(): boolean {
    const status = this.unitDetail?.overallStatus?.trim();
    return this.forcedViewOnly
      || this.isBanned
      || (status === 'Approved' && !!this.unitDetail?.isDisplayed)
      || status === 'Rejected';
  }

  // BUG-2739: an admin who can't write units views the review without decisions.
  readonly canManage = computed(() => this.perms.has(REVIEW_PERMISSION.unit));

  get isReadOnly(): boolean {
    return this.isViewMode || !this.canManage();
  }

  get isBanned(): boolean {
    return this.unitDetail?.overallStatus?.trim() === 'Banned';
  }

  ngOnInit(): void {
    this.buildingId = this.route.snapshot.paramMap.get('buildingId') ?? '';
    this.unitId     = this.route.snapshot.paramMap.get('unitId') ?? '';
    this.forcedViewOnly = this.route.snapshot.queryParamMap.get('mode') === 'view';
    this.originTab = this.route.snapshot.queryParamMap.get('tab') ?? '';

    this.isLoading = true;
    this.loadUnit();

    this.unitsService.getReviewDecisions().subscribe(decisions => {
      this.reviewDecisions = decisions;
    });
  }

  private loadUnit(): void {
    this.unitsService.getUnitById(this.unitId).subscribe({
      next: data => {
        this.unitDetail = data;
        this.finalNotes = data.finalNotes ?? '';
        this.unit = {
          id:          String(data.unitId),
          unitNumber:  String(data.apartmentNumberInFloor),
          title:       data.name ?? `${data.unitTypeName} ${data.apartmentNumberInFloor}`,
          floor:       String(data.floorNumber),
          capacity:    String(totalGuests(data)),
          status:      'underReview',
          type:        data.unitTypeName,
          typeIconKey: data.unitTypeIconKey ?? null,
          typeIconUrl: data.unitTypeIconUrl ?? null,
          description: '',
          district:    data.district,
          rooms:       0,
          hasPool:     false
        };
        this.building = {
          id:             String(data.propertyId),
          name:           data.propertyName,
          location:       data.propertyName,
          unitsCount:     0,
          image:          data.mainPhotoUrl ?? 'assets/images/products/review_image.png',
          units:          []
        };
        this.pageTitleOverride.set(this.unit.title);
        // Fixed "Unit" crumb between the generic "review requests" entry link and the
        // unit's own title, so the breadcrumb reads as entity-type then entity-name
        // instead of jumping straight from the generic entry link to the unit's name.
        this.pageBreadcrumbTrail.set([{ label: 'd3.unitReview.unitCrumbLabel', translate: true }]);
        this.isLoading = false;
      },
      error: (err) => {
        this.isLoading = false;
        // A reload that fails (after a ban change) keeps the page already shown.
        if (this.unitDetail) return;
        this.loadState = classifyLoadError(err);
      }
    });
  }

  retryLoad(): void {
    this.isLoading = true;
    this.loadState = 'loaded';
    this.loadUnit();
  }

  // Same statuses the list cards allow a ban from (see UnitsService.mapToUnitCard).
  get canBan(): boolean {
    return ['Approved', 'HasPendingChanges', 'UnderReview'].includes(this.unitDetail?.overallStatus?.trim() ?? '');
  }

  // After ban/edit/unban: refresh this page (it locks/unlocks itself) and the list behind it.
  onBanChanged(): void {
    this.loadUnit();
    this.unitsService.reload();
  }

  ngOnDestroy(): void {
    this.pageTitleOverride.clear();
    this.pageBreadcrumbTrail.clear();
  }

  // Some unit types (e.g. private hospitality facilities) don't require a license at
  // all, in which case the API sends licenseSection as null and licenseApplicable as
  // false. Drop it from the review flow entirely instead of showing a section that
  // will never be decided. depositSection is null the same way, for units whose setup
  // doesn't have a deposit section at all.
  get visibleSections(): UnitReviewSection[] {
    return this.reviewSections.filter(s => {
      if (s.key === 'license') return !this.unitDetail || this.unitDetail.licenseApplicable;
      if (s.key === 'deposit') return !this.unitDetail || !!this.unitDetail.depositSection;
      // Shown when the unit has services to look at. servicesSection is always null now
      // (services aren't reviewed), so hasAdditionalServices is what normally shows it;
      // the card is then view-only — see isInformationalSection.
      if (s.key === 'services') {
        return !this.unitDetail || !!this.unitDetail.servicesSection || !!this.unitDetail.hasAdditionalServices;
      }
      return true;
    });
  }

  // Numbered by position among the visible cards, so hidden sections leave no gap.
  sectionNumber(index: number): string {
    return formatLocalizedNumber(index + 1, this.translate.currentLang || 'ar');
  }

  // hasSecurityDeposit=false means a deposit isn't required for this unit — the section
  // stays visible but is shown as an informational badge instead of a
  // decision the reviewer has to approve/reject.
  get isDepositInformational(): boolean {
    return !!this.unitDetail && !!this.unitDetail.depositSection && !this.unitDetail.hasSecurityDeposit;
  }

  isInformationalSection(section: UnitReviewSection): boolean {
    if (section.key === 'deposit') return this.isDepositInformational;
    if (section.key === 'services') return !!this.unitDetail && !this.unitDetail.servicesApplicable;
    return false;
  }

  // Informational cards with their own page (services) keep a button to open it;
  // the deposit one has nothing to open and shows the "active" badge instead.
  opensInformationalPage(section: UnitReviewSection): boolean {
    return section.key === 'services';
  }

  infoBadgeKey(section: UnitReviewSection): string {
    return `d3.unitReview.sections.${section.key}.infoBadge`;
  }

  readonly activeBadgeKey = 'd3.unitReview.sections.deposit.activeBadge';

  get reviewableSections(): UnitReviewSection[] {
    return this.visibleSections.filter(s => !this.isInformationalSection(s));
  }

  get approvedCount(): number {
    return this.reviewableSections.filter(s => this.isSectionApproved(s.key)).length;
  }

  get rejectedCount(): number {
    return this.reviewableSections.filter(s => this.isSectionRejected(s.key)).length;
  }

  get pendingCount(): number {
    return this.reviewableSections.filter(s => !this.isSectionApproved(s.key) && !this.isSectionRejected(s.key)).length;
  }

  get hasAnyRejectedSection(): boolean {
    return this.rejectedCount > 0;
  }

  get allSectionsDecided(): boolean {
    return this.pendingCount === 0;
  }

  // True once the unit is live AND finally approved with nothing pending. In this
  // state there's nothing left to approve, so the approve button is hidden entirely
  // and the final-notes block only stays visible when there's actually a note.
  get isFinalApproved(): boolean {
    return !!this.unitDetail?.isDisplayed
      && this.unitDetail?.overallStatus?.trim() === 'Approved';
  }

  // The approve button is rendered unless the unit is already finally approved.
  // Otherwise the backend's canFinalApprove flag is the source of truth for whether
  // it's enabled — it already accounts for every section (including access photos)
  // being decided with no rejections.
  get isApproveDisabled(): boolean {
    return !this.unitDetail?.canFinalApprove;
  }

  // A rejected section is grounds to reject the whole unit right away —
  // no need to wait until every other section has been reviewed too.
  get isRejectDisabled(): boolean {
    if (!this.hasAnyRejectedSection && !this.allSectionsDecided) return true;
    return !this.finalNotes?.trim();
  }

  onBack(): void {
    this.router.navigate(['../../../units'], { relativeTo: this.route });
  }

  // BUG-4096: after a final decision, confirm it and land on the tab the unit moved to,
  // narrowed to its building so the admin can see it there (not the whole platform list).
  // The units page reads these params once and drops them from the URL.
  private afterFinalDecision(messageKey: string, tab: 'published' | 'rejected'): void {
    this.toastr.success(this.translate.instant(messageKey, { name: this.unit?.title ?? '' }));
    const propertyId = this.unitDetail?.propertyId != null ? String(this.unitDetail.propertyId) : '';
    this.unitsService.setTab(tab);
    this.router.navigate(['../../../units'], {
      relativeTo: this.route,
      queryParams: propertyId
        ? { tab, property: propertyId, propertyName: this.unitDetail?.propertyName || null }
        : { tab }
    });
  }

  onApprove(): void {
    if (this.isReadOnly || this.isApproveDisabled) return;
    const dialogRef = this.dialog.open(ReviewConfirmDialogComponent, {
      width: '440px',
      maxWidth: '92vw',
      panelClass: 'review-confirm-panel',
      data: {
        titleKey:   'd3.unitReview.confirm.finalApproveTitle',
        messageKey: 'd3.unitReview.confirm.finalApproveMessage',
        confirmKey: 'd3.unitReview.confirm.approveAction',
        tone: 'approve'
      }
    });
    dialogRef.afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(confirmed => {
        if (!confirmed) return;
        this.unitsService.approveUnit(this.unitId, this.finalNotes)
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe({
            next: () => this.afterFinalDecision('d3.unitReview.finalReview.approveSuccess', 'published'),
            error: (err) => this.showFinalDecisionError(err)
          });
      });
  }

  onReject(): void {
    if (this.isReadOnly || this.isRejectDisabled) return;
    const dialogRef = this.dialog.open(ReviewConfirmDialogComponent, {
      width: '440px',
      maxWidth: '92vw',
      panelClass: 'review-confirm-panel',
      data: {
        titleKey:   'd3.unitReview.confirm.finalRejectTitle',
        messageKey: 'd3.unitReview.confirm.finalRejectMessage',
        confirmKey: 'd3.unitReview.confirm.rejectAction',
        tone: 'reject'
      }
    });
    dialogRef.afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(confirmed => {
        if (!confirmed) return;
        this.unitsService.rejectUnit(this.unitId, this.finalNotes)
          .pipe(takeUntilDestroyed(this.destroyRef))
          .subscribe({
            next: () => this.afterFinalDecision('d3.unitReview.finalReview.rejectSuccess', 'rejected'),
            error: (err) => this.showFinalDecisionError(err)
          });
      });
  }

  // Mirrors the error-code mapping used for the equivalent property final
  // decision in build-review.component.ts, so a missing-sections error (no
  // longer including "Services") surfaces the same way for units.
  private showFinalDecisionError(err: unknown): void {
    // TAS-3308: decided by another admin/tab meanwhile — nothing was written. The shared message
    // is shown; reload so the page shows the decision that was made.
    if (isStaleError(err)) {
      this.loadUnit();
      return;
    }
    const errorCode = (err as { error?: { code?: string; errorCode?: string } })?.error?.code
      ?? (err as { error?: { code?: string; errorCode?: string } })?.error?.errorCode;
    const keyByCode: Record<string, string> = {
      ALREADY_APPROVED: 'd3.unitReview.finalReview.errors.alreadyApproved',
      ACCOUNT_NOT_APPROVED: 'd3.unitReview.finalReview.errors.accountNotApproved',
      SECTIONS_NOT_ALL_APPROVED: 'd3.unitReview.finalReview.errors.sectionsNotApproved',
      ADMIN_UNIT_SECTIONS_NOT_ALL_APPROVED: 'd3.unitReview.finalReview.errors.sectionsNotApproved',
      ALREADY_REJECTED: 'd3.unitReview.finalReview.errors.alreadyRejected',
      // Also returned when only the parent property is banned.
      LISTING_BANNED: 'd3.listingBan.errors.listingBanned',
      // BUG-1288: a final decision no longer lifts a ban — the admin has to unban first.
      IsBanned: 'd3.listingBan.errors.unitBannedFinalDecision'
    };
    // Banned while this page was open: reload so the page locks itself and shows the Unban action.
    if (errorCode === 'IsBanned') this.loadUnit();
    this.toastr.error(reviewTextTooLongMessage(errorCode, this.translate)
      ?? this.translate.instant(keyByCode[errorCode ?? ''] ?? 'd3.toast.errorOp'));
  }

  onReviewSection(section: UnitReviewSection): void {
    const viewOnly = this.shouldOpenSectionInViewMode(section.key) || this.isInformationalSection(section);
    const extras = {
      relativeTo: this.route,
      ...(viewOnly ? { queryParams: { mode: 'view' } } : {})
    };

    const routeMap: Record<string, string> = {
      basicInfo:    'basic-info',
      photos:       'photos',
      terms:        'terms',
      pricing:      'pricing',
      access:       'access',
      cancelPolicy: 'cancel-policy',
      deposit:      'deposit',
      services:     'services',
      license:      'license',
    };

    const path = routeMap[section.key];
    if (path) this.router.navigate([path], extras);
  }

  getSectionDecision(sectionKey: string): UnitReviewDecision | undefined {
    if (this.unitDetail) {
      return this.mapApiDecision(this.getApiSectionDecision(sectionKey));
    }
    if (!this.buildingId || !this.unitId) return undefined;
    return this.unitsService.getReviewDecision(this.buildingId, this.unitId, sectionKey);
  }

  isSectionApproved(sectionKey: string): boolean {
    return this.getSectionDecision(sectionKey) === 'approved';
  }

  isSectionRejected(sectionKey: string): boolean {
    return this.getSectionDecision(sectionKey) === 'rejected';
  }

  // A section counts as "decided" only on a final Approved/Rejected decision.
  // getSectionDecision() already returns undefined for Pending/PendingUpdate/
  // HasPendingChanges/PendingAfterRejection, so this needs no extra status check.
  isSectionDecided(sectionKey: string): boolean {
    return !!this.getSectionDecision(sectionKey);
  }

  shouldShowReviewButtonLabel(sectionKey: string): boolean {
    return !this.isSectionDecided(sectionKey);
  }

  shouldOpenSectionInViewMode(sectionKey: string): boolean {
    return this.isReadOnly || this.isSectionApproved(sectionKey);
  }

  private getApiSectionDecision(sectionKey: string): string {
    const d = this.unitDetail!;
    switch (sectionKey) {
      case 'basicInfo':    return d.basicDataSection.decision;
      case 'photos':       return d.photosSection.decision;
      case 'terms':        return d.termsSection.decision;
      case 'pricing':      return d.pricingSection.decision;
      // The "access" card covers both the access instructions and the access photos,
      // which the backend tracks as two separate sections reviewed together. If the
      // photos were re-uploaded after the instructions were approved, accessPhotosSection
      // flips back to Pending on its own — so the card must stay "pending" (re-reviewable)
      // until BOTH are approved, otherwise the reviewer can't clear it and canFinalApprove
      // never turns true.
      case 'access': {
        const instr  = d.accessSection.decision;
        // Recent API responses combine the access instructions and photos into
        // accessSection and omit accessPhotosSection. When the separate section
        // is present, keep requiring both decisions as before.
        const photos = d.accessPhotosSection?.decision ?? instr;
        if (instr === 'Rejected' || photos === 'Rejected') return 'Rejected';
        if (instr === 'Approved' && photos === 'Approved')  return 'Approved';
        return 'Pending';
      }
      case 'cancelPolicy': return d.cancellationPolicySection.decision;
      // depositSection is null when the unit's type/business setup doesn't have a
      // deposit section at all (as opposed to Pending, which means it's undecided).
      case 'deposit':      return d.depositSection?.decision ?? 'Pending';
      case 'services':     return d.servicesSection?.decision ?? 'Pending';
      // licenseSection is null when the unit's type/business setup doesn't require a
      // license at all (as opposed to Pending, which means it's required but undecided).
      case 'license':      return d.licenseSection?.decision ?? 'Pending';
      default:             return 'Pending';
    }
  }

  getSectionDescription(sectionKey: string): string {
    if (!this.unitDetail) return '';
    const d = this.unitDetail;
    switch (sectionKey) {
      case 'basicInfo':    return d.basicDataSection.description ?? '';
      case 'photos':       return d.photosSection.description ?? '';
      case 'terms':        return d.termsSection.description ?? '';
      case 'pricing':      return d.pricingSection.description ?? '';
      case 'access':       return d.accessSection.description ?? '';
      case 'cancelPolicy': return d.cancellationPolicySection.description ?? '';
      case 'deposit':      return d.depositSection?.description ?? '';
      case 'services':     return d.servicesSection?.description ?? '';
      case 'license':      return d.licenseSection?.description ?? '';
      default:             return '';
    }
  }

  private mapApiDecision(decision: string): UnitReviewDecision | undefined {
    if (decision === 'Approved') return 'approved';
    if (decision === 'Rejected') return 'rejected';
    return undefined;
  }
}

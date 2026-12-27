import { Component, DestroyRef, HostListener, OnDestroy, OnInit, computed, inject } from '@angular/core';
import { A11yModule } from '@angular/cdk/a11y';
import { CommonModule, Location } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ReviewImageComponent } from './review-image/review-image.component';
import { ReviewTermsComponent } from './review-terms/review-terms.component';
import { ReviewLicenseComponent } from './review-license/review-license.component';
import { ReviewBasicInfoComponent } from './review-basic-info/review-basic-info.component';
import { ReviewLocationComponent } from './review-location/review-location.component';
import { ActivatedRoute, Router } from '@angular/router';
import { BuildingReviewService } from '../../services/building-review.service';
import { FORBIDDEN_ACTION_KEY } from '../../utils/api-error.util';
import { isStaleError } from 'src/app/guards/stale-state.util';
import { isForbiddenError } from '../../utils/transport-error.util';
import { UnitsService } from '../../services/units.service';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { BuildingReviewInfo, SectionDecisionStatus, SectionReviewResponse, localizedAddressPart } from '../../interfaces/building-card.model';
import { ToastrService } from 'ngx-toastr';
import { MatDialog } from '@angular/material/dialog';
import { ReviewConfirmDialogComponent } from './review-confirm-dialog/review-confirm-dialog.component';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { PageBackOverrideService } from '../../services/page-back-override.service';
import { PageTitleOverrideService } from '../../services/page-title-override.service';
import { PageBreadcrumbTrailService } from '../../services/page-breadcrumb-trail.service';
import { ListingBanBannerComponent } from 'src/app/components/dashboard3/ban-listing/listing-ban-banner/listing-ban-banner.component';
import { BanListingButtonComponent } from 'src/app/components/dashboard3/ban-listing/ban-listing-button/ban-listing-button.component';
import { ReviewEmptyStateComponent } from 'src/app/components/dashboard3/review-empty-state/review-empty-state.component';
import { HttpErrorResponse } from '@angular/common/http';
import { PermissionService } from '../../services/permission.service';
import { REVIEW_PERMISSION } from 'src/app/guards/page-access';
import { CopyService } from '../../services/copy.service';
import { REVIEW_FINAL_NOTES_MAX, reviewTextTooLongMessage } from '../../interfaces/review-text-limits.model';

type SectionView = 'list' | 'basicInfo' | 'images' | 'location' | 'terms' | 'license' | 'final';

@Component({
  selector: 'app-build-review',
  standalone: true,
  imports: [A11yModule, CommonModule, FormsModule, TablerIconsModule, ReviewImageComponent, ReviewTermsComponent, ReviewLicenseComponent, ReviewBasicInfoComponent, ReviewLocationComponent, TranslateModule, ListingBanBannerComponent, BanListingButtonComponent, ReviewEmptyStateComponent],
  templateUrl: './build-review.component.html',
  styleUrl: './build-review.component.scss'
})
export class BuildReviewComponent implements OnInit, OnDestroy {
  private readonly copier = inject(CopyService);
  private destroyRef = inject(DestroyRef);
  private pageBackOverride = inject(PageBackOverrideService);
  private pageTitleOverride = inject(PageTitleOverrideService);
  private pageBreadcrumbTrail = inject(PageBreadcrumbTrailService);
  private location = inject(Location);
  // True while the open section sits on its own history entry right after the
  // section list's entry (opened from the list, or reached again with Forward).
  // Leaving the section then steps back in history instead of adding a new entry.
  // False for a section reached by deep link or reload, where nothing is known
  // about the entry behind it.
  private sectionPushed = false;
  private readonly sectionTitleKeys: Record<string, string> = {
    basicInfo: 'd3.buildReview.sections.basicInfoTitle',
    images:    'd3.buildReview.sections.photosTitle',
    location:  'd3.buildReview.sections.locationTitle',
    terms:     'd3.buildReview.sections.termsTitle',
    license:   'd3.buildReview.sections.licenseTitle',
  };
  private readonly validSectionViews: SectionView[] =
    ['basicInfo', 'images', 'location', 'terms', 'license', 'final'];

  private readonly backHandler = () => {
    // Nothing loaded means no section view to step back from — let the header leave the page.
    if (this.currentView === 'list' || this.loadState !== 'loaded') return false;
    this.setView('list');
    return true;
  };

  currentView: SectionView = 'list';
  buildingId: string | null = null;
  imageError = false;
  orgLogoError = false;
  overallStatus = '';
  isDisplayed = false;
  canFinalApprove = false;
  // False until GET /api/properties/{id} returns, so the approve button is never
  // decided from the initial defaults (see showApproveButton).
  isLoaded = false;
  // The page body (and every decision button in it) renders only once this is 'loaded',
  // so an unknown or deleted building never shows an empty review with a reject button.
  loadState: 'loading' | 'loaded' | 'notFound' | 'forbidden' | 'error' = 'loading';
  banReason: string | null = null;
  bannedAt: string | null = null;
  private forcedViewOnly = false;
  private originTab = '';
  private perms = inject(PermissionService);
  private unitsService = inject(UnitsService);
  /**
   * BUG-4095: units of this building waiting for review, fetched when the building is
   * approved. `building.totalUnits` can't be used for this: it counts every submitted unit,
   * approved and rejected ones included. Null = the count couldn't be loaded, so the modal
   * falls back to the plain "Review units now" button.
   */
  pendingUnitsCount: number | null = null;
  /** Every review call of a building needs Properties.Review; Properties.Ban etc. don't (BUG-4116). */
  readonly canManage = computed(() => this.perms.has(REVIEW_PERMISSION.property));

  building: BuildingReviewInfo = {
    id: '',
    name: '',
    location: '',
    organization: '',
    organizationLogoUrl: null,
    totalUnits: '0',
    imageUrl: '',
    propertyTypeName: '',
    businessType: '',
    region: '',
    city: '',
    district: '',
    streetName: '',
    buildingNumber: '',
    postalCode: '',
    latitude: null,
    longitude: null
  };

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private buildingService: BuildingReviewService,
    private toastr: ToastrService,
    private translate: TranslateService,
    private dialog: MatDialog
  ) {}

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  // The operator field is labelled by account type: only a registered company is an
  // "establishment"; SoleProprietorship is the individual account, so it gets "Operator"
  // (same split as account.service.ts, BUG-4260).
  get operatorLabelKey(): string {
    return this.building.businessType === 'RegisteredEntity'
      ? 'd3.buildReview.buildingInfo.operatorLabelEstablishment'
      : 'd3.buildReview.buildingInfo.operatorLabelIndividual';
  }

  // Mirrors unit-review.component.ts: the header badge reflects the building's actual
  // overallStatus, not the tab it was opened from. overallStatus flips to 'Approved'
  // as soon as every section is approved, but the building isn't live until the final
  // approval action is submitted (isDisplayed) — so that in-between state reads
  // "ready to publish", and only isDisplayed makes it "adopted". A missing status
  // (or ?tab=draft) is a never-submitted draft; ?tab=new is a first-time submission.
  get headerStatusConfig(): { labelKey: string; icon: string; mod: string } {
    const status = this.overallStatus?.trim();
    if (status === 'Banned') {
      return { labelKey: 'd3.listingBan.card.badge', icon: 'ban', mod: 'rejected' };
    }
    if (status === 'Approved' && !this.isDisplayed) {
      return { labelKey: 'd3.buildReview.status.readyToPublish', icon: 'circle-check', mod: 'approved' };
    }
    if (status === 'Approved') {
      return { labelKey: 'd3.buildReview.status.adopted', icon: 'circle-check', mod: 'approved' };
    }
    if (status === 'Rejected') {
      return { labelKey: 'd3.buildReview.status.rejected', icon: 'circle-x', mod: 'rejected' };
    }
    // BUG-4500: a live building whose host edited it — it stays published while the
    // edit waits, so it must not read as a first-time "pending administrative review".
    if (status === 'HasPendingChanges') {
      return { labelKey: 'd3.buildReview.status.publishedWithPendingChanges', icon: 'edit', mod: 'pending' };
    }
    if (this.originTab === 'draft' || !status) {
      return { labelKey: 'd3.buildReview.status.draftLabel', icon: 'file-text', mod: 'draft' };
    }
    if (this.originTab === 'new') {
      return { labelKey: 'd3.buildReview.status.newLabel', icon: 'file-text', mod: 'pending' };
    }
    return { labelKey: 'd3.buildReview.status.adminReviewLabel', icon: 'clock', mod: 'pending' };
  }

  ngOnInit(): void {
    this.buildingId = this.route.snapshot.paramMap.get('id');
    this.forcedViewOnly = this.route.snapshot.queryParamMap.get('mode') === 'view';
    this.originTab = this.route.snapshot.queryParamMap.get('tab') ?? '';

    // The section lives only in the query string, so the component is reused when
    // the browser's Back/Forward changes it — follow the URL instead of reading it once.
    let isFirstEmission = true;
    this.route.queryParamMap
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(params => {
        const view = this.sectionFromParam(params.get('section'));
        if (!isFirstEmission && this.currentView === 'list' && view !== 'list') {
          this.sectionPushed = true;
        }
        if (view === 'list') this.sectionPushed = false;
        isFirstEmission = false;
        if (view !== this.currentView) {
          this.currentView = view;
          this.updateHeaderForView();
        }
      });

    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadProperty());

    this.loadProperty();
    this.pageBackOverride.set(this.backHandler);
  }

  private sectionFromParam(param: string | null): SectionView {
    const section = param as SectionView | null;
    return section && this.validSectionViews.includes(section) ? section : 'list';
  }

  // Keeps the open section in the URL so a browser reload lands back on the
  // same section instead of resetting to the list view. Opening a section from the
  // list adds a history entry, so the browser's Back returns to the building summary.
  private setView(view: SectionView): void {
    const fromList = this.currentView === 'list';
    if (view === this.currentView) return;

    if (view === 'list' && this.sectionPushed) {
      // The summary is the entry right behind this one: go back to it rather than
      // pushing a duplicate. The queryParamMap subscription keeps the view in sync.
      this.sectionPushed = false;
      this.currentView = 'list';
      this.updateHeaderForView();
      this.location.back();
      return;
    }

    const push = fromList && view !== 'list';
    this.currentView = view;
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { section: view === 'list' ? null : view },
      queryParamsHandling: 'merge',
      replaceUrl: !push
    });
    this.sectionPushed = push;
    this.updateHeaderForView();
  }

  ngOnDestroy(): void {
    clearTimeout(this.idCopiedTimer);
    this.pageBackOverride.clear(this.backHandler);
    this.pageTitleOverride.clear();
    this.pageBreadcrumbTrail.clear();
  }

  // Building review's sections aren't separate routes (just internal currentView toggles),
  // so the shared header can't derive title/breadcrumb from route data here. We push them
  // manually: at the section list, H1 = building name, with a fixed "Building" crumb ahead
  // of it so the breadcrumb reads as entity-type then entity-name; inside a section, H1 =
  // section name and the building name becomes a clickable crumb back to the section list.
  private updateHeaderForView(): void {
    const sectionKey = this.sectionTitleKeys[this.currentView];
    const buildingTypeCrumb = { label: 'd3.buildReview.buildingCrumbLabel', translate: true };
    if (!sectionKey) {
      this.pageTitleOverride.set(this.building.name);
      this.pageBreadcrumbTrail.set([buildingTypeCrumb]);
      return;
    }
    this.pageTitleOverride.set(this.translate.instant(sectionKey));
    this.pageBreadcrumbTrail.set([
      buildingTypeCrumb,
      { label: this.building.name, translate: false, onClick: () => this.setView('list') }
    ]);
  }

  private loadProperty(): void {
    if (this.buildingId) {
      this.imageError = false;
      this.orgLogoError = false;
      this.buildingService.getPropertyById(this.buildingId).subscribe({ next: data => {
        // BUG-4181: Ar/En address parts when sent, else the plain fields.
        const lang = this.translate.currentLang || this.translate.defaultLang || 'ar';
        const city = localizedAddressPart(data, 'city', lang);
        const district = localizedAddressPart(data, 'district', lang);
        this.building = {
          id:                  data.externalId,
          name:                data.name,
          location:            localizedAddressPart(data, 'formattedAddress', lang) || [city, district].filter(Boolean).join(' - '),
          organization:        data.accountName ?? '',
          organizationLogoUrl: data.accountLogoUrl,
          totalUnits:          String(data.totalUnits),
          imageUrl:            data.mainPhotoUrl ?? '',
          propertyTypeName:    data.propertyTypeName ?? '',
          businessType:        data.businessType ?? '',
          region:              localizedAddressPart(data, 'region', lang) ?? '',
          city:                city ?? '',
          district:            district ?? '',
          streetName:          localizedAddressPart(data, 'streetName', lang) ?? '',
          buildingNumber:      data.buildingNumber ?? '',
          postalCode:          data.postalCode ?? '',
          latitude:            data.latitude,
          longitude:           data.longitude
        };
        this.updateHeaderForView();
        this.overallStatus = data.overallStatus?.trim() ?? '';
        this.isDisplayed = data.isDisplayed;
        this.canFinalApprove = data.canFinalApprove;
        this.banReason = data.banReason ?? null;
        this.bannedAt = data.bannedAt ?? null;
        // Populate the notes field from the recorded final decision so it stays
        // visible (read-only via the template) once the building is finally approved.
        this.finalNotes = data.finalNotes ?? '';

        this.reviewSections[1].completed = this.isFinalDecision(data.photosSection.decision);
        this.reviewSections[1].status    = this.mapDecision(data.photosSection.decision);
        this.reviewSections[1].hasUpdate = this.isPendingUpdate(data.photosSection.decision);
        if (data.photosSection.rejectionReason) {
          this.reviewSections[1].notes = data.photosSection.rejectionReason;
        }

        this.reviewSections[3].completed = this.isFinalDecision(data.termsSection.decision);
        this.reviewSections[3].status    = this.mapDecision(data.termsSection.decision);
        this.reviewSections[3].hasUpdate = this.isPendingUpdate(data.termsSection.decision);
        if (data.termsSection.rejectionReason) {
          this.reviewSections[3].notes = data.termsSection.rejectionReason;
        }

        // Some property types (e.g. private hospitality facilities) don't require a
        // license at all, in which case the API sends licenseSection as null rather
        // than a Pending decision. Drop it from the review flow entirely instead of
        // blocking approval on a section that will never be decided.
        this.reviewSections[4].applicable = !!data.licenseSection;
        this.reviewSections[4].hasUpdate  = !!data.licenseSection && this.isPendingUpdate(data.licenseSection.decision);
        if (data.licenseSection) {
          this.reviewSections[4].completed = this.isFinalDecision(data.licenseSection.decision);
          this.reviewSections[4].status    = this.mapDecision(data.licenseSection.decision);
          if (data.licenseSection.rejectionReason) {
            this.reviewSections[4].notes = data.licenseSection.rejectionReason;
          }
        }

        if (this.currentView === 'license' && !this.reviewSections[4].applicable) {
          this.setView('list');
        }

        this.reviewSections[0].completed = this.isFinalDecision(data.basicDataSection.decision);
        this.reviewSections[0].status    = this.mapDecision(data.basicDataSection.decision);
        this.reviewSections[0].hasUpdate = this.isPendingUpdate(data.basicDataSection.decision);
        if (data.basicDataSection.rejectionReason) {
          this.reviewSections[0].notes = data.basicDataSection.rejectionReason;
        }

        this.reviewSections[2].completed = this.isFinalDecision(data.locationSection.decision);
        this.reviewSections[2].status    = this.mapDecision(data.locationSection.decision);
        this.reviewSections[2].hasUpdate = this.isPendingUpdate(data.locationSection.decision);
        if (data.locationSection.rejectionReason) {
          this.reviewSections[2].notes = data.locationSection.rejectionReason;
        }

        this.isLoaded = true;
        this.loadState = 'loaded';
      }, error: (err: HttpErrorResponse) => {
        // A reload that fails (language switch, ban change) keeps the page already shown.
        if (this.isLoaded) return;
        this.loadState = err?.status === 404 || err?.status === 400 ? 'notFound'
          : err?.status === 403 ? 'forbidden' // BUG-3836
          : 'error';
      } });
    } else {
      this.loadState = 'notFound';
    }
  }

  retryLoad(): void {
    this.loadState = 'loading';
    this.loadProperty();
  }

  goToBuildings(): void {
    this.router.navigate(['../../buildings'], { relativeTo: this.route });
  }

  // A section is only "done" once it has a final decision. Anything else
  // (Pending, or PendingUpdate after the host edits an already-decided section)
  // must stay open for review.
  private isFinalDecision(decision: SectionDecisionStatus): boolean {
    return decision === 'Approved' || decision === 'Rejected';
  }

  // BUG-4500: the host edited a section that was already decided. It still counts as
  // pending (progress, gating and "next" are unchanged); only its label differs, so the
  // admin doesn't read it as a new section nobody has looked at yet.
  private isPendingUpdate(decision: SectionDecisionStatus): boolean {
    return decision === 'PendingUpdate' || decision === 'HasPendingChanges';
  }

  private mapDecision(decision: SectionDecisionStatus): 'pending' | 'accepted' | 'rejected' {
    switch (decision) {
      case 'Approved': return 'accepted';
      case 'Rejected': return 'rejected';
      default:         return 'pending';
    }
  }

  reviewSections: {
    index: number;
    iconUrl?: string;
    tablerIcon?: string;
    titleKey: string;
    completed: boolean;
    status: 'pending' | 'accepted' | 'rejected';
    notes: string;
    // False when this property doesn't require this section at all (currently only
    // the license section, for property types that have no license requirement).
    applicable: boolean;
    // BUG-4500: pending because the host edited it after a decision (PendingUpdate),
    // not because it was never reviewed. Only changes the label.
    hasUpdate: boolean;
  }[] = [
    {
      index:      0,
      tablerIcon: 'clipboard-list',
      titleKey:   'd3.buildReview.sections.basicInfoTitle',
      completed:  false,
      status:     'pending',
      notes:      '',
      applicable: true,
      hasUpdate:  false
    },
    {
      index:     1,
      // BUG-4507: theme-coloured tabler icon; the old <img> SVG had a fixed #111110
      // stroke that vanished on the dark-mode icon box.
      tablerIcon: 'photo',
      titleKey:  'd3.buildReview.sections.photosTitle',
      completed: false,
      status:    'pending',
      notes:     '',
      applicable: true,
      hasUpdate:  false
    },
    {
      index:      2,
      tablerIcon: 'map-pin',
      titleKey:   'd3.buildReview.sections.locationTitle',
      completed:  false,
      status:     'pending',
      notes:      '',
      applicable: true,
      hasUpdate:  false
    },
    {
      index:     3,
      tablerIcon: 'file-text',
      titleKey:  'd3.buildReview.sections.termsTitle',
      completed: false,
      status:    'pending',
      notes:     '',
      applicable: true,
      hasUpdate:  false
    },
    {
      index:     4,
      tablerIcon: 'license',
      titleKey:  'd3.buildReview.sections.licenseTitle',
      completed: false,
      status:    'pending',
      notes:     '',
      applicable: true,
      hasUpdate:  false
    }
  ];

  // ── Section labels (BUG-4500: an edited section reads "update pending review") ──
  sectionStatusKey(section: { status: string; hasUpdate: boolean }): string {
    if (section.status === 'accepted') return 'd3.buildReview.sections.statusAccepted';
    if (section.status === 'rejected') return 'd3.buildReview.sections.statusRejected';
    return section.hasUpdate ? 'd3.buildReview.sections.statusPendingUpdate' : 'd3.buildReview.sections.statusPending';
  }

  sectionStatusMod(section: { status: string; hasUpdate: boolean }): string {
    if (section.status === 'accepted') return 'approved';
    if (section.status === 'rejected') return 'rejected';
    return section.hasUpdate ? 'pending' : 'draft';
  }

  sectionNoteKey(section: { status: string; hasUpdate: boolean }): string {
    if (section.status === 'accepted') return 'd3.buildReview.layout.acceptedNote';
    return section.status === 'pending' && section.hasUpdate
      ? 'd3.buildReview.layout.pendingUpdateNote'
      : 'd3.buildReview.layout.pendingNote';
  }

  // The list view, progress bar, and approve/reject gating should only consider
  // sections that actually apply to this property (see `applicable` above).
  get visibleReviewSections() {
    return this.reviewSections.filter(s => s.applicable);
  }

  finalRejectionNotes = '';
  finalNotes = '';
  readonly finalNotesMax = REVIEW_FINAL_NOTES_MAX;
  isFinalSubmitting = false;
  showSuccessModal = false;

  get completedCount(): number {
    return this.visibleReviewSections.filter(s => s.completed).length;
  }

  get progressPercent(): number {
    return Math.round((this.completedCount / this.visibleReviewSections.length) * 100);
  }

  get allSectionsComplete(): boolean {
    return this.visibleReviewSections.every(s => s.completed);
  }

  // Gated on isDisplayed for the Approved case, same reason as isApproveDisabled:
  // overallStatus reads 'Approved' as soon as every section is approved, before
  // the final approval action has actually been submitted, so it can't tell
  // "ready for final approval" apart from "already finally approved and live".
  // A banned building rejects every review/approve/reject call (LISTING_BANNED),
  // so it's locked read-only exactly like a finally-decided one.
  // BUG-2739: an admin who can't write buildings only views the review.
  get viewOnly(): boolean {
    return this.forcedViewOnly
      || !this.canManage()
      || this.isBanned
      || (this.overallStatus === 'Approved' && this.isDisplayed)
      || this.overallStatus === 'Rejected';
  }

  get isBanned(): boolean {
    return this.overallStatus === 'Banned';
  }

  // Same statuses the list cards allow a ban from (see BuildingReviewService.mapToBuilding).
  get canBan(): boolean {
    return ['Approved', 'HasPendingChanges', 'UnderReview'].includes(this.overallStatus);
  }

  // After ban/edit/unban: refresh this page (it locks/unlocks itself) and the list behind it.
  onBanChanged(): void {
    this.loadProperty();
    this.buildingService.reload();
  }

  get isImagesReadOnly(): boolean {
    return this.reviewSections[1].completed;
  }

  // Rejecting still needs a reason on record even though the property is fully
  // reviewed — either the shared notes field (list view) or the dedicated
  // rejection notes field (final view) satisfies it.
  get isRejectDisabled(): boolean {
    if (!this.allSectionsComplete) return true;
    return !this.finalNotes?.trim() && !this.finalRejectionNotes?.trim();
  }

  // True once the building is live AND finally approved with nothing pending. In this
  // state there's nothing left to approve, so the approve button is hidden entirely and
  // the final-notes block only stays visible when there's actually a note. Mirrors unit-review.
  get isFinalApproved(): boolean {
    return this.isDisplayed && this.overallStatus === 'Approved';
  }

  // The approve button is rendered unless the building is already finally approved.
  // Otherwise the backend's canFinalApprove flag is the source of truth for whether
  // it's enabled — it already accounts for every section being decided with no rejections.
  get isApproveDisabled(): boolean {
    return !this.canFinalApprove;
  }

  // The approve button is only rendered once the property has loaded and the backend
  // allows final approval, so in-app navigation and a page reload always agree.
  get showApproveButton(): boolean {
    return this.isLoaded && this.canFinalApprove;
  }

  // ── Layout helpers ─────────────────────────────────────────────────────

  /** Pill colours for a status modifier (same palette as the other admin pages). */
  pillClass(mod: string): string {
    switch (mod) {
      case 'approved': return 'tw-border-green-200 tw-bg-green-50 tw-text-green-600';
      case 'rejected': return 'tw-border-red-200 tw-bg-red-50 tw-text-red-600';
      case 'pending':  return 'tw-border-amber-200 tw-bg-amber-50 tw-text-amber-700';
      default:         return 'tw-border-site-line tw-bg-site-soft tw-text-site-sub';
    }
  }

  /** First section still waiting for a decision (marked "next"). */
  get nextSectionIndex(): number | null {
    return this.visibleReviewSections.find(s => s.status === 'pending')?.index ?? null;
  }

  readonly ringLength = 2 * Math.PI * 23;

  get ringOffset(): number {
    const total = this.visibleReviewSections.length || 1;
    return this.ringLength * (1 - this.completedCount / total);
  }

  get ringColor(): string {
    if (this.visibleReviewSections.some(s => s.status === 'rejected')) return 'var(--d3-red-600)';
    return this.allSectionsComplete ? 'var(--d3-green-600)' : 'var(--d3-ink-900)';
  }

  idCopied = false;
  private idCopiedTimer?: ReturnType<typeof setTimeout>;

  copyId(): void {
    if (!this.copier.copy(this.building.id)) return;
    this.idCopied = true;
    clearTimeout(this.idCopiedTimer);
    this.idCopiedTimer = setTimeout(() => this.idCopied = false, 1500);
  }

  // ── Section bar / stepper ──────────────────────────────────────────────
  private readonly viewIndex: Partial<Record<SectionView, number>> =
    { basicInfo: 0, images: 1, location: 2, terms: 3, license: 4 };

  /** The section being reviewed right now; null on the overview and the final view. */
  get currentSection() {
    const idx = this.viewIndex[this.currentView];
    return idx === undefined ? null : this.reviewSections[idx];
  }

  /** 1-based position among the sections that apply to this building. */
  get currentPosition(): number {
    const cur = this.currentSection;
    return cur ? this.visibleReviewSections.findIndex(s => s.index === cur.index) + 1 : 0;
  }

  get nextSection() {
    const pos = this.currentPosition;
    return pos > 0 ? this.visibleReviewSections[pos] ?? null : null;
  }

  openNextSection(): void {
    const next = this.nextSection;
    if (next) this.openSection(next.index);
  }

  openSection(index: number): void {
    const views: SectionView[] =
      ['basicInfo', 'images', 'location', 'terms', 'license'];
    this.setView(views[index]);
  }

  onBack(): void {
    if (this.currentView === 'list') {
      this.router.navigate(['../../buildings'], { relativeTo: this.route });
    } else {
      this.setView('list');
    }
  }

  onSectionApproved(index: number, result?: SectionReviewResponse): void {
    const hasRejection = result?.decision === 'Rejected';
    this.reviewSections[index].completed = true;
    this.reviewSections[index].status    = hasRejection ? 'rejected' : 'accepted';
    this.reviewSections[index].hasUpdate = false;

    // `canFinalApprove` is loaded with the initial property details. After the
    // reviewer decides the last section, keeping that old value prevents the
    // final-decision card/button from appearing until a full page refresh.
    // Reflect the successful section response in the parent state immediately.
    this.canFinalApprove = this.isFinalSuccess;
    if (result && 'overallStatus' in result) {
      this.overallStatus = result.overallStatus;
    }

    this.setView('list');
  }

  get isFinalSuccess(): boolean {
    return this.visibleReviewSections.every(s => s.status === 'accepted');
  }

  get rejectedSectionsSummary() {
    return this.visibleReviewSections.filter(s => s.status === 'rejected');
  }

  onReject(): void {
    if (!this.canManage() || this.isRejectDisabled || !this.buildingId || this.isFinalSubmitting) return;
    this.confirmFinalDecision('Rejected');
  }

  onApprove(): void {
    if (!this.canManage() || this.isApproveDisabled || !this.buildingId || this.isFinalSubmitting) return;
    this.confirmFinalDecision('Approved');
  }

  private confirmFinalDecision(decision: 'Approved' | 'Rejected'): void {
    const dialogRef = this.dialog.open(ReviewConfirmDialogComponent, {
      width: '440px',
      maxWidth: '92vw',
      panelClass: 'review-confirm-panel',
      data: {
        titleKey: decision === 'Approved'
          ? 'd3.buildReview.confirm.finalApproveTitle'
          : 'd3.buildReview.confirm.finalRejectTitle',
        messageKey: decision === 'Approved'
          ? 'd3.buildReview.confirm.finalApproveMessage'
          : 'd3.buildReview.confirm.finalRejectMessage',
        confirmKey: decision === 'Approved'
          ? 'd3.buildReview.confirm.approveAction'
          : 'd3.buildReview.confirm.rejectAction',
        tone: decision === 'Approved' ? 'approve' : 'reject'
      }
    });

    dialogRef.afterClosed().subscribe(confirmed => {
      if (confirmed) this.submitFinalDecision(decision);
    });
  }

  private submitFinalDecision(decision: 'Approved' | 'Rejected'): void {
    if (!this.buildingId) return;

    // The 'final' view's rejection reason lives in a separate field from the
    // shared list-view notes field — prefer it when present so it's the one
    // actually sent, instead of being silently dropped.
    const notes = decision === 'Rejected'
      ? (this.finalRejectionNotes.trim() || this.finalNotes.trim())
      : this.finalNotes.trim();
    const payload = { finalNotes: notes || null };
    const request = decision === 'Approved'
      ? this.buildingService.approveBuilding(this.buildingId, payload)
      : this.buildingService.rejectBuilding(this.buildingId, payload);

    this.isFinalSubmitting = true;
    request.subscribe({
      next: () => {
        if (decision === 'Approved') {
          this.openSuccessModal();
        } else {
          this.isFinalSubmitting = false;
          this.toastr.success(this.translate.instant('d3.buildReview.finalDecision.rejectSuccess'));
          this.router.navigate(['../../buildings'], { relativeTo: this.route });
        }
      },
      error: (err) => {
        this.isFinalSubmitting = false;
        // TAS-3308: decided by another admin/tab meanwhile — nothing was written. The shared
        // message is shown; reload so the page shows the decision that was made.
        if (isStaleError(err)) {
          this.loadProperty();
          return;
        }
        const errorCode = err?.error?.code ?? err?.error?.errorCode;
        const keyByCode: Record<string, string> = {
          ALREADY_APPROVED: 'd3.buildReview.finalDecision.errors.alreadyApproved',
          ACCOUNT_NOT_APPROVED: 'd3.buildReview.finalDecision.errors.accountNotApproved',
          SECTIONS_NOT_ALL_APPROVED: 'd3.buildReview.finalDecision.errors.sectionsNotApproved',
          ALREADY_REJECTED: 'd3.buildReview.finalDecision.errors.alreadyRejected',
          LISTING_BANNED: 'd3.listingBan.errors.listingBanned',
          // BUG-1288: a final decision no longer lifts a ban — the admin has to unban first.
          IsBanned: 'd3.listingBan.errors.propertyBannedFinalDecision'
        };
        // Banned elsewhere while this page was open: reload so the page locks itself
        // and shows the Unban action.
        if (errorCode === 'LISTING_BANNED' || errorCode === 'IsBanned') this.loadProperty();
        // BUG-3836: a 403 with no known code reads "no permission", not the generic failure.
        const fallbackKey = isForbiddenError(err) ? FORBIDDEN_ACTION_KEY : 'd3.toast.errorOp';
        this.toastr.error(reviewTextTooLongMessage(errorCode, this.translate)
          ?? this.translate.instant(keyByCode[errorCode] ?? fallbackKey));
      }
    });
  }

  /**
   * BUG-4095: the modal opens once the pending-units count is in, so it renders its final
   * buttons right away (focus lands on the right one and never jumps). The approval itself
   * already succeeded: a failed count only drops the number from the button.
   */
  private openSuccessModal(): void {
    const show = (count: number | null) => {
      this.pendingUnitsCount = count;
      this.isFinalSubmitting = false;
      this.showSuccessModal = true;
    };
    if (!this.buildingId) { show(null); return; }
    this.unitsService.countPendingUnits(this.buildingId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: count => show(count), error: () => show(null) });
  }

  goToUnits(): void {
    // BUG-4095: open the "new" tab narrowed to this building (same URL params as BUG-4096),
    // so the list matches the count shown on the button.
    this.router.navigate(['../../units'], {
      relativeTo: this.route,
      queryParams: this.buildingId
        ? { tab: 'new', property: this.buildingId, propertyName: this.building.name || null }
        : { tab: 'new' }
    });
    this.showSuccessModal = false;
  }

  closeModal(): void {
    this.showSuccessModal = false;
    this.buildingService.setTab('published');
    this.router.navigate(['../../buildings'], { relativeTo: this.route });
  }

  /** BUG-4093: Esc on the "building approved" modal does what "Later" does. */
  @HostListener('document:keydown.escape')
  onSuccessModalEscape(): void {
    if (!this.showSuccessModal) return;
    this.closeModal();
  }
}

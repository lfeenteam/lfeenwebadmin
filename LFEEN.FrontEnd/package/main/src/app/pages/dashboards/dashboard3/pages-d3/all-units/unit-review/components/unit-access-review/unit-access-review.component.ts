import { CommonModule } from '@angular/common';
import { Component, DestroyRef, inject, OnDestroy, OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MatDialog } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { ReviewConfirmDialogComponent } from '../../../../build-review/review-confirm-dialog/review-confirm-dialog.component';
import { BuildingWithUnits, UnitAccessResponse, UnitApiDetailItem, UnitCardItem } from '../../../../../interfaces/unit-card.model';
import { UnitReviewDecision, UnitsService } from '../../../../../services/units.service';
import { PermissionService } from '../../../../../services/permission.service';
import { REVIEW_PERMISSION } from 'src/app/guards/page-access';
import { PageBreadcrumbTrailService } from '../../../../../services/page-breadcrumb-trail.service';
import { ReviewEmptyStateComponent } from 'src/app/components/dashboard3/review-empty-state/review-empty-state.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { UnitLoadStateComponent } from 'src/app/components/dashboard3/unit-load-state/unit-load-state.component';
import { classifyLoadError, extractApiErrorMessage, LoadFailure } from '../../../../../utils/api-error.util';
import { REVIEW_REJECTION_REASON_MAX } from '../../../../../interfaces/review-text-limits.model';
import { ToastrService } from 'ngx-toastr';
import { sectionDecisionMessage } from '../../section-decision-message';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { UnitReviewStepperComponent } from '../unit-review-stepper/unit-review-stepper.component';

type AccessPhotoDecision = 'pending' | 'approved' | 'rejected';

interface AccessPhoto {
  category: string;
  image: string;
  titleKey: string;
  tagKey: string;
  note: string | null;
  decision: AccessPhotoDecision;
  rejectionReason: string;
  canReview: boolean;
  loadFailed: boolean;
}

const CATEGORY_MAP: Record<string, { titleKey: string; tagKey: string }> = {
  BuildingExterior: {
    titleKey: 'd3.unitReview.accessView.photos.street',
    tagKey:   'd3.unitReview.accessView.tags.external',
  },
  BuildingEntrance: {
    titleKey: 'd3.unitReview.accessView.photos.mainEntrance',
    tagKey:   'd3.unitReview.accessView.tags.inside',
  },
  Hallway: {
    titleKey: 'd3.unitReview.accessView.photos.corridor',
    tagKey:   'd3.unitReview.accessView.tags.floor',
  },
  UnitDoor: {
    titleKey: 'd3.unitReview.accessView.photos.unitDoor',
    tagKey:   'd3.unitReview.accessView.tags.unit',
  },
};

@Component({
  selector: 'app-unit-access-review',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, MaterialModule, ReviewEmptyStateComponent, DashboardLoadingComponent, UnitLoadStateComponent, AppPluralPipe, UnitReviewStepperComponent],
  templateUrl: './unit-access-review.component.html',
  styleUrls: ['./unit-access-review.component.scss', '../../unit-section-shell.scss', '../../unit-sections-layout.scss']
})
export class UnitAccessReviewComponent implements OnInit, OnDestroy {
  private readonly destroyRef = inject(DestroyRef);
  private readonly pageBreadcrumbTrail = inject(PageBreadcrumbTrailService);

  building: BuildingWithUnits | undefined;
  unit: UnitCardItem | undefined;
  unitDetail: UnitApiDetailItem | null = null;
  buildingId = '';
  unitId = '';
  rejectionNote = '';
  /** BUG-3848: column limit of the section rejection reason this field is sent as. */
  readonly reasonMax = REVIEW_REJECTION_REASON_MAX;
  isLoading = false;
  isReadOnly = false;
  /** BUG-5311: the decision in flight; locks both buttons so a second click can't send a duplicate. */
  submittingDecision: UnitReviewDecision | null = null;
  get isSubmitting(): boolean { return this.submittingDecision != null; }
  private perms = inject(PermissionService);
  // The page body (and its approve/reject buttons) renders only once this is 'loaded'.
  loadState: 'loaded' | LoadFailure = 'loaded';
  hasStartedReview = false;
  accessData: UnitAccessResponse | null = null;
  accessPhotos: AccessPhoto[] = [];
  mainPhotoLoadFailed = false;

  private readonly toastr = inject(ToastrService);

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private unitsService: UnitsService,
    private translate: TranslateService,
    private dialog: MatDialog
  ) {}

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get unitInitials(): string {
    const name = this.unit?.title || this.unitDetail?.propertyName || '';
    return name.trim().slice(0, 2);
  }

  get hasRejectedPhoto(): boolean {
    return this.accessPhotos.some(p => p.decision === 'rejected');
  }

  // Only true when the host genuinely uploaded no access photos. It must NOT fold in
  // "every image failed to load in the browser": a broken CDN URL still means the
  // photos exist and need a decision. Treating them as absent hid the whole grid,
  // enabled the approve button early, and made submitDecision send an empty photos
  // array — which left accessPhotosSection stuck on Pending and blocked canFinalApprove.
  get hasNoPhotos(): boolean {
    return this.accessPhotos.length === 0;
  }

  // Photos exist but not one of them could be rendered — the reviewer is deciding
  // blind, so surface a warning rather than silently skipping the section.
  get allPhotosFailedToLoad(): boolean {
    return this.accessPhotos.length > 0 && this.accessPhotos.every(p => p.loadFailed);
  }

  get allReviewed(): boolean {
    if (this.hasNoPhotos) return true;
    return this.accessPhotos.length > 0 && this.accessPhotos.every(p => p.decision !== 'pending');
  }

  get pendingCount(): number {
    return this.accessPhotos.filter(p => p.decision === 'pending').length;
  }

  get reviewedCount(): number {
    return this.accessPhotos.length - this.pendingCount;
  }

  get rejectedCount(): number {
    return this.accessPhotos.filter(p => p.decision === 'rejected').length;
  }

  // BUG-3946: like the other sections, a rejection needs a section reason and a
  // reason on every rejected photo — whitespace alone does not count.
  get sectionReasonMissing(): boolean {
    return !this.rejectionNote.trim();
  }

  get rejectedPhotosWithoutReason(): AccessPhoto[] {
    return this.accessPhotos.filter(p => p.decision === 'rejected' && !p.rejectionReason.trim());
  }

  get canReject(): boolean {
    return this.allReviewed && !this.sectionReasonMissing && this.rejectedPhotosWithoutReason.length === 0;
  }

  ngOnInit(): void {
    this.buildingId = this.route.snapshot.paramMap.get('buildingId') ?? '';
    this.unitId     = this.route.snapshot.paramMap.get('unitId')     ?? '';
    this.isReadOnly = this.route.snapshot.queryParamMap.get('mode') === 'view'
      // BUG-2739: no section decision for an admin who can't write units.
      || !this.perms.has(REVIEW_PERMISSION.unit);

    this.unitsService.getBuildingsWithUnits()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(buildings => {
        this.building = buildings.find(b => b.id === this.buildingId);
        this.unit     = this.building?.units.find(u => u.id === this.unitId);
        const lang = this.translate.currentLang || 'ar';
        this.pageBreadcrumbTrail.set([
          { label: this.unit?.title ?? '', translate: false, route: ['/', lang, 'd3', 'unit-review', this.buildingId, this.unitId] }
        ]);
      });

    if (this.unitId) {
      this.unitsService.getUnitById(this.unitId)
        .pipe(takeUntilDestroyed(this.destroyRef))
        // Header details only — the access request below drives the not-found state.
        .subscribe({ next: detail => { this.unitDetail = detail; }, error: () => {} });
    }

    this.loadAccess();
  }

  loadAccess(): void {
    if (!this.unitId) {
      this.loadState = 'notFound';
      return;
    }
    this.isLoading = true;
    this.loadState = 'loaded';
    this.unitsService.getUnitAccess(this.unitId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.accessData   = data;
          this.accessPhotos = data.photos.map(p => ({
            category:          p.category,
            image:             p.imageUrl,
            titleKey:          CATEGORY_MAP[p.category]?.titleKey ?? p.category,
            tagKey:            CATEGORY_MAP[p.category]?.tagKey   ?? '',
            note:              p.note?.trim() || null,
            decision:          this.mapApiPhotoDecision(p.decision),
            rejectionReason:   p.rejectionReason ?? '',
            canReview:         this.canReviewPhoto(p.decision),
            loadFailed:        !p.imageUrl,
          }));
          this.isLoading = false;
        },
        error: (err) => {
          this.accessData   = null;
          this.accessPhotos = [];
          this.loadState    = classifyLoadError(err);
          this.isLoading    = false;
        }
      });
  }

  ngOnDestroy(): void {
    this.pageBreadcrumbTrail.clear();
  }

  setPhotoDecision(photo: AccessPhoto, decision: Exclude<AccessPhotoDecision, 'pending'>): void {
    this.hasStartedReview = true;
    photo.decision = decision;
    if (decision === 'approved') {
      photo.rejectionReason = '';
    }
  }

  submitDecision(decision: UnitReviewDecision): void {
    if (this.isReadOnly || this.isSubmitting) return;
    if (!this.unitId) return;
    const isApprove = decision === 'approved';

    // BUG-3946: never send a rejection the API will refuse for a missing reason.
    if (!isApprove) {
      const missingPhoto = this.rejectedPhotosWithoutReason[0];
      if (missingPhoto) {
        this.toastr.warning(this.translate.instant('d3.unitReview.imagesView.rejectionReasonRequired'));
        this.scrollToPhoto(missingPhoto);
        return;
      }
      if (this.sectionReasonMissing) {
        this.toastr.warning(this.translate.instant('d3.unitReview.accessView.sectionReasonRequired'));
        return;
      }
    }

    const dialogRef = this.dialog.open(ReviewConfirmDialogComponent, {
      width: '440px',
      maxWidth: '92vw',
      panelClass: 'review-confirm-panel',
      data: {
        titleKey:   isApprove ? 'd3.unitReview.confirm.accessApproveTitle'   : 'd3.unitReview.confirm.accessRejectTitle',
        messageKey: isApprove ? 'd3.unitReview.confirm.accessApproveMessage' : 'd3.unitReview.confirm.accessRejectMessage',
        confirmKey: isApprove ? 'd3.unitReview.confirm.approveAction'        : 'd3.unitReview.confirm.rejectAction',
        tone: isApprove ? 'approve' : 'reject'
      }
    });

    dialogRef.afterClosed()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(confirmed => {
        if (!confirmed || this.isSubmitting) return;
        this.submittingDecision = decision;
        const apiDecision    = isApprove ? 'Approved' : 'Rejected';
        const rejectionReason = isApprove ? null : (this.rejectionNote.trim() || null);

        const photos = this.hasNoPhotos ? [] : this.accessPhotos.map(p => ({
          category:        p.category,
          decision:        p.decision === 'approved' ? 'Approved' : 'Rejected',
          rejectionReason: p.decision === 'rejected' ? (p.rejectionReason.trim() || null) : null,
        }));

        this.unitsService.reviewUnitAccess(this.unitId, { decision: apiDecision, rejectionReason, photos })
          .subscribe({
            next: () => {
              if (this.buildingId) {
                this.unitsService.setReviewDecision(this.buildingId, this.unitId, 'access', decision);
              }
              this.toastr.success(sectionDecisionMessage(this.translate, 'access', isApprove));
              this.onBack();
            },
            error: (err) => {
              this.submittingDecision = null;
              this.toastr.error(extractApiErrorMessage(err, this.translate.instant('d3.toast.errorOp')));
            }
          });
      });
  }

  onBack(): void {
    this.router.navigate(['../'], { relativeTo: this.route });
  }

  photoCardId(photo: AccessPhoto): string {
    return `access-photo-card-${photo.category}`;
  }

  photoIndex(photo: AccessPhoto): number {
    return this.accessPhotos.indexOf(photo) + 1;
  }

  /** Jumps from a missing-reason row back to its photo and focuses the reason input. */
  scrollToPhoto(photo: AccessPhoto): void {
    const card = document.getElementById(this.photoCardId(photo));
    if (!card) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    card.querySelector<HTMLInputElement>('.sx-stop__reason')?.focus({ preventScroll: true });
  }

  private mapApiPhotoDecision(decision: string | null | undefined): AccessPhotoDecision {
    const normalized = decision?.trim().toLowerCase() ?? 'pending';
    if (normalized === 'approved') return 'approved';
    if (normalized === 'rejected') return 'rejected';
    return 'pending';
  }

  private canReviewPhoto(decision: string | null | undefined): boolean {
    return this.mapApiPhotoDecision(decision) !== 'approved';
  }
}

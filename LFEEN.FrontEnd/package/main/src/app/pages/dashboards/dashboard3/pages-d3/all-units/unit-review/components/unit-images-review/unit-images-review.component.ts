import { CommonModule } from '@angular/common';
import { A11yModule } from '@angular/cdk/a11y';
import { Component, DestroyRef, HostListener, OnDestroy, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MatDialog } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { sectionDecisionMessage } from '../../section-decision-message';
import { MaterialModule } from 'src/app/material.module';
import { ReviewConfirmDialogComponent } from '../../../../build-review/review-confirm-dialog/review-confirm-dialog.component';
import { UnitPhotoItem } from '../../../../../interfaces/unit-card.model';
import { UnitReviewDecision, UnitsService } from '../../../../../services/units.service';
import { PermissionService } from '../../../../../services/permission.service';
import { REVIEW_PERMISSION } from 'src/app/guards/page-access';
import { PageBreadcrumbTrailService } from '../../../../../services/page-breadcrumb-trail.service';
import { ReviewEmptyStateComponent } from 'src/app/components/dashboard3/review-empty-state/review-empty-state.component';
import { UnitLoadStateComponent } from 'src/app/components/dashboard3/unit-load-state/unit-load-state.component';
import { UnitReviewStepperComponent } from '../unit-review-stepper/unit-review-stepper.component';
import { CountUpDirective } from '../../../../../directives/count-up.directive';
import { classifyLoadError, extractApiErrorMessage, LoadFailure } from '../../../../../utils/api-error.util';
import { REVIEW_REJECTION_REASON_MAX } from '../../../../../interfaces/review-text-limits.model';

type UnitPhotoDecision = 'pending' | 'approved' | 'rejected';

interface UnitReviewPhoto {
  id: number;
  url: string;
  title: string;
  category: string;
  decision: UnitPhotoDecision;
  rejectionReason: string;
  canReview: boolean;
  isMainPhoto: boolean;
  isPendingDeletion: boolean;
  pendingIsMain: boolean | null;
  loadFailed: boolean;
  /** 1-based position inside its group — what the admin sees on the card, unlike the DB mediaId. */
  displayIndex: number;
  groupTitle: string;
}

interface UnitPhotoGroup {
  key: string;
  title: string;
  icon: string;
  photos: UnitReviewPhoto[];
}

const GROUP_ICON_MAP: Record<string, string> = {
  Bedroom:   'bed',
  Kitchen:    'chef-hat',
  LivingRoom: 'sofa',
  Bathroom:   'droplets',
  SubRoomPrivateBathroom: 'droplets',
  Other:      'photo',
};

@Component({
  selector: 'app-unit-images-review',
  standalone: true,
  imports: [A11yModule, CommonModule, FormsModule, TablerIconsModule, TranslateModule, MaterialModule, ReviewEmptyStateComponent, UnitLoadStateComponent, UnitReviewStepperComponent, CountUpDirective],
  templateUrl: './unit-images-review.component.html',
  styleUrls: ['./unit-images-review.component.scss', './unit-images-layout.scss']
})
export class UnitImagesReviewComponent implements OnInit, OnDestroy {
  private readonly destroyRef = inject(DestroyRef);

  unitTitle = '';
  unitNumber = '';
  buildingId = '';
  unitId = '';
  finalNotes = '';
  /** BUG-3848: column limit of the section rejection reason this field is sent as. */
  readonly reasonMax = REVIEW_REJECTION_REASON_MAX;
  isLoading = false;
  // The page body (and its approve/reject buttons) renders only once this is 'loaded'.
  loadState: 'loaded' | LoadFailure = 'loaded';
  isSubmitting = false;
  isReadOnly = false;
  private perms = inject(PermissionService);
  totalPhotoCount = 0;
  minRequired = 0;

  mainPhoto: UnitReviewPhoto | null = null;
  photoGroups: UnitPhotoGroup[] = [];

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private unitsService: UnitsService,
    private translate: TranslateService,
    private dialog: MatDialog,
    private pageBreadcrumbTrail: PageBreadcrumbTrailService,
    private toastr: ToastrService
  ) {}

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get allPhotos(): UnitReviewPhoto[] {
    return this.photoGroups.flatMap(g => g.photos);
  }

  get hasRejections(): boolean {
    return this.allPhotos.some(p => p.decision === 'rejected');
  }

  get hasNoPhotos(): boolean {
    if (this.isLoading) return false;
    if (this.totalPhotoCount === 0) return true;
    return this.allPhotos.length > 0 && this.allPhotos.every(p => p.loadFailed);
  }

  get allReviewed(): boolean {
    if (this.hasNoPhotos) return true;
    return this.allPhotos.length > 0 && this.allPhotos.every(p => p.decision !== 'pending');
  }

  get pendingCount(): number {
    return this.allPhotos.filter(p => p.decision === 'pending').length;
  }

  get rejectedPhotos(): UnitReviewPhoto[] {
    return this.allPhotos.filter(p => p.decision === 'rejected');
  }

  get approvedCount(): number {
    return this.allPhotos.filter(p => p.decision === 'approved').length;
  }

  ngOnInit(): void {
    this.buildingId = this.route.snapshot.paramMap.get('buildingId') ?? '';
    this.unitId     = this.route.snapshot.paramMap.get('unitId') ?? '';
    this.isReadOnly = this.route.snapshot.queryParamMap.get('mode') === 'view'
      // BUG-2739: no section decision for an admin who can't write units.
      || !this.perms.has(REVIEW_PERMISSION.unit);

    // Fetched by id rather than looked up in getBuildingsWithUnits(): that list only
    // holds the units page currently loaded in the list view, so a direct link or a
    // reload left the title and unit number blank.
    if (this.unitId) {
      this.unitsService.getUnitBasicData(this.unitId)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe(data => {
          this.unitTitle  = data.title ?? '';
          this.unitNumber = String(data.apartmentNumberInFloor ?? '');
          const lang = this.translate.currentLang || 'ar';
          this.pageBreadcrumbTrail.set([
            { label: this.unitTitle, translate: false, route: ['/', lang, 'd3', 'unit-review', this.buildingId, this.unitId] }
          ]);
        });
    }

    this.loadPhotos();

    // Group / classification labels are localized by the backend via the Accept-Language
    // header, so a language switch needs a refetch to pick up the new labels.
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadPhotos());
  }

  ngOnDestroy(): void {
    this.pageBreadcrumbTrail.clear();
  }

  loadPhotos(): void {
    if (!this.unitId) {
      this.loadState = 'notFound';
      return;
    }
    this.isLoading = true;
    this.loadState = 'loaded';
    this.unitsService.getUnitPhotos(this.unitId).subscribe({
      next: (response) => {
        this.isLoading = false;
        this.totalPhotoCount = response.groups.reduce((sum, g) => sum + g.totalCount, 0);
        this.minRequired = response.minRequired;
        // The main photo no longer comes back as its own "MainPhoto" group — it's a regular
        // photo (isMainPhoto: true) inside its real group. It's previewed a second time up
        // top, but as the same object (not a copy), so its decision only ever lives in the
        // group card and allPhotos doesn't double-count it.
        this.photoGroups = response.groups.map(group => ({
          key: group.groupKey,
          title: group.groupLabel,
          icon: GROUP_ICON_MAP[group.groupKey] ?? 'photo',
          photos: group.photos.map((p, i) => this.mapPhoto(p, i + 1, group.groupLabel))
        }));
        this.mainPhoto = this.photoGroups.flatMap(g => g.photos).find(p => p.isMainPhoto) ?? null;
      },
      error: (err) => {
        this.loadState = classifyLoadError(err);
        this.isLoading = false;
      }
    });
  }

  // ── Layout helpers ─────────────────────────────────────────────────────

  /** Clicking the chosen decision again clears it back to pending. */
  toggleDecision(photo: UnitReviewPhoto, decision: Exclude<UnitPhotoDecision, 'pending'>): void {
    if (this.isReadOnly || !photo.canReview) return;
    if (photo.decision === decision) {
      photo.decision = 'pending';
      photo.rejectionReason = '';
      return;
    }
    this.setDecision(photo, decision);
  }

  readonly ringLength = 2 * Math.PI * 24;

  get ringOffset(): number {
    const total = this.allPhotos.length || 1;
    return this.ringLength * (1 - (total - this.pendingCount) / total);
  }

  get ringColor(): string {
    if (this.hasRejections) return 'var(--d3-red-600)';
    return this.pendingCount ? 'var(--d3-ink-900)' : 'var(--d3-green-600)';
  }

  // Full-size preview
  previewPhoto: UnitReviewPhoto | null = null;

  openPreview(photo: UnitReviewPhoto): void {
    if (!photo.loadFailed) this.previewPhoto = photo;
  }

  @HostListener('document:keydown.escape')
  closePreview(): void {
    this.previewPhoto = null;
  }

  setDecision(photo: UnitReviewPhoto, decision: Exclude<UnitPhotoDecision, 'pending'>): void {
    photo.decision = decision;
    if (decision === 'approved') {
      photo.rejectionReason = '';
    }
  }

  submitDecision(decision: UnitReviewDecision): void {
    if (this.isReadOnly) return;
    if (!this.unitId || !this.allReviewed) return;
    if (decision === 'rejected' && !this.hasNoPhotos && !this.hasRejections) return;

    if (decision === 'approved' && this.approvedCount < this.minRequired) {
      this.toastr.warning(
        this.translate.instant('d3.unitReview.imagesView.insufficientApprovedPhotos', {
          approved: this.approvedCount,
          required: this.minRequired
        })
      );
      return;
    }

    if (decision === 'rejected' && this.hasNoPhotos && !this.finalNotes.trim()) {
      this.toastr.warning(this.translate.instant('d3.unitReview.imagesView.rejectionReasonRequired'));
      return;
    }

    const rejectedWithoutReason = this.allPhotos.some(
      p => p.decision === 'rejected' && !p.rejectionReason.trim()
    );
    if (decision === 'rejected' && !this.hasNoPhotos && rejectedWithoutReason) {
      this.toastr.warning(this.translate.instant('d3.unitReview.imagesView.rejectionReasonRequired'));
      return;
    }

    const isApprove = decision === 'approved';
    const dialogRef = this.dialog.open(ReviewConfirmDialogComponent, {
      width: '440px',
      maxWidth: '92vw',
      panelClass: 'review-confirm-panel',
      data: {
        titleKey:   isApprove ? 'd3.unitReview.confirm.photosApproveTitle'   : 'd3.unitReview.confirm.photosRejectTitle',
        messageKey: isApprove ? 'd3.unitReview.confirm.photosApproveMessage' : 'd3.unitReview.confirm.photosRejectMessage',
        confirmKey: isApprove ? 'd3.unitReview.confirm.approveAction'        : 'd3.unitReview.confirm.rejectAction',
        tone: isApprove ? 'approve' : 'reject'
      }
    });

    dialogRef.afterClosed().subscribe(confirmed => {
      if (!confirmed) return;

      const photos = this.hasNoPhotos ? [] : this.allPhotos.map(p => ({
        mediaId: p.id,
        decision: p.decision === 'approved' ? 'Approved' : 'Rejected',
        rejectionReason: p.decision === 'rejected' ? (p.rejectionReason.trim() || null) : null
      }));

      const overallDecision = isApprove ? 'Approved' : 'Rejected';
      const overallRejectionReason = isApprove ? null : (this.finalNotes.trim() || null);

      this.isSubmitting = true;
      this.unitsService.reviewUnitPhotos(this.unitId, {
        photos,
        decision: overallDecision,
        rejectionReason: overallRejectionReason
      }).subscribe({
        next: () => {
          this.isSubmitting = false;
          if (this.buildingId) {
            this.unitsService.setReviewDecision(this.buildingId, this.unitId, 'photos', decision);
          }
          this.toastr.success(sectionDecisionMessage(this.translate, 'photos', isApprove));
          this.onBack();
        },
        error: (err) => {
          this.isSubmitting = false;
          this.toastr.error(extractApiErrorMessage(err, this.translate.instant('d3.toast.errorOp')));
        }
      });
    });
  }

  onBack(): void {
    this.router.navigate(['../'], { relativeTo: this.route });
  }

  photoCardId(photo: UnitReviewPhoto): string {
    return `unit-photo-card-${photo.id}`;
  }

  /** Jumps from a rejection-summary row back to its card and focuses the reason input. */
  scrollToPhoto(photo: UnitReviewPhoto): void {
    const card = document.getElementById(this.photoCardId(photo));
    if (!card) return;
    card.scrollIntoView({ behavior: 'smooth', block: 'center' });
    const input = card.querySelector<HTMLInputElement>('.rejection-input');
    input?.focus({ preventScroll: true });
  }

  private mapPhoto(apiPhoto: UnitPhotoItem, displayIndex: number, groupTitle: string): UnitReviewPhoto {
    const normalizedDecision = apiPhoto.decision?.trim().toLowerCase() ?? 'pending';
    const isApproved = normalizedDecision === 'approved';
    const hasPendingPhotoChange =
      apiPhoto.isPendingDeletion
      || apiPhoto.pendingIsMain !== null;

    return {
      id: apiPhoto.mediaId,
      url: apiPhoto.url,
      title: apiPhoto.classificationLabel ?? apiPhoto.classification ?? '',
      category: this.localizeCategory(apiPhoto.classificationCategory),
      decision: hasPendingPhotoChange
        ? 'pending'
        : (apiPhoto.decision?.toLowerCase() ?? 'pending') as UnitPhotoDecision,
      rejectionReason: hasPendingPhotoChange ? '' : (apiPhoto.rejectionReason ?? ''),
      canReview: hasPendingPhotoChange || !isApproved,
      isMainPhoto: apiPhoto.isMainPhoto,
      isPendingDeletion: apiPhoto.isPendingDeletion,
      pendingIsMain: apiPhoto.pendingIsMain,
      loadFailed: !apiPhoto.url,
      displayIndex,
      groupTitle,
    };
  }

  /**
   * classificationCategory comes from the API as a raw English key (e.g. "Room"),
   * unlike classificationLabel which the backend already localizes. Translate it here;
   * a category we have no translation for is hidden rather than shown as raw English.
   */
  private localizeCategory(category: string | null | undefined): string {
    const trimmed = category?.trim();
    if (!trimmed) return '';
    const key = `d3.unitReview.imagesView.classificationCategory.${trimmed}`;
    const label = this.translate.instant(key);
    return typeof label === 'string' && label !== key ? label : '';
  }
}

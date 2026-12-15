import { Component, DestroyRef, EventEmitter, HostListener, Input, OnInit, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { A11yModule } from '@angular/cdk/a11y';
import { FormsModule } from '@angular/forms';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule } from '@ngx-translate/core';
import { TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { MatDialog } from '@angular/material/dialog';
import { BuildingReviewService } from '../../../services/building-review.service';
import { PhotoItem, PhotoReviewPayload, PhotoReviewResponse } from '../../../interfaces/building-card.model';
import { ReviewConfirmDialogComponent } from '../review-confirm-dialog/review-confirm-dialog.component';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { ReviewEmptyStateComponent } from 'src/app/components/dashboard3/review-empty-state/review-empty-state.component';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { CountUpDirective } from '../../../directives/count-up.directive';
import { extractApiErrorMessage } from '../../../utils/api-error.util';
import { REVIEW_REJECTION_REASON_MAX } from '../../../interfaces/review-text-limits.model';

interface LocalPhoto {
  mediaId: number;
  url: string;
  fileName: string;
  classification: string;
  classificationLabel: string;
  isMainPhoto: boolean;
  isPendingDeletion: boolean;
  pendingIsMain: boolean | null;
  decision: 'Pending' | 'Approved' | 'Rejected';
  rejectionReason: string;
  canReview: boolean;
  loadFailed: boolean;
}

interface LocalGroup {
  groupKey: string;
  groupLabel: string;
  photos: LocalPhoto[];
}

@Component({
  selector: 'app-review-image',
  standalone: true,
  imports: [A11yModule, CommonModule, FormsModule, TablerIconsModule, TranslateModule, DashboardLoadingComponent, ReviewEmptyStateComponent, AppPluralPipe, CountUpDirective],
  templateUrl: './review-image.component.html',
  styleUrl: './review-image.component.scss'
})
export class ReviewImageComponent implements OnInit {
  @Input() propertyId = '';
  @Input() readOnly = false;
  @Output() back    = new EventEmitter<void>();
  @Output() approve = new EventEmitter<PhotoReviewResponse>();
  /** Decision already on record for this section (shown when read-only). */
  @Input() sectionStatus: 'pending' | 'accepted' | 'rejected' = 'pending';
  /** Title of the section after this one; null on the last section. */
  @Input() nextTitleKey: string | null = null;
  @Output() next = new EventEmitter<void>();

  private buildingService = inject(BuildingReviewService);
  private toastr = inject(ToastrService);
  private translate = inject(TranslateService);
  private dialog = inject(MatDialog);
  private destroyRef = inject(DestroyRef);

  isLoading   = false;
  isSubmitting = false;
  mainPhoto: LocalPhoto | null = null;
  photoGroups: LocalGroup[]    = [];
  sectionRejectionReason       = '';
  readonly reasonMax = REVIEW_REJECTION_REASON_MAX;
  minRequired = 0;

  ngOnInit(): void {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadPhotos());

    this.loadPhotos();
  }

  private loadPhotos(): void {
    if (!this.propertyId) return;
    this.isLoading = true;
    this.buildingService.getPropertyPhotos(this.propertyId).subscribe({
      next: (data) => {
        this.isLoading = false;
        this.minRequired = data.minRequired;
        // The main photo no longer comes back as its own "MainPhoto" group — it's just a
        // regular photo (isMainPhoto: true) inside its real category group now. It's shown
        // a second time up top as a read-only preview, but that's the same object, not a
        // separate copy, so its review decision/rejection reason only ever lives in the
        // group card and allPhotos (below) doesn't double-count it.
        this.photoGroups = data.groups.map(g => ({
          groupKey: g.groupKey,
          groupLabel: g.groupLabel,
          photos: g.photos.map(p => this.mapPhoto(p))
        }));
        this.mainPhoto = this.photoGroups.flatMap(g => g.photos).find(p => p.isMainPhoto) ?? null;
      },
      error: () => { this.isLoading = false; }
    });
  }

  get allPhotos(): LocalPhoto[] {
    return this.photoGroups.flatMap(g => g.photos);
  }

  get hasRejections(): boolean {
    return this.allPhotos.some(p => p.decision === 'Rejected');
  }

  get hasPendingPhotos(): boolean {
    return this.allPhotos.some(p => p.decision === 'Pending');
  }

  get hasNoViewablePhotos(): boolean {
    return this.allPhotos.length === 0 || this.allPhotos.every(p => p.loadFailed);
  }

  get rejectedGroups(): { title: string; reason: string }[] {
    const result: { title: string; reason: string }[] = [];
    for (const g of this.photoGroups) {
      const rejected = g.photos.filter(p => p.decision === 'Rejected');
      if (rejected.length > 0) {
        result.push({
          title: g.groupLabel,
          reason: rejected.map(p => p.rejectionReason).filter(Boolean).join(this.translate.currentLang === 'en' ? ', ' : '، ')
        });
      }
    }
    return result;
  }

  get dir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get approvedCount(): number { return this.allPhotos.filter(p => p.decision === 'Approved').length; }
  get rejectedCount(): number { return this.allPhotos.filter(p => p.decision === 'Rejected').length; }
  get pendingCount(): number { return this.allPhotos.filter(p => p.decision === 'Pending').length; }

  readonly ringLength = 2 * Math.PI * 24;

  get ringOffset(): number {
    const total = this.allPhotos.length || 1;
    return this.ringLength * (1 - (this.approvedCount + this.rejectedCount) / total);
  }

  get ringColor(): string {
    if (this.rejectedCount) return 'var(--d3-red-600)';
    return this.pendingCount ? 'var(--d3-ink-900)' : 'var(--d3-green-600)';
  }

  /** Rejected photos with where they sit, for the side summary. */
  get rejectedPhotos(): { label: string; reason: string }[] {
    return this.photoGroups.flatMap(g => g.photos
      .map((p, i) => ({ p, i }))
      .filter(x => x.p.decision === 'Rejected')
      .map(x => ({ label: `${g.groupLabel} · ${x.i + 1}`, reason: x.p.rejectionReason })));
  }

  /** Clicking the chosen decision again clears it back to pending. */
  toggleDecision(photo: LocalPhoto, decision: 'Approved' | 'Rejected'): void {
    if (this.readOnly || !photo.canReview) return;
    if (photo.decision === decision) {
      photo.decision = 'Pending';
      photo.rejectionReason = '';
      return;
    }
    this.setDecision(photo, decision);
  }

  // Full-size preview
  previewPhoto: LocalPhoto | null = null;

  openPreview(photo: LocalPhoto): void {
    if (!photo.loadFailed) this.previewPhoto = photo;
  }

  @HostListener('document:keydown.escape')
  closePreview(): void {
    this.previewPhoto = null;
  }

  setDecision(photo: LocalPhoto, decision: 'Approved' | 'Rejected'): void {
    if (this.readOnly || !photo.canReview) return;
    photo.decision = decision;
    if (decision === 'Approved') photo.rejectionReason = '';
  }

  private mapPhoto(photo: PhotoItem): LocalPhoto {
    const hasPendingPhotoChange =
      photo.isPendingDeletion
      || photo.pendingIsMain !== null;

    return {
      mediaId:        photo.mediaId,
      url:            photo.url,
      fileName:       photo.fileName,
      classification: photo.classification,
      classificationLabel: photo.classificationLabel,
      isMainPhoto:    photo.isMainPhoto,
      isPendingDeletion: photo.isPendingDeletion,
      pendingIsMain: photo.pendingIsMain,
      decision:       hasPendingPhotoChange ? 'Pending' : photo.decision,
      rejectionReason: hasPendingPhotoChange ? '' : (photo.rejectionReason ?? ''),
      canReview:      hasPendingPhotoChange || photo.decision !== 'Approved',
      loadFailed:     !photo.url
    };
  }

  confirmSubmit(decision: 'Approved' | 'Rejected'): void {
    if (!this.propertyId || this.isSubmitting) return;

    const noPhotos = this.hasNoViewablePhotos;

    if (!noPhotos && this.allPhotos.some(p => p.decision === 'Pending')) {
      this.toastr.warning(this.translate.instant('d3.buildReview.images.pendingDecisionRequired'));
      return;
    }

    if (decision === 'Approved' && this.hasRejections) {
      this.toastr.warning(this.translate.instant('d3.buildReview.images.approveAllRequired'));
      return;
    }

    if (decision === 'Rejected' && !noPhotos && !this.hasRejections) {
      this.toastr.warning(this.translate.instant('d3.buildReview.images.rejectedPhotoRequired'));
      return;
    }

    if (decision === 'Rejected' && noPhotos && !this.sectionRejectionReason.trim()) {
      this.toastr.warning(this.translate.instant('d3.buildReview.images.rejectionReasonRequired'));
      return;
    }

    const rejectedWithoutReason = this.allPhotos.some(
      p => p.decision === 'Rejected' && !p.rejectionReason.trim()
    );
    if (decision === 'Rejected' && !noPhotos && rejectedWithoutReason) {
      this.toastr.warning(this.translate.instant('d3.buildReview.images.rejectionReasonRequired'));
      return;
    }

    const approvedCount = this.allPhotos.filter(p => p.decision === 'Approved').length;
    if (decision === 'Approved' && approvedCount < this.minRequired) {
      this.toastr.warning(
        this.translate.instant('d3.buildReview.images.insufficientApprovedPhotos', {
          approved: approvedCount,
          required: this.minRequired
        })
      );
      return;
    }

    // Only catch the case this review itself causes (a main photo exists now and the
    // pending changes would remove it); anything else is left to the server's own check.
    if (decision === 'Approved' && !noPhotos && this.allPhotos.some(p => p.isMainPhoto) && !this.willKeepMainPhoto()) {
      this.toastr.warning(this.translate.instant('d3.buildReview.images.mainPhotoMissing'));
      return;
    }

    const dialogRef = this.dialog.open(ReviewConfirmDialogComponent, {
      width: '440px',
      maxWidth: '92vw',
      panelClass: 'review-confirm-panel',
      data: {
        titleKey: decision === 'Rejected'
          ? 'd3.buildReview.confirm.imagesRejectTitle'
          : 'd3.buildReview.confirm.imagesApproveTitle',
        messageKey: decision === 'Rejected'
          ? 'd3.buildReview.confirm.imagesRejectMessage'
          : 'd3.buildReview.confirm.imagesApproveMessage',
        confirmKey: decision === 'Rejected'
          ? 'd3.buildReview.confirm.rejectAction'
          : 'd3.buildReview.confirm.approveAction',
        tone: decision === 'Rejected' ? 'reject' : 'approve'
      }
    });

    dialogRef.afterClosed().subscribe(confirmed => {
      if (confirmed) this.submitReview(decision);
    });
  }

  /**
   * Whether approving everything as-is still leaves the property a main photo.
   * Only called on an all-approved submit, where approving a pending deletion
   * removes the photo and approving pendingIsMain applies the host's change.
   * A photo counts as main afterwards if it survives and is either being promoted
   * (pendingIsMain true) or is already main and not being demoted (pendingIsMain false).
   */
  private willKeepMainPhoto(): boolean {
    return this.allPhotos.some(p =>
      !p.isPendingDeletion
      && (p.pendingIsMain === true || (p.isMainPhoto && p.pendingIsMain !== false))
    );
  }

  private submitReview(decision: 'Approved' | 'Rejected'): void {
    const hasRejection = decision === 'Rejected';
    const payload: PhotoReviewPayload = {
      photos: this.hasNoViewablePhotos ? [] : this.allPhotos.map(p => ({
        mediaId:         p.mediaId,
        decision:        p.decision === 'Rejected' ? 'Rejected' : 'Approved',
        rejectionReason: p.decision === 'Rejected' ? p.rejectionReason.trim() : null
      })),
      decision,
      rejectionReason: hasRejection ? (this.sectionRejectionReason.trim() || null) : null
    };

    this.isSubmitting = true;
    this.buildingService.submitPhotosReview(this.propertyId, payload).subscribe({
      next: (response) => {
        this.isSubmitting = false;
        const messageKey = response.decision === 'Rejected'
          ? 'd3.buildReview.images.rejectSuccess'
          : 'd3.buildReview.images.approveSuccess';
        this.toastr.success(
          this.translate.instant(messageKey, {
            status: this.translate.instant(
              `d3.buildReview.images.overallStatus.${response.overallStatus}`
            )
          })
        );
        this.approve.emit(response);
      },
      error: (err) => {
        this.isSubmitting = false;
        const errorCode = err?.error?.code ?? err?.error?.errorCode;
        // REJECTION_REASON_REQUIRED keeps its local wording. Any other refusal
        // (e.g. ADMIN_PROPERTY_MAIN_PHOTO_MISSING, ADMIN_PROPERTY_CATEGORY_PHOTOS_INCOMPLETE
        // with the short categories as "name (approved/min)") shows the server's own
        // localized message, falling back to the generic toast only when it has none.
        const message = errorCode === 'REJECTION_REASON_REQUIRED'
          ? this.translate.instant('d3.buildReview.images.rejectionReasonRequired')
          : extractApiErrorMessage(err, this.translate.instant('d3.toast.errorOp'));
        this.toastr.error(message);
      }
    });
  }

  goBack(): void {
    this.back.emit();
  }
}

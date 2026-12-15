import { Component, DestroyRef, inject, OnDestroy, OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { MatDialog } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { ReviewConfirmDialogComponent } from '../../../../build-review/review-confirm-dialog/review-confirm-dialog.component';
import { UnitReviewDecision, UnitsService } from '../../../../../services/units.service';
import { PermissionService } from '../../../../../services/permission.service';
import { REVIEW_PERMISSION } from 'src/app/guards/page-access';
import { UnitLicenseResponse } from '../../../../../interfaces/unit-card.model';
import { PageBreadcrumbTrailService } from '../../../../../services/page-breadcrumb-trail.service';
import { ReviewEmptyStateComponent } from 'src/app/components/dashboard3/review-empty-state/review-empty-state.component';
import { formatAppDate } from 'src/app/utils/locale-format.util';
import { UnitLoadStateComponent } from 'src/app/components/dashboard3/unit-load-state/unit-load-state.component';
import { classifyLoadError, extractApiErrorMessage, LoadFailure } from '../../../../../utils/api-error.util';
import { REVIEW_REJECTION_REASON_MAX } from '../../../../../interfaces/review-text-limits.model';
import { ToastrService } from 'ngx-toastr';
import { sectionDecisionMessage } from '../../section-decision-message';
import { UnitReviewStepperComponent } from '../unit-review-stepper/unit-review-stepper.component';

interface LicenseDetailItem {
  labelKey: string;
  value: string | null;
  badgeKey?: string;
  showBadge?: boolean;
  wide?: boolean;
}

@Component({
  selector: 'app-unit-license-review',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, MaterialModule, ReviewEmptyStateComponent, UnitLoadStateComponent, UnitReviewStepperComponent],
  templateUrl: './unit-license-review.component.html',
  styleUrls: ['./unit-license-review.component.scss', '../../unit-section-shell.scss']
})
export class UnitLicenseReviewComponent implements OnInit, OnDestroy {
  private readonly destroyRef = inject(DestroyRef);
  private readonly sanitizer  = inject(DomSanitizer);
  private readonly pageBreadcrumbTrail = inject(PageBreadcrumbTrailService);

  buildingId  = '';
  unitId      = '';
  rejectionNote = '';
  /** BUG-3848: column limit of the section rejection reason this field is sent as. */
  readonly reasonMax = REVIEW_REJECTION_REASON_MAX;
  license: UnitLicenseResponse | null = null;
  isLoading   = false;
  isReadOnly  = false;
  private perms = inject(PermissionService);
  // The page body (and its approve/reject buttons) renders only once this is 'loaded'.
  loadState: 'loaded' | LoadFailure = 'loaded';

  private readonly toastr = inject(ToastrService);

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private unitsService: UnitsService,
    private translate: TranslateService,
    private dialog: MatDialog
  ) {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {});
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get safeDocumentUrl(): SafeResourceUrl | null {
    if (!this.license?.licenseAttachmentUrl) return null;
    return this.sanitizer.bypassSecurityTrustResourceUrl(this.license.licenseAttachmentUrl);
  }

  get ownerInitial(): string {
    return (this.license?.accountName ?? 'H').charAt(0).toUpperCase();
  }

  get hasLicenseData(): boolean {
    const l = this.license;
    if (!l) return false;
    return Boolean(
      l.licenseId ||
      l.licenseNumber ||
      l.licenseAttachmentUrl ||
      l.licenseType ||
      l.licenseTypeName ||
      l.classification ||
      l.issueDate ||
      l.expiryDate ||
      l.licenseStatusName ||
      l.documentStatus ||
      l.documentStatusName
    );
  }

  get licenseDetails(): LicenseDetailItem[] {
    const l = this.license;
    return [
      {
        labelKey: 'd3.unitReview.licenseView.details.numberLabel',
        value: l?.licenseNumber ?? null,
        badgeKey: 'd3.unitReview.licenseView.details.verifiedBadge',
        showBadge: !!l?.licenseNumber
      },
      {
        labelKey: 'd3.unitReview.licenseView.details.statusLabel',
        value: l?.licenseStatusName ?? l?.documentStatusName ?? l?.documentStatus ?? null
      },
      {
        labelKey: 'd3.unitReview.licenseView.details.issueDateLabel',
        value: formatAppDate(l?.issueDate, this.translate.currentLang) || null
      },
      {
        labelKey: 'd3.unitReview.licenseView.details.expiryDateLabel',
        value: formatAppDate(l?.expiryDate, this.translate.currentLang) || null
      },
      {
        labelKey: 'd3.unitReview.licenseView.details.sourceLabel',
        value: l?.licenseTypeName ?? l?.licenseType ?? null,
        wide: true
      },
      {
        labelKey: 'd3.unitReview.licenseView.details.categoryLabel',
        value: l?.classification ?? null,
        wide: true
      }
    ];
  }

  ngOnInit(): void {
    this.buildingId = this.route.snapshot.paramMap.get('buildingId') ?? '';
    this.unitId     = this.route.snapshot.paramMap.get('unitId')     ?? '';
    this.isReadOnly = this.route.snapshot.queryParamMap.get('mode') === 'view'
      // BUG-2739: no section decision for an admin who can't write units.
      || !this.perms.has(REVIEW_PERMISSION.unit);

    if (!this.unitId) {
      this.loadState = 'notFound';
      return;
    }
    this.loadLicense();
    this.unitsService.getUnitBasicData(this.unitId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: data => {
          const lang = this.translate.currentLang || 'ar';
          this.pageBreadcrumbTrail.set([
            { label: data.title ?? '', translate: false, route: ['/', lang, 'd3', 'unit-review', this.buildingId, this.unitId] }
          ]);
        },
        // Breadcrumb only — the license request drives the not-found state.
        error: () => {}
      });
  }

  loadLicense(): void {
    this.isLoading = true;
    this.loadState = 'loaded';
    this.unitsService.getUnitLicense(this.unitId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next:  (data) => { this.license = data; this.isLoading = false; },
        error: (err)  => {
          this.license   = null;
          this.loadState = classifyLoadError(err);
          this.isLoading = false;
        }
      });
  }

  ngOnDestroy(): void {
    this.pageBreadcrumbTrail.clear();
  }

  openDocument(): void {
    const url = this.license?.licenseAttachmentUrl;
    if (url) window.open(url, '_blank', 'noopener,noreferrer');
  }

  submitDecision(decision: UnitReviewDecision): void {
    if (this.isReadOnly) return;
    if (!this.unitId) return;
    const isApprove = decision === 'approved';

    const dialogRef = this.dialog.open(ReviewConfirmDialogComponent, {
      width: '440px',
      maxWidth: '92vw',
      panelClass: 'review-confirm-panel',
      data: {
        titleKey:   isApprove ? 'd3.unitReview.confirm.licenseApproveTitle'   : 'd3.unitReview.confirm.licenseRejectTitle',
        messageKey: isApprove ? 'd3.unitReview.confirm.licenseApproveMessage' : 'd3.unitReview.confirm.licenseRejectMessage',
        confirmKey: isApprove ? 'd3.unitReview.confirm.approveAction'         : 'd3.unitReview.confirm.rejectAction',
        tone: isApprove ? 'approve' : 'reject'
      }
    });

    dialogRef.afterClosed().subscribe(confirmed => {
      if (!confirmed) return;
      const apiDecision     = isApprove ? 'Approved' : 'Rejected';
      const rejectionReason = isApprove ? null : (this.rejectionNote.trim() || null);

      this.unitsService.reviewUnitLicense(this.unitId, apiDecision, rejectionReason)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: () => {
            if (this.buildingId) {
              this.unitsService.setReviewDecision(this.buildingId, this.unitId, 'license', decision);
            }
            this.toastr.success(sectionDecisionMessage(this.translate, 'license', isApprove));
            this.onBack();
          },
          error: (err) => {
            this.toastr.error(extractApiErrorMessage(err, this.translate.instant('d3.toast.errorOp')));
          }
        });
    });
  }

  onBack(): void {
    this.router.navigate(['../'], { relativeTo: this.route });
  }
}

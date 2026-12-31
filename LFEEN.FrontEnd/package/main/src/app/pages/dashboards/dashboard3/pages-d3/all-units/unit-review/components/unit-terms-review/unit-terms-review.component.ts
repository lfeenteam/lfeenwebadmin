import { CommonModule } from '@angular/common';
import { Component, OnDestroy, OnInit, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MatDialog } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { ReviewConfirmDialogComponent } from '../../../../build-review/review-confirm-dialog/review-confirm-dialog.component';
import { UnitTermsResponse } from '../../../../../interfaces/unit-card.model';
import { UnitReviewDecision, UnitsService } from '../../../../../services/units.service';
import { PermissionService } from '../../../../../services/permission.service';
import { REVIEW_PERMISSION } from 'src/app/guards/page-access';
import { PageBreadcrumbTrailService } from '../../../../../services/page-breadcrumb-trail.service';
import { ReviewEmptyStateComponent } from 'src/app/components/dashboard3/review-empty-state/review-empty-state.component';
import { AdditionalConditionsReviewComponent } from 'src/app/components/dashboard3/additional-conditions-review/additional-conditions-review.component';
import { AdminAdditionalCondition } from '../../../../../interfaces/additional-condition.model';
import { formatTimeOfDay } from 'src/app/utils/date-format.util';
import { UnitLoadStateComponent } from 'src/app/components/dashboard3/unit-load-state/unit-load-state.component';
import { classifyLoadError, extractApiErrorMessage, LoadFailure } from '../../../../../utils/api-error.util';
import { REVIEW_REJECTION_REASON_MAX } from '../../../../../interfaces/review-text-limits.model';
import { ToastrService } from 'ngx-toastr';
import { sectionDecisionMessage } from '../../section-decision-message';
import { UnitReviewStepperComponent } from '../unit-review-stepper/unit-review-stepper.component';

interface UnitRule {
  icon: string;
  translationKey: string;
  approved: boolean;
}

@Component({
  selector: 'app-unit-terms-review',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, MaterialModule, ReviewEmptyStateComponent, AdditionalConditionsReviewComponent, UnitLoadStateComponent, UnitReviewStepperComponent],
  templateUrl: './unit-terms-review.component.html',
  styleUrls: ['./unit-terms-review.component.scss', './unit-terms-layout.scss']
})
export class UnitTermsReviewComponent implements OnInit, OnDestroy {
  termsData: UnitTermsResponse | null = null;
  buildingId = '';
  unitId = '';
  finalNotes = '';
  /** BUG-3848: column limit of the section rejection reason this field is sent as. */
  readonly reasonMax = REVIEW_REJECTION_REASON_MAX;
  earlyCheckInEnabled = false;
  isLoading = false;
  isReadOnly = false;
  /** BUG-5311: the decision in flight; locks both buttons so a second click can't send a duplicate. */
  submittingDecision: UnitReviewDecision | null = null;
  get isSubmitting(): boolean { return this.submittingDecision != null; }
  private perms = inject(PermissionService);
  // The page body (and its approve/reject buttons) renders only once this is 'loaded'.
  loadState: 'loaded' | LoadFailure = 'loaded';
  mappedConditions: UnitRule[] = [];
  additionalConditions: AdminAdditionalCondition[] = [];

  private readonly conditionIconMap: Record<string, string> = {
    SmokingForbidden: 'smoking-no',
    PetsNotAllowed: 'paw-off',
    PartiesForbidden: 'music-off',
    RequiresIdIdentification: 'id',
    AllowChildren: 'mood-kid',
  };

  private readonly toastr = inject(ToastrService);

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private unitsService: UnitsService,
    private translate: TranslateService,
    private dialog: MatDialog,
    private pageBreadcrumbTrail: PageBreadcrumbTrailService
  ) {}

  /** House rules the host turned on / left off, shown as two groups. */
  get appliedRules(): UnitRule[] { return this.mappedConditions.filter(r => r.approved); }
  get notAppliedRules(): UnitRule[] { return this.mappedConditions.filter(r => !r.approved); }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  formatTime(time: string | null | undefined): string {
    return formatTimeOfDay(time, this.translate.currentLang) ?? '';
  }

  ngOnInit(): void {
    this.buildingId = this.route.snapshot.paramMap.get('buildingId') ?? '';
    this.unitId     = this.route.snapshot.paramMap.get('unitId')     ?? '';
    this.isReadOnly = this.route.snapshot.queryParamMap.get('mode') === 'view'
      // BUG-2739: no section decision for an admin who can't write units.
      || !this.perms.has(REVIEW_PERMISSION.unit);

    if (this.unitId) {
      this.loadTerms();
      this.unitsService.getUnitBasicData(this.unitId).subscribe({
        next: data => {
          const lang = this.translate.currentLang || 'ar';
          this.pageBreadcrumbTrail.set([
            { label: data.title ?? '', translate: false, route: ['/', lang, 'd3', 'unit-review', this.buildingId, this.unitId] }
          ]);
        },
        // Breadcrumb only — the terms request below drives the not-found state.
        error: () => {}
      });
    } else {
      this.loadState = 'notFound';
    }
  }

  loadTerms(): void {
    this.isLoading = true;
    this.loadState = 'loaded';
    this.unitsService.getUnitTerms(this.unitId).subscribe({
      next: (data) => {
        this.termsData            = data;
        this.earlyCheckInEnabled  = data.isEarlyCheckInAllowed;
        this.mappedConditions     = data.conditions.map(c => ({
          icon:           this.conditionIconMap[c.conditionKey] ?? 'check',
          translationKey: `d3.unitReview.termsView.conditions.${c.conditionKey}`,
          approved:       c.isSelected,
        }));
        this.additionalConditions = data.additionalConditions ?? [];
        this.isLoading = false;
      },
      error: (err) => {
        this.termsData = null;
        this.loadState = classifyLoadError(err);
        this.isLoading = false;
      }
    });
  }

  ngOnDestroy(): void {
    this.pageBreadcrumbTrail.clear();
  }

  submitDecision(decision: UnitReviewDecision): void {
    if (this.isReadOnly || this.isSubmitting) return;
    if (!this.unitId) return;
    const isApprove = decision === 'approved';
    const dialogRef = this.dialog.open(ReviewConfirmDialogComponent, {
      width: '440px',
      maxWidth: '92vw',
      panelClass: 'review-confirm-panel',
      data: {
        titleKey:   isApprove ? 'd3.unitReview.confirm.termsApproveTitle'   : 'd3.unitReview.confirm.termsRejectTitle',
        messageKey: isApprove ? 'd3.unitReview.confirm.termsApproveMessage' : 'd3.unitReview.confirm.termsRejectMessage',
        confirmKey: isApprove ? 'd3.unitReview.confirm.approveAction'       : 'd3.unitReview.confirm.rejectAction',
        tone: isApprove ? 'approve' : 'reject'
      }
    });

    dialogRef.afterClosed().subscribe(confirmed => {
      if (!confirmed || this.isSubmitting) return;
      this.submittingDecision = decision;
      const apiDecision = isApprove ? 'Approved' : 'Rejected';
      const rejectionReason = isApprove ? null : (this.finalNotes.trim() || null);
      this.unitsService.reviewUnitTerms(this.unitId, apiDecision, rejectionReason).subscribe({
        next: () => {
          if (this.buildingId) {
            this.unitsService.setReviewDecision(this.buildingId, this.unitId, 'terms', decision);
          }
          this.toastr.success(sectionDecisionMessage(this.translate, 'terms', isApprove));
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
}

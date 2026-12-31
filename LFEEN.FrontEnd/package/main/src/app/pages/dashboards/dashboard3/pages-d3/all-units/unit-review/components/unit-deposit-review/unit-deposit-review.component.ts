import { Component, DestroyRef, inject, OnDestroy, OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MatDialog } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { ReviewConfirmDialogComponent } from '../../../../build-review/review-confirm-dialog/review-confirm-dialog.component';
import { UnitReviewDecision, UnitsService } from '../../../../../services/units.service';
import { PermissionService } from '../../../../../services/permission.service';
import { REVIEW_PERMISSION } from 'src/app/guards/page-access';
import { UnitDepositResponse } from '../../../../../interfaces/unit-card.model';
import { PageBreadcrumbTrailService } from '../../../../../services/page-breadcrumb-trail.service';
import { ReviewEmptyStateComponent } from 'src/app/components/dashboard3/review-empty-state/review-empty-state.component';
import { UnitLoadStateComponent } from 'src/app/components/dashboard3/unit-load-state/unit-load-state.component';
import { classifyLoadError, extractApiErrorMessage, LoadFailure } from '../../../../../utils/api-error.util';
import { REVIEW_REJECTION_REASON_MAX } from '../../../../../interfaces/review-text-limits.model';
import { ToastrService } from 'ngx-toastr';
import { sectionDecisionMessage } from '../../section-decision-message';
import { AppAmountPipe } from 'src/app/pipes/app-amount.pipe';
import { UnitReviewStepperComponent } from '../unit-review-stepper/unit-review-stepper.component';

@Component({
  selector: 'app-unit-deposit-review',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, MaterialModule, ReviewEmptyStateComponent, UnitLoadStateComponent, AppAmountPipe, UnitReviewStepperComponent],
  templateUrl: './unit-deposit-review.component.html',
  styleUrls: ['./unit-deposit-review.component.scss', '../../unit-section-shell.scss']
})
export class UnitDepositReviewComponent implements OnInit, OnDestroy {
  private readonly destroyRef = inject(DestroyRef);
  private readonly pageBreadcrumbTrail = inject(PageBreadcrumbTrailService);

  buildingId = '';
  unitId = '';
  rejectionNote = '';
  /** BUG-3848: column limit of the section rejection reason this field is sent as. */
  readonly reasonMax = REVIEW_REJECTION_REASON_MAX;
  deposit: UnitDepositResponse | null = null;
  isLoading = false;
  isReadOnly = false;
  /** BUG-5311: the decision in flight; locks both buttons so a second click can't send a duplicate. */
  submittingDecision: UnitReviewDecision | null = null;
  get isSubmitting(): boolean { return this.submittingDecision != null; }
  private perms = inject(PermissionService);
  // The page body (and its approve/reject buttons) renders only once this is 'loaded'.
  loadState: 'loaded' | LoadFailure = 'loaded';
  currentLang = 'ar';

  get depositAmount(): number {
    return this.deposit?.amount ?? 0;
  }

  get hasDepositData(): boolean {
    return !!this.deposit?.hasDeposit && this.deposit.amount > 0;
  }

  get currencyIconSrc(): string {
    return this.currentLang === 'en'
      ? './assets/images/logos/saudi-riyal-en.svg'
      : './assets/images/logos/saudi-riyal.svg';
  }

  private readonly toastr = inject(ToastrService);

  constructor(
    private route: ActivatedRoute,
    private router: Router,
    private unitsService: UnitsService,
    private translate: TranslateService,
    private dialog: MatDialog
  ) {
    this.currentLang = this.translate.currentLang || 'ar';
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => { this.currentLang = event.lang; });
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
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
    this.loadDeposit();
    this.unitsService.getUnitBasicData(this.unitId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: data => {
          const lang = this.translate.currentLang || 'ar';
          this.pageBreadcrumbTrail.set([
            { label: data.title ?? '', translate: false, route: ['/', lang, 'd3', 'unit-review', this.buildingId, this.unitId] }
          ]);
        },
        // Breadcrumb only — the deposit request drives the not-found state.
        error: () => {}
      });
  }

  loadDeposit(): void {
    this.isLoading = true;
    this.loadState = 'loaded';
    this.unitsService.getUnitDeposit(this.unitId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => { this.deposit = data; this.isLoading = false; },
        error: (err) => {
          this.deposit   = null;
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
        titleKey:   isApprove ? 'd3.unitReview.confirm.depositApproveTitle'   : 'd3.unitReview.confirm.depositRejectTitle',
        messageKey: isApprove ? 'd3.unitReview.confirm.depositApproveMessage' : 'd3.unitReview.confirm.depositRejectMessage',
        confirmKey: isApprove ? 'd3.unitReview.confirm.approveAction'         : 'd3.unitReview.confirm.rejectAction',
        tone: isApprove ? 'approve' : 'reject'
      }
    });

    dialogRef.afterClosed().subscribe(confirmed => {
      if (!confirmed || this.isSubmitting) return;
      this.submittingDecision = decision;
      const apiDecision = isApprove ? 'Approved' : 'Rejected';
      const rejectionReason = isApprove ? null : (this.rejectionNote.trim() || null);
      this.unitsService.reviewUnitDeposit(this.unitId, apiDecision, rejectionReason)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: () => {
            if (this.buildingId) {
              this.unitsService.setReviewDecision(this.buildingId, this.unitId, 'deposit', decision);
            }
            this.toastr.success(sectionDecisionMessage(this.translate, 'deposit', isApprove));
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

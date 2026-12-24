import { Component, DestroyRef, EventEmitter, Input, OnInit, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TablerIconsModule } from 'angular-tabler-icons';
import { FormsModule } from '@angular/forms';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { MatDialog } from '@angular/material/dialog';
import { BuildingReviewService } from '../../../services/building-review.service';
import { FORBIDDEN_ACTION_KEY } from '../../../utils/api-error.util';
import { isForbiddenError } from '../../../utils/transport-error.util';
import { REVIEW_REJECTION_REASON_MAX, reviewTextTooLongMessage } from '../../../interfaces/review-text-limits.model';
import {
  PropertyTermCondition,
  TermsReviewPayload,
  TermsReviewResponse
} from '../../../interfaces/building-card.model';
import { ReviewConfirmDialogComponent } from '../review-confirm-dialog/review-confirm-dialog.component';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ReviewEmptyStateComponent } from 'src/app/components/dashboard3/review-empty-state/review-empty-state.component';
import { AdditionalConditionsReviewComponent } from 'src/app/components/dashboard3/additional-conditions-review/additional-conditions-review.component';
import { AdminAdditionalCondition } from '../../../interfaces/additional-condition.model';
import { formatTimeOfDay } from 'src/app/utils/date-format.util';

interface Rule {
  id: number;
  title: string;
  icon: string;
  /** The host picked this rule, so it applies to the building (not "allowed"). BUG-4808 */
  applied: boolean;
}

@Component({
  selector: 'app-review-terms',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, FormsModule, TranslateModule, ReviewEmptyStateComponent, AdditionalConditionsReviewComponent],
  templateUrl: './review-terms.component.html',
  styleUrl: './review-terms.component.scss'
})
export class ReviewTermsComponent implements OnInit {
  @Input() propertyId = '';
  @Input() readOnly = false;
  // Additional conditions are decided one by one and can arrive after the Terms
  // section (or the whole building) is already approved, so they don't follow
  // `readOnly` — only a hard lock (e.g. a banned building) disables them.
  @Input() conditionsReadOnly = false;
  @Output() back = new EventEmitter<void>();
  @Output() approve = new EventEmitter<TermsReviewResponse>();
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

  isLoading = false;
  isSubmitting = false;
  // Raw TimeSpan values from the API ("15:00:00"); the getters below format them.
  private rawCheckInTime: string | null = null;
  private rawCheckOutTime: string | null = null;
  private rawEarlyCheckInFrom: string | null = null;
  earlyCheckIn = false;
  rejectionReason = '';
  readonly reasonMax = REVIEW_REJECTION_REASON_MAX;
  generalRules: Rule[] = [];
  customRules: string[] = [];
  additionalConditions: AdminAdditionalCondition[] = [];

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get appliedRulesCount(): number {
    return this.generalRules.filter(r => r.applied).length;
  }

  get checkInTime(): string {
    return formatTimeOfDay(this.rawCheckInTime, this.translate.currentLang) ?? '-';
  }

  get checkOutTime(): string {
    return formatTimeOfDay(this.rawCheckOutTime, this.translate.currentLang) ?? '-';
  }

  get earlyCheckInFrom(): string | null {
    return formatTimeOfDay(this.rawEarlyCheckInFrom, this.translate.currentLang);
  }

  ngOnInit(): void {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.loadTerms());

    this.loadTerms();
  }

  reloadTerms(): void {
    this.loadTerms();
  }

  private loadTerms(): void {
    if (!this.propertyId) return;

    this.isLoading = true;
    this.buildingService.getPropertyTerms(this.propertyId).subscribe({
      next: (data) => {
        this.isLoading = false;
        this.rawCheckInTime = data.checkInTime;
        this.rawCheckOutTime = data.checkOutTime;
        this.earlyCheckIn = data.isEarlyCheckInAllowed;
        this.rawEarlyCheckInFrom = data.earlyCheckInFrom;
        this.rejectionReason = data.rejectionReason ?? '';
        this.generalRules = data.conditions.map(condition => this.mapCondition(condition));
        this.customRules = data.customRules.map(rule => rule.description);
        this.additionalConditions = data.additionalConditions ?? [];
      },
      error: (err) => {
        this.isLoading = false;
        // BUG-3836: a 403 says "no permission to view", not a generic failure.
        this.toastr.error(this.translate.instant(isForbiddenError(err) ? 'd3.state.forbiddenDesc' : 'd3.toast.errorOp'));
      }
    });
  }

  confirmDecision(decision: 1 | 2): void {
    if (!this.propertyId || this.isSubmitting) return;

    const reason = this.rejectionReason.trim();
    if (decision === 2 && !reason) {
      this.toastr.warning(this.translate.instant('d3.buildReview.terms.rejectionReasonRequired'));
      return;
    }

    const dialogRef = this.dialog.open(ReviewConfirmDialogComponent, {
      width: '440px',
      maxWidth: '92vw',
      panelClass: 'review-confirm-panel',
      data: {
        titleKey: decision === 2
          ? 'd3.buildReview.confirm.termsRejectTitle'
          : 'd3.buildReview.confirm.termsApproveTitle',
        messageKey: decision === 2
          ? 'd3.buildReview.confirm.termsRejectMessage'
          : 'd3.buildReview.confirm.termsApproveMessage',
        confirmKey: decision === 2
          ? 'd3.buildReview.confirm.rejectAction'
          : 'd3.buildReview.confirm.approveAction',
        tone: decision === 2 ? 'reject' : 'approve'
      }
    });

    dialogRef.afterClosed().subscribe(confirmed => {
      if (confirmed) this.submitDecision(decision, reason);
    });
  }

  private submitDecision(decision: 1 | 2, reason: string): void {
    const payload: TermsReviewPayload = {
      decision: decision === 2 ? 'Rejected' : 'Approved',
      rejectionReason: decision === 2 ? reason : null
    };

    this.isSubmitting = true;
    this.buildingService.submitTermsReview(this.propertyId, payload).subscribe({
      next: (response) => {
        this.isSubmitting = false;
        const messageKey = response.decision === 'Rejected'
          ? 'd3.buildReview.terms.rejectSuccess'
          : 'd3.buildReview.terms.approveSuccess';
        this.toastr.success(this.translate.instant(messageKey));
        this.approve.emit(response);
      },
      error: (err) => {
        this.isSubmitting = false;
        const errorCode = err?.error?.code ?? err?.error?.errorCode;
        const messageKey = errorCode === 'REJECTION_REASON_REQUIRED'
          ? 'd3.buildReview.terms.rejectionReasonRequired'
          : isForbiddenError(err) ? FORBIDDEN_ACTION_KEY // BUG-3836
          : 'd3.toast.errorOp';
        this.toastr.error(reviewTextTooLongMessage(errorCode, this.translate) ?? this.translate.instant(messageKey));
      }
    });
  }

  private mapCondition(condition: PropertyTermCondition): Rule {
    return {
      id: condition.id,
      title: condition.name,
      icon: this.getConditionIcon(condition.conditionKey),
      applied: condition.isSelected
    };
  }

  private getConditionIcon(conditionKey: string): string {
    const key = conditionKey.toLowerCase();
    if (key.includes('smok')) return 'ban';
    if (key.includes('pet')) return 'dog';
    if (key.includes('part') || key.includes('event')) return 'music';
    if (key.includes('child')) return 'baby-carriage';
    if (key.includes('camera') || key.includes('photo')) return 'camera-off';
    return 'checklist';
  }
}

import { Component, DestroyRef, inject, OnDestroy, OnInit } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MatDialog } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { ReviewConfirmDialogComponent } from '../../../../build-review/review-confirm-dialog/review-confirm-dialog.component';
import { UnitReviewDecision, UnitsService } from '../../../../../services/units.service';
import { PermissionService } from '../../../../../services/permission.service';
import { REVIEW_PERMISSION } from 'src/app/guards/page-access';
import {
  CancelPolicyRule,
  CancelPolicySet,
  CancelPolicyWarningCode,
  UnitCancellationPolicyResponse,
} from '../../../../../interfaces/unit-card.model';
import { PageBreadcrumbTrailService } from '../../../../../services/page-breadcrumb-trail.service';
import { ReviewEmptyStateComponent } from 'src/app/components/dashboard3/review-empty-state/review-empty-state.component';
import { UnitLoadStateComponent } from 'src/app/components/dashboard3/unit-load-state/unit-load-state.component';
import { classifyLoadError, extractApiErrorMessage } from '../../../../../utils/api-error.util';
import { REVIEW_REJECTION_REASON_MAX } from '../../../../../interfaces/review-text-limits.model';
import { ToastrService } from 'ngx-toastr';
import { sectionDecisionMessage } from '../../section-decision-message';
import { AppAmountPipe } from 'src/app/pipes/app-amount.pipe';
import { UnitReviewStepperComponent } from '../unit-review-stepper/unit-review-stepper.component';

interface PeriodView {
  windowKey: string;
  windowParams: Record<string, number>;
  refundPercentage: number | null;
  isFallback: boolean;
}

interface RuleView {
  ruleType: CancelPolicyRule['ruleType'];
  name: string;
  priority: number;
  isFlexible: boolean;
  isPercentage: boolean;
  refundPercentage: number | null;
  refundFixedAmount: number | null;
  requiresNote: boolean;
  reasons: string[];
  periods: PeriodView[];
}

interface SetView {
  name: string;
  rules: RuleView[];
}

@Component({
  selector: 'app-cancel-policy-review',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, AppPluralPipe, MaterialModule, ReviewEmptyStateComponent, UnitLoadStateComponent, AppAmountPipe, UnitReviewStepperComponent],
  templateUrl: './cancel-policy-review.component.html',
  styleUrls: ['./cancel-policy-review.component.scss', '../../unit-section-shell.scss', '../../unit-sections-layout.scss']
})
export class CancelPolicyReviewComponent implements OnInit, OnDestroy {
  private readonly destroyRef = inject(DestroyRef);
  private readonly pageBreadcrumbTrail = inject(PageBreadcrumbTrailService);

  buildingId = '';
  unitId = '';
  rejectionNote = '';
  /** BUG-3848: column limit of the section rejection reason this field is sent as. */
  readonly reasonMax = REVIEW_REJECTION_REASON_MAX;
  policy: UnitCancellationPolicyResponse | null = null;
  isLoading = false;
  loadError = false;
  // The unit doesn't exist (404 / malformed id) — the page body and its buttons stay hidden.
  notFound = false;
  /** The policy read was refused with a 403 (BUG-3836). */
  forbidden = false;
  isReadOnly = false;
  /** BUG-5311: the decision in flight; locks both buttons so a second click can't send a duplicate. */
  submittingDecision: UnitReviewDecision | null = null;
  get isSubmitting(): boolean { return this.submittingDecision != null; }
  private perms = inject(PermissionService);
  currentLang = 'ar';

  /** Display-ready models, rebuilt on load and on language change. */
  viewSet: SetView | null = null;
  viewBaseline: SetView | null = null;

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
      .subscribe(event => {
        this.currentLang = event.lang;
        // The endpoint returns server-localized text (reason labels, rule names),
        // so re-fetch on every language switch to keep it in sync with the UI.
        if (this.unitId) this.loadPolicy(false);
      });
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get currencyIconSrc(): string {
    return this.currentLang === 'en'
      ? './assets/images/logos/saudi-riyal-en.svg'
      : './assets/images/logos/saudi-riyal.svg';
  }

  /** True while the host has an edit awaiting the admin's decision. */
  get isPendingUpdate(): boolean {
    return this.policy?.decision === 'PendingUpdate' && !!this.policy?.pending;
  }

  get hasPolicy(): boolean {
    return !!this.viewSet;
  }

  /** Deduplicated advisory warnings — never block approval. */
  get warnings(): CancelPolicyWarningCode[] {
    return [...new Set(this.policy?.warnings ?? [])];
  }

  warningKey(code: CancelPolicyWarningCode): string {
    return `d3.unitReview.cancelPolicyView.warnings.${code}`;
  }

  ruleTypeKey(ruleType: CancelPolicyRule['ruleType']): string {
    const map: Record<CancelPolicyRule['ruleType'], string> = {
      FullRefund: 'd3.unitReview.cancelPolicyView.ruleType.fullRefund',
      Flexible: 'd3.unitReview.cancelPolicyView.ruleType.flexible',
      NonRefundable: 'd3.unitReview.cancelPolicyView.ruleType.nonRefundable',
    };
    return map[ruleType];
  }

  retry(): void {
    this.loadPolicy(true);
  }

  // ── Layout helpers (display only) ──
  /** Selected rule tab per policy set (current vs pending can differ). */
  private readonly ruleTab = new WeakMap<SetView, number>();

  ruleIdx(set: SetView): number {
    const i = this.ruleTab.get(set) ?? 0;
    return i < set.rules.length ? i : 0;
  }

  pickRule(set: SetView, i: number): void {
    this.ruleTab.set(set, i);
  }

  /** Highest refund % any rule can give; null when only fixed amounts exist. */
  maxRefund(set: SetView): number | null {
    const values = set.rules.flatMap(r =>
      r.isFlexible ? r.periods.map(p => p.refundPercentage ?? 0)
        : r.isPercentage ? [r.refundPercentage ?? 0]
        : r.ruleType === 'NonRefundable' ? [0] : []);
    return values.length ? Math.max(...values) : null;
  }

  reasonsCount(set: SetView): number {
    return new Set(set.rules.flatMap(r => r.reasons)).size;
  }

  periodTone(pct: number | null): string {
    const v = pct ?? 0;
    return v >= 75 ? 'is-ok' : v > 0 ? 'is-warn' : 'is-bad';
  }

  /** Every rule carries a refund value (a %, an amount, or periods). */
  get rulesComplete(): boolean {
    return (this.viewSet?.rules ?? []).every(r =>
      r.ruleType === 'NonRefundable'
      || (r.isFlexible ? r.periods.length > 0 : r.isPercentage ? r.refundPercentage != null : r.refundFixedAmount != null));
  }

  ngOnInit(): void {
    this.buildingId = this.route.snapshot.paramMap.get('buildingId') ?? '';
    this.unitId     = this.route.snapshot.paramMap.get('unitId')     ?? '';
    this.isReadOnly = this.route.snapshot.queryParamMap.get('mode') === 'view'
      // BUG-2739: no section decision for an admin who can't write units.
      || !this.perms.has(REVIEW_PERMISSION.unit);

    if (!this.unitId) {
      this.notFound = true;
      return;
    }
    this.loadPolicy(true);
    this.unitsService.getUnitBasicData(this.unitId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: data => {
          const lang = this.translate.currentLang || 'ar';
          this.pageBreadcrumbTrail.set([
            { label: data.title ?? '', translate: false, route: ['/', lang, 'd3', 'unit-review', this.buildingId, this.unitId] }
          ]);
        },
        // Breadcrumb only — the policy request drives the not-found state.
        error: () => {}
      });
  }

  ngOnDestroy(): void {
    this.pageBreadcrumbTrail.clear();
  }

  /** Fetches the policy for the current unit in the active language. */
  private loadPolicy(showSpinner: boolean): void {
    if (!this.unitId) return;
    this.loadError = false;
    this.notFound = false;
    this.forbidden = false;
    if (showSpinner) this.isLoading = true;
    this.unitsService.getUnitCancellationPolicy(this.unitId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (data) => {
          this.policy = data;
          this.rebuildViews();
          this.isLoading = false;
        },
        error: (err) => {
          // A missing unit gets the shared "unit not found" state instead of a retry box —
          // retrying can't bring it back.
          const failure = classifyLoadError(err);
          if (failure === 'notFound') {
            this.policy   = null;
            this.notFound = true;
          } else if (failure === 'forbidden') {
            // BUG-3836: no permission — said plainly, without a retry that can't help.
            this.policy    = null;
            this.forbidden = true;
          } else {
            this.loadError = true;
          }
          this.isLoading = false;
        }
      });
  }

  private rebuildViews(): void {
    const reviewSet = this.policy?.pending ?? this.policy?.current ?? null;
    this.viewSet = this.buildSet(reviewSet);
    this.viewBaseline = this.isPendingUpdate ? this.buildSet(this.policy?.current ?? null) : null;
  }

  private buildSet(set: CancelPolicySet | null): SetView | null {
    if (!set) return null;
    return {
      name: this.localized(set.nameAr, set.nameEn),
      rules: [...(set.rules ?? [])]
        .sort((a, b) => a.priority - b.priority)
        .map(r => ({
          ruleType: r.ruleType,
          name: this.localized(r.nameAr, r.nameEn),
          priority: r.priority,
          isFlexible: r.ruleType === 'Flexible',
          isPercentage: r.refundCalculationType === 'Percentage',
          refundPercentage: r.refundPercentage,
          refundFixedAmount: r.refundFixedAmount,
          requiresNote: r.requiresNote,
          reasons: r.reasons ?? [],
          periods: this.buildPeriods(r),
        })),
    };
  }

  /** Sorts a Flexible rule's periods by order and prepares a display-ready window label. */
  private buildPeriods(rule: CancelPolicyRule): PeriodView[] {
    return [...(rule.periods ?? [])]
      .sort((a, b) => a.order - b.order)
      .map(p => {
        const min = p.minimumHoursBeforeCheckIn;
        const max = p.maximumHoursBeforeCheckIn;
        let windowKey: string;
        let windowParams: Record<string, number> = {};
        if (min != null && max != null) {
          windowKey = 'd3.unitReview.cancelPolicyView.periodWindow.between';
          windowParams = { min, max };
        } else if (min != null) {
          windowKey = 'd3.unitReview.cancelPolicyView.periodWindow.after';
          windowParams = { min };
        } else if (max != null) {
          windowKey = 'd3.unitReview.cancelPolicyView.periodWindow.before';
          windowParams = { max };
        } else {
          windowKey = 'd3.unitReview.cancelPolicyView.periodWindow.any';
        }
        return { windowKey, windowParams, refundPercentage: p.refundPercentage, isFallback: p.isFallback };
      });
  }

  private localized(ar: string, en: string): string {
    return this.currentLang === 'en' ? (en || ar) : (ar || en);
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
        titleKey:   isApprove ? 'd3.unitReview.confirm.cancelPolicyApproveTitle'   : 'd3.unitReview.confirm.cancelPolicyRejectTitle',
        messageKey: isApprove ? 'd3.unitReview.confirm.cancelPolicyApproveMessage' : 'd3.unitReview.confirm.cancelPolicyRejectMessage',
        confirmKey: isApprove ? 'd3.unitReview.confirm.approveAction'              : 'd3.unitReview.confirm.rejectAction',
        tone: isApprove ? 'approve' : 'reject'
      }
    });

    dialogRef.afterClosed().subscribe(confirmed => {
      if (!confirmed || this.isSubmitting) return;
      this.submittingDecision = decision;
      const apiDecision = isApprove ? 'Approved' : 'Rejected';
      const rejectionReason = isApprove ? null : (this.rejectionNote.trim() || null);
      this.unitsService.reviewUnitCancellationPolicy(this.unitId, apiDecision, rejectionReason)
        .pipe(takeUntilDestroyed(this.destroyRef))
        .subscribe({
          next: () => {
            if (this.buildingId) {
              this.unitsService.setReviewDecision(this.buildingId, this.unitId, 'cancelPolicy', decision);
            }
            this.toastr.success(sectionDecisionMessage(this.translate, 'cancelPolicy', isApprove));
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

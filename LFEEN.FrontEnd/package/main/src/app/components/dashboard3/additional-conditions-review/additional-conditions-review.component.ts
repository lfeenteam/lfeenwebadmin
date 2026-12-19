import { Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { animate, style, transition, trigger } from '@angular/animations';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MatDialog } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { ReviewConfirmDialogComponent } from 'src/app/pages/dashboards/dashboard3/pages-d3/build-review/review-confirm-dialog/review-confirm-dialog.component';
import { AdditionalConditionsService } from 'src/app/pages/dashboards/dashboard3/services/additional-conditions.service';
import { LoginService } from 'src/app/pages/dashboards/dashboard3/services/login/login.service';
import {
  ADDITIONAL_CONDITION_REASON_MAX,
  AdditionalConditionDecisionItem,
  AdditionalConditionScope,
  AdminAdditionalCondition
} from 'src/app/pages/dashboards/dashboard3/interfaces/additional-condition.model';

// Per-condition review of host-written additional conditions (doc section 8.1).
// Used inside the account / property terms / unit terms review screens, and by the
// pending-review list page (showTarget) where rows belong to different targets.
// Deciding a condition here never touches the Terms section's own decision.
import { AppDatePipe } from 'src/app/pipes/app-date.pipe';

// The permission each level's review endpoint requires (doc section 8.1). Without it
// the conditions are shown read-only — the API answers 403 to a decision (BUG-2739).
const REVIEW_PERMISSION: Record<AdditionalConditionScope, string> = {
  account:  'accounts.review',
  property: 'properties.review',
  unit:     'units.review'
};

/** One piece of a word diff between the approved text and the host's edit. */
export interface ConditionDiffPart {
  text: string;
  kind: 'same' | 'ins' | 'del';
}

/** Conditions of one owner (account / property / unit) in the grouped layout. */
export interface ConditionGroup {
  key: string;
  name: string;
  first: AdminAdditionalCondition;
  items: AdminAdditionalCondition[];
  pending: number;
}

// Word-level diff (LCS over words and the spaces between them).
function diffWords(before: string, after: string): ConditionDiffPart[] {
  const a = before.split(/(\s+)/).filter(Boolean);
  const b = after.split(/(\s+)/).filter(Boolean);
  const n = a.length, m = b.length;
  const lcs = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      lcs[i][j] = a[i] === b[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
    }
  }
  const parts: ConditionDiffPart[] = [];
  const push = (text: string, kind: ConditionDiffPart['kind']) => {
    // Spaces join the run around them so a changed phrase reads as one mark.
    const k = text.trim() ? kind : (parts[parts.length - 1]?.kind ?? 'same');
    const last = parts[parts.length - 1];
    if (last && last.kind === k) last.text += text; else parts.push({ text, kind: k });
  };
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { push(a[i], 'same'); i++; j++; }
    else if (lcs[i + 1][j] >= lcs[i][j + 1]) { push(a[i], 'del'); i++; }
    else { push(b[j], 'ins'); j++; }
  }
  while (i < n) push(a[i++], 'del');
  while (j < m) push(b[j++], 'ins');
  return parts;
}

@Component({
  selector: 'app-additional-conditions-review',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslateModule, AppPluralPipe, TablerIconsModule, AppDatePipe],
  templateUrl: './additional-conditions-review.component.html',
  styleUrls: ['./additional-conditions-review.component.scss', './additional-conditions-grouped.scss'],
  animations: [
    // Grouped layout: a decided row folds away instead of vanishing.
    trigger('acLeave', [
      transition(':leave', [
        style({ height: '*', opacity: 1, overflow: 'hidden' }),
        animate('320ms cubic-bezier(0.22, 1, 0.36, 1)', style({ height: 0, opacity: 0, paddingTop: 0, paddingBottom: 0, transform: 'translateX(-16px)' }))
      ])
    ])
  ]
})
export class AdditionalConditionsReviewComponent {
  @Input({ required: true }) scope!: AdditionalConditionScope;
  // The id the page already uses for this level's endpoints (e.g. /terms). When
  // omitted, each condition's own accountId/propertyId/unitId is used instead.
  @Input() targetId: string | number | null = null;
  @Input() conditions: AdminAdditionalCondition[] = [];
  @Input() readOnly = false;
  @Input() showHeader = true;
  @Input() showTarget = false;
  /** 'grouped' (pending list page): rows grouped by owner, both languages, word diff for edits. */
  @Input() layout: 'list' | 'grouped' = 'list';

  @Output() conditionsChange = new EventEmitter<AdminAdditionalCondition[]>();
  @Output() decided = new EventEmitter<AdminAdditionalCondition>();
  @Output() reloadRequested = new EventEmitter<void>();
  @Output() openTarget = new EventEmitter<AdminAdditionalCondition>();

  private service = inject(AdditionalConditionsService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private dialog = inject(MatDialog);
  private login = inject(LoginService);

  readonly reasonMax = ADDITIONAL_CONDITION_REASON_MAX;
  rejectingId: number | null = null;
  reasons: Record<number, string> = {};
  submittingIds = new Set<number>();
  isBulkSubmitting = false;

  get dir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  private get isAr(): boolean {
    return this.translate.currentLang !== 'en';
  }

  get pendingConditions(): AdminAdditionalCondition[] {
    return this.conditions.filter(c => this.isPending(c));
  }

  /** Whether this admin may decide conditions of this level at all. */
  get canReview(): boolean {
    const required = REVIEW_PERMISSION[this.scope];
    return !!required && this.login.permissions().some(p => p.toLowerCase() === required);
  }

  private get canDecide(): boolean {
    return !this.readOnly && this.canReview;
  }

  // Bulk approval only makes sense when every row shares one target endpoint.
  get canApproveAll(): boolean {
    return this.canDecide && !this.showTarget && this.pendingConditions.length > 1;
  }

  isPending(c: AdminAdditionalCondition): boolean {
    return c.decision === 'Pending' || c.decision === 'PendingUpdate';
  }

  // PendingUpdate: show the approved text guests still see next to the new edit.
  hasPendingEdit(c: AdminAdditionalCondition): boolean {
    return c.decision === 'PendingUpdate'
      && !!(c.approvedTitle || c.approvedTitleAr || c.approvedTitleEn);
  }

  canApprove(c: AdminAdditionalCondition): boolean {
    return this.canDecide && this.isPending(c);
  }

  // Rejecting an already-approved condition hides it from guests (doc section 1).
  canReject(c: AdminAdditionalCondition): boolean {
    return this.canDecide && c.decision !== 'Rejected';
  }

  isBusy(c: AdminAdditionalCondition): boolean {
    return this.isBulkSubmitting || this.submittingIds.has(c.id);
  }

  statusClass(c: AdminAdditionalCondition): string {
    switch (c.decision) {
      case 'Approved':      return 'approved';
      case 'Rejected':      return 'rejected';
      case 'PendingUpdate': return 'update';
      default:              return 'pending';
    }
  }

  title(c: AdminAdditionalCondition, approved = false): string | null {
    return approved
      ? this.localized(c.approvedTitleAr, c.approvedTitleEn, c.approvedTitle)
      : this.localized(c.titleAr, c.titleEn, c.title);
  }

  description(c: AdminAdditionalCondition, approved = false): string | null {
    return approved
      ? this.localized(c.approvedDescriptionAr, c.approvedDescriptionEn, c.approvedDescription)
      : this.localized(c.descriptionAr, c.descriptionEn, c.description);
  }

  // Text in the UI language only; falls back to the other language while the
  // backend translation hasn't filled it in yet.
  private localized(ar: string | null, en: string | null, fallback: string | null): string | null {
    return (this.isAr ? ar : en) || fallback || (this.isAr ? en : ar) || null;
  }

  targetName(c: AdminAdditionalCondition): string {
    return [c.accountName, c.propertyName, c.unitName].filter(Boolean).join(' · ') || '—';
  }

  // ── Grouped layout helpers (display only; decisions reuse approve/reject/submit) ──

  /** Rows grouped by the owner whose endpoint decides them, in list order. */
  get groups(): ConditionGroup[] {
    const map = new Map<string, ConditionGroup>();
    for (const c of this.conditions) {
      const key = String(this.resolveTarget(c) ?? `row-${c.id}`);
      let g = map.get(key);
      if (!g) {
        g = { key, name: this.targetName(c), first: c, items: [], pending: 0 };
        map.set(key, g);
      }
      g.items.push(c);
      if (this.isPending(c)) g.pending++;
    }
    return [...map.values()];
  }

  initials(name: string): string {
    return name.replace(/[^\p{L}\s]/gu, '').trim().split(/\s+/).slice(0, 2).map(w => w[0] ?? '').join('');
  }

  /** The text in the other language, shown under the main one (null when missing or identical). */
  otherTitle(c: AdminAdditionalCondition): string | null {
    const other = this.isAr ? c.titleEn : c.titleAr;
    return other && other !== this.title(c) ? other : null;
  }

  otherDescription(c: AdminAdditionalCondition): string | null {
    const other = this.isAr ? c.descriptionEn : c.descriptionAr;
    return other && other !== this.description(c) ? other : null;
  }

  /** True when the host wrote only one language. */
  missingOtherLanguage(c: AdminAdditionalCondition): boolean {
    return !!(c.titleAr || c.titleEn) && !(c.titleAr && c.titleEn);
  }

  get otherLangTag(): string {
    return this.isAr ? 'EN' : 'ع';
  }

  get otherDir(): 'rtl' | 'ltr' {
    return this.isAr ? 'ltr' : 'rtl';
  }

  private diffCache = new Map<string, ConditionDiffPart[]>();

  /** Edit vs the approved text guests see now, word by word. */
  diff(c: AdminAdditionalCondition, field: 'title' | 'description'): ConditionDiffPart[] {
    const key = `${c.id}|${c.updatedAt}|${field}|${this.isAr}`;
    let parts = this.diffCache.get(key);
    if (!parts) {
      const before = (field === 'title' ? this.title(c, true) : this.description(c, true)) ?? '';
      const after = (field === 'title' ? this.title(c) : this.description(c)) ?? '';
      parts = diffWords(before, after);
      this.diffCache.set(key, parts);
    }
    return parts;
  }

  canApproveGroup(g: ConditionGroup): boolean {
    return this.canDecide && g.pending > 1;
  }

  approveGroup(g: ConditionGroup): void {
    if (!this.canApproveGroup(g) || this.isBulkSubmitting) return;
    const pending = g.items.filter(c => this.isPending(c));
    const items = pending.map<AdditionalConditionDecisionItem>(c => ({ id: c.id, decision: 'Approved', updatedAt: c.updatedAt }));
    this.confirm('approveAll', () => this.submit(items, this.resolveTarget(pending[0]), 'approveAllSuccess', true));
  }

  /** Row fold-away runs only right after a decision, not when the whole list is replaced. */
  animateLeave = false;

  startReject(c: AdminAdditionalCondition): void {
    if (!this.canReject(c)) return;
    this.rejectingId = c.id;
    this.reasons[c.id] = this.reasons[c.id] ?? '';
  }

  cancelReject(): void {
    this.rejectingId = null;
  }

  approve(c: AdminAdditionalCondition): void {
    if (!this.canApprove(c) || this.isBusy(c)) return;
    this.confirm('approve', () =>
      this.submit([{ id: c.id, decision: 'Approved', updatedAt: c.updatedAt }], this.resolveTarget(c), 'approveSuccess')
    );
  }

  reject(c: AdminAdditionalCondition): void {
    if (!this.canReject(c) || this.isBusy(c)) return;
    const reason = (this.reasons[c.id] ?? '').trim();
    if (!reason) {
      this.toastr.warning(this.translate.instant('d3.additionalConditions.errors.reasonRequired'));
      return;
    }
    this.confirm('reject', () =>
      this.submit(
        [{ id: c.id, decision: 'Rejected', rejectionReason: reason, updatedAt: c.updatedAt }],
        this.resolveTarget(c),
        'rejectSuccess'
      )
    );
  }

  approveAll(): void {
    if (!this.canApproveAll || this.isBulkSubmitting) return;
    const items = this.pendingConditions.map<AdditionalConditionDecisionItem>(c => ({
      id: c.id, decision: 'Approved', updatedAt: c.updatedAt
    }));
    this.confirm('approveAll', () =>
      this.submit(items, this.resolveTarget(this.pendingConditions[0]), 'approveAllSuccess', true)
    );
  }

  private resolveTarget(c: AdminAdditionalCondition): string | number | null {
    if (this.targetId !== null && this.targetId !== '') return this.targetId;
    switch (this.scope) {
      case 'account':  return c.accountId;
      case 'property': return c.propertyId;
      default:         return c.unitId;
    }
  }

  private confirm(kind: 'approve' | 'reject' | 'approveAll', onConfirmed: () => void): void {
    const ref = this.dialog.open(ReviewConfirmDialogComponent, {
      width: '440px',
      maxWidth: '92vw',
      panelClass: 'review-confirm-panel',
      data: {
        titleKey:   `d3.additionalConditions.confirm.${kind}Title`,
        messageKey: `d3.additionalConditions.confirm.${kind}Message`,
        confirmKey: kind === 'reject' ? 'd3.buildReview.confirm.rejectAction' : 'd3.buildReview.confirm.approveAction',
        tone:       kind === 'reject' ? 'reject' : 'approve'
      }
    });
    ref.afterClosed().subscribe(confirmed => {
      if (confirmed) onConfirmed();
    });
  }

  private submit(
    items: AdditionalConditionDecisionItem[],
    targetId: string | number | null,
    successKey: string,
    bulk = false
  ): void {
    if (targetId === null || targetId === undefined || targetId === '') {
      this.toastr.error(this.translate.instant('d3.toast.errorOp'));
      return;
    }
    if (bulk) this.isBulkSubmitting = true;
    items.forEach(i => this.submittingIds.add(i.id));

    this.service.review(this.scope, targetId, items).subscribe({
      next: (updated) => {
        this.finish(items, bulk);
        this.applyResult(items, updated);
        this.rejectingId = null;
        this.toastr.success(this.translate.instant(`d3.additionalConditions.toast.${successKey}`));
      },
      error: (err) => {
        this.finish(items, bulk);
        this.handleError(err);
      }
    });
  }

  private finish(items: AdditionalConditionDecisionItem[], bulk: boolean): void {
    if (bulk) this.isBulkSubmitting = false;
    items.forEach(i => this.submittingIds.delete(i.id));
  }

  // The response is the level's list after the decision; merge it by id so rows of
  // other targets (pending list page) stay untouched. If it comes back empty, reflect
  // the decision locally instead of leaving stale buttons on screen.
  private applyResult(items: AdditionalConditionDecisionItem[], updated: AdminAdditionalCondition[]): void {
    const byId = new Map(updated.map(c => [c.id, c]));
    const decidedIds = new Set(items.map(i => i.id));
    const next = this.conditions.map(c => {
      if (byId.has(c.id)) return byId.get(c.id)!;
      if (!decidedIds.has(c.id)) return c;
      const item = items.find(i => i.id === c.id)!;
      return {
        ...c,
        decision: item.decision,
        rejectionReason: item.decision === 'Rejected' ? item.rejectionReason ?? null : null,
        reviewedAt: new Date().toISOString()
      };
    });
    this.conditions = next;
    this.animateLeave = true;
    setTimeout(() => (this.animateLeave = false), 600);
    this.conditionsChange.emit(next);
    next.filter(c => decidedIds.has(c.id)).forEach(c => this.decided.emit(c));
  }

  private handleError(err: any): void {
    const code: string | undefined = err?.error?.code ?? err?.error?.errorCode;
    const keyByCode: Record<string, string> = {
      CONDITION_CHANGED:              'd3.additionalConditions.errors.changed',
      REJECTION_REASON_REQUIRED:      'd3.additionalConditions.errors.reasonRequired',
      CONDITION_TARGET_MISMATCH:      'd3.additionalConditions.errors.targetMismatch',
      DUPLICATE_CONDITION:            'd3.additionalConditions.errors.duplicate',
      NOT_FOUND:                      'd3.additionalConditions.errors.notFound',
      ADDITIONAL_CONDITION_NOT_FOUND: 'd3.additionalConditions.errors.notFound'
    };
    let key = (code && keyByCode[code]) || 'd3.toast.errorOp';
    if (!code && err?.status === 403) key = 'd3.additionalConditions.errors.forbidden';
    this.toastr.error(this.translate.instant(key));

    // The list on screen no longer matches the server — reload it so the reviewer
    // decides on the text that's actually there.
    if (code === 'CONDITION_CHANGED' || code === 'CONDITION_TARGET_MISMATCH'
      || code === 'NOT_FOUND' || code === 'ADDITIONAL_CONDITION_NOT_FOUND') {
      this.reloadRequested.emit();
    }
  }
}

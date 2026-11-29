import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { BookingService } from '../../services/booking.service';
import {
  REVIEW_TARGET_FIELD_LABEL_KEY,
  ReviewReportItem,
  isReviewReportGone,
  reviewReportErrorMessage,
} from '../../interfaces/review-report.model';

/** 'approved' on success; 'gone' when the reports were already actioned elsewhere. */
export type ApproveReviewDialogResult = 'approved' | 'gone';

interface CommentToken {
  text: string;
  /** The token with surrounding punctuation stripped — what a click picks. */
  word: string;
  /** `word` normalized for matching ('' for whitespace/punctuation-only tokens). */
  norm: string;
}

/** Why the typed word can't be blocked, or null when it can. */
export type BlockedWordError = 'tooShort' | 'notInComment';

/** Minimum normalized length (spaces excluded) — Arabic has two-letter offensive words. */
export const MIN_BLOCKED_WORD_LENGTH = 2;

// Leading/trailing punctuation (Latin + Arabic) dropped when a word is clicked.
const EDGE_PUNCTUATION = /^[\s.,!?;:"'()[\]{}«»…\-–—،؛؟]+|[\s.,!?;:"'()[\]{}«»…\-–—،؛؟]+$/g;
// Arabic diacritics (tashkeel, superscript alef) and tatweel — ignored when matching.
const ARABIC_MARKS = /[\u0610-\u061A\u064B-\u065F\u0670\u06D6-\u06ED\u0640]/g;
// أ إ آ ٱ → ا
const ALEF_FORMS = /[\u0623\u0625\u0622\u0671]/g;

/** Case-, diacritic- and alef-form-insensitive form of one word, for matching only. */
function normalizeWord(word: string): string {
  return word
    .replace(EDGE_PUNCTUATION, '')
    .normalize('NFKC')
    .replace(ARABIC_MARKS, '')
    .replace(ALEF_FORMS, 'ا')
    .toLowerCase();
}

function normalizePhrase(phrase: string): string[] {
  return phrase.split(/\s+/).map(normalizeWord).filter(Boolean);
}

@Component({
  selector: 'app-approve-review-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MaterialModule, TablerIconsModule, TranslateModule],
  templateUrl: './approve-review-dialog.component.html',
  styleUrl: './approve-review-dialog.component.scss'
})
export class ApproveReviewDialogComponent {
  public dialogRef = inject(MatDialogRef<ApproveReviewDialogComponent, ApproveReviewDialogResult>);
  public data = inject<ReviewReportItem>(MAT_DIALOG_DATA);
  private translate = inject(TranslateService);
  private bookingService = inject(BookingService);
  private toastr = inject(ToastrService);

  readonly targetLabelKey = REVIEW_TARGET_FIELD_LABEL_KEY[this.data.targetField];

  // Whitespace kept as its own tokens so the comment renders with its original spacing.
  readonly tokens: CommentToken[] = (this.data.commentText ?? '')
    .split(/(\s+)/)
    .filter(t => t.length)
    .map(text => {
      const word = text.replace(EDGE_PUNCTUATION, '');
      return { text, word, norm: word ? normalizeWord(word) : '' };
    });

  /** Indices (into `tokens`) of the tokens that carry a word, in comment order. */
  private readonly wordTokenIndices = this.tokens
    .map((t, i) => (t.norm ? i : -1))
    .filter(i => i >= 0);

  readonly minLength = MIN_BLOCKED_WORD_LENGTH;

  private _blockedWord = '';
  /** Token indices the typed phrase matches, recomputed only when the input changes. */
  private matchedTokens = new Set<number>();
  private _blockedWordError: BlockedWordError | null = null;

  /** Validation message the API returned for the typed word; cleared once it's edited. */
  serverError: string | null = null;
  submitting = false;

  get blockedWord(): string {
    return this._blockedWord;
  }

  set blockedWord(value: string) {
    this._blockedWord = value ?? '';
    this.serverError = null;
    this.validate();
  }

  /** Null while the input is empty — the disabled button says enough then. */
  get blockedWordError(): BlockedWordError | null {
    return this._blockedWordError;
  }

  get canConfirm(): boolean {
    return !this.submitting && !!this._blockedWord.trim() && !this._blockedWordError;
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  pick(token: CommentToken): void {
    if (!token.word || this.submitting) return;
    this.blockedWord = token.word;
  }

  isPicked(index: number): boolean {
    return this.matchedTokens.has(index);
  }

  /**
   * The phrase must be one or more whole, consecutive words of the comment, so a lone
   * letter or a word the comment doesn't contain can't reach the blocklist.
   */
  private validate(): void {
    this.matchedTokens = new Set();
    this._blockedWordError = null;

    const phrase = normalizePhrase(this._blockedWord);
    if (!phrase.length) return;

    if (phrase.join('').length < MIN_BLOCKED_WORD_LENGTH) {
      this._blockedWordError = 'tooShort';
      return;
    }

    const indices = this.wordTokenIndices;
    for (let start = 0; start + phrase.length <= indices.length; start++) {
      if (phrase.every((w, k) => this.tokens[indices[start + k]].norm === w)) {
        for (let k = 0; k < phrase.length; k++) this.matchedTokens.add(indices[start + k]);
      }
    }
    if (!this.matchedTokens.size) this._blockedWordError = 'notInComment';
  }

  confirm(): void {
    if (!this.canConfirm) return;
    const word = this._blockedWord.trim().replace(/\s+/g, ' ');
    this.submitting = true;
    this.bookingService
      .approveReviewReport(this.data.bookingReviewId, this.data.targetField, word)
      .subscribe({
        next: () => {
          this.toastr.success(this.translate.instant('d3.bookings.reviewReports.toast.approved'));
          this.dialogRef.close('approved');
        },
        error: (err: HttpErrorResponse) => {
          this.submitting = false;
          if (isReviewReportGone(err)) {
            this.toastr.info(this.translate.instant('d3.bookings.reviewReports.toast.alreadyHandled'));
            this.dialogRef.close('gone');
            return;
          }
          const message = reviewReportErrorMessage(err);
          // A 400 is the API rejecting the word itself — say so under the field.
          if (err.status === 400 && message) {
            this.serverError = message;
            return;
          }
          this.toastr.error(message ?? this.translate.instant('d3.toast.errorOp'));
        },
      });
  }
}

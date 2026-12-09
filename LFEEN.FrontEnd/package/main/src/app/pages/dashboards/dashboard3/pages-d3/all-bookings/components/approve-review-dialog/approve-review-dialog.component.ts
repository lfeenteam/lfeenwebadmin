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
  BLOCKED_WORD_ERROR_BY_CODE,
  BlockedWordError,
  MIN_BLOCKED_WORD_LENGTH,
  REVIEW_TARGET_FIELD_LABEL_KEY,
  ReviewReportItem,
  isReviewReportGone,
  normalizeReviewChar,
  normalizeReviewText,
  reviewReportErrorCode,
  reviewReportErrorMessage,
} from '../../interfaces/review-report.model';

/** 'approved' on success; 'gone' when the reports were already actioned elsewhere. */
export type ApproveReviewDialogResult = 'approved' | 'gone';

interface CommentToken {
  text: string;
  /** The token with surrounding punctuation stripped — what a click picks. */
  word: string;
  /** `word` normalized like the API ('' for whitespace/punctuation-only tokens). */
  norm: string;
}

// Leading/trailing punctuation (Latin + Arabic) dropped when a word is clicked.
const EDGE_PUNCTUATION = /^[\s.,!?;:"'()[\]{}«»…\-–—،؛؟]+|[\s.,!?;:"'()[\]{}«»…\-–—،؛؟]+$/g;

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
  readonly minLength = MIN_BLOCKED_WORD_LENGTH;

  // Whitespace kept as its own tokens so the comment renders with its original spacing.
  readonly tokens: CommentToken[] = (this.data.commentText ?? '')
    .split(/(\s+)/)
    .filter(t => t.length)
    .map(text => {
      const word = text.replace(EDGE_PUNCTUATION, '');
      return { text, word, norm: normalizeReviewText(word) };
    });

  /**
   * The comment normalized exactly as the API does, plus the token each of its characters came
   * from — so a substring match (what the API checks) can be highlighted on the comment's words.
   */
  private readonly comment = this.tokens.reduce(
    (acc, token, index) => {
      for (let i = 0; i < token.text.length; i++) {
        const ch = normalizeReviewChar(token.text[i]);
        if (!ch) continue;
        acc.text += ch;
        acc.owner.push(index);
      }
      return acc;
    },
    { text: '', owner: [] as number[] },
  );

  private _blockedWord = '';
  /** Token indices the typed word matches, recomputed only when the input changes. */
  private matchedTokens = new Set<number>();
  private _blockedWordError: BlockedWordError | null = null;

  /** Translated reason the API rejected the typed word; cleared once it's edited. */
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
   * Mirrors the API's approve check — normalized length ≥ MIN_BLOCKED_WORD_LENGTH and a normalized
   * substring of the comment — so the button never enables for a word the API will refuse.
   */
  private validate(): void {
    this.matchedTokens = new Set();
    this._blockedWordError = null;
    if (!this._blockedWord.trim()) return;

    const phrase = normalizeReviewText(this._blockedWord);
    if (phrase.length < MIN_BLOCKED_WORD_LENGTH) {
      this._blockedWordError = 'tooShort';
      return;
    }

    for (let at = this.comment.text.indexOf(phrase); at >= 0; at = this.comment.text.indexOf(phrase, at + 1)) {
      for (let k = at; k < at + phrase.length; k++) this.matchedTokens.add(this.comment.owner[k]);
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
          // The API refused the word itself — say why under the field, in the admin's language.
          const wordError = BLOCKED_WORD_ERROR_BY_CODE[reviewReportErrorCode(err) ?? ''];
          if (wordError) {
            this.serverError = this.translate.instant(
              `d3.bookings.reviewReports.approveDialog.errors.${wordError}`,
              { min: this.minLength },
            );
            return;
          }
          const message = reviewReportErrorMessage(err);
          // Proxy-level validation ({ errors: [...] }) carries no errorCode — still the field's fault.
          if (err.status === 400 && message) {
            this.serverError = message;
            return;
          }
          this.toastr.error(message ?? this.translate.instant('d3.toast.errorOp'));
        },
      });
  }
}

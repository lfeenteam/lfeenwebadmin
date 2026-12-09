import { Component, DestroyRef, Input, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { MatDialog } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subscription, filter, switchMap } from 'rxjs';
import { MaterialModule } from 'src/app/material.module';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { formatApiDateLocal } from 'src/app/utils/date-format.util';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { relativeTime } from '../../../notifications/notification-presentation';
import {
  OfferConfirmDialogComponent,
  OfferConfirmDialogData,
} from '../../../platform-offers/components/offer-confirm-dialog/offer-confirm-dialog.component';
import { BookingService } from '../../services/booking.service';
import {
  BlockedWordItem,
  isReviewReportGone,
  normalizeReviewText,
  reviewReportErrorMessage,
} from '../../interfaces/review-report.model';

interface BlockedWordRow {
  item: BlockedWordItem;
  /** Normalized like the API, so the search ignores diacritics, letter forms and separators. */
  norm: string;
}

/**
 * BUG-2718: the review blocklist — every word blocked from the reported-reviews queue, with a way
 * to unblock one that was added by mistake (it would otherwise reject sound reviews forever).
 */
@Component({
  selector: 'app-blocked-words',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, MaterialModule, DashboardLoadingComponent, AppPluralPipe],
  // The confirm dialog is opened imperatively via MatDialog, so it is not listed in `imports`.
  templateUrl: './blocked-words.component.html',
  styleUrl: './blocked-words.component.scss'
})
export class BlockedWordsComponent implements OnInit {
  /** Bookings.Update — without it the list is read-only. */
  @Input() canModerate = false;

  private bookingService = inject(BookingService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private dialog = inject(MatDialog);
  private destroyRef = inject(DestroyRef);

  rows: BlockedWordRow[] = [];
  loading = false;
  loadError = false;
  forbidden = false;
  /** Rows with an unblock request in flight. */
  busyIds = new Set<number>();

  private _search = '';
  private searchNorm = '';
  filteredRows: BlockedWordRow[] = [];

  private loadSub?: Subscription;

  get search(): string {
    return this._search;
  }

  set search(value: string) {
    this._search = value ?? '';
    this.searchNorm = normalizeReviewText(this._search);
    this.applyFilter();
  }

  get currentLang(): string {
    return this.translate.currentLang || this.translate.defaultLang || 'ar';
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loadSub?.unsubscribe();
    this.loading = true;
    this.loadError = false;
    this.forbidden = false;
    this.loadSub = this.bookingService.getBlockedWords()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: items => {
          // Already newest-first from the API — keep that order.
          this.rows = items.map(item => ({ item, norm: normalizeReviewText(item.word) }));
          this.loading = false;
          this.applyFilter();
        },
        error: (err: HttpErrorResponse) => {
          this.rows = [];
          this.loading = false;
          this.forbidden = err?.status === 403;
          this.loadError = !this.forbidden;
          this.applyFilter();
        },
      });
  }

  openUnblock(row: BlockedWordRow): void {
    const id = row.item.id;
    if (!this.canModerate || this.busyIds.has(id)) return;
    this.dialog.open<OfferConfirmDialogComponent, OfferConfirmDialogData, boolean>(OfferConfirmDialogComponent, {
      width: '440px',
      maxWidth: '95vw',
      data: {
        title: 'd3.bookings.blockedWords.unblockDialog.title',
        // Already translated — the dialog's translate pipe returns a non-key string unchanged.
        message: this.translate.instant('d3.bookings.blockedWords.unblockDialog.message', { word: row.item.word }),
        confirmLabel: 'd3.bookings.blockedWords.actions.unblock',
        icon: 'lock-open',
        tone: 'warning',
      },
    })
      .afterClosed()
      .pipe(
        filter(Boolean),
        switchMap(() => {
          this.busyIds.add(id);
          return this.bookingService.unblockWord(id);
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe({
        next: () => {
          this.busyIds.delete(id);
          this.toastr.success(this.translate.instant('d3.bookings.blockedWords.toast.unblocked', { word: row.item.word }));
          this.removeRow(id);
        },
        error: (err: HttpErrorResponse) => {
          this.busyIds.delete(id);
          // BOOKING_REVIEW_BLOCKED_WORD_NOT_FOUND: someone else already unblocked it.
          if (isReviewReportGone(err)) {
            this.toastr.info(this.translate.instant('d3.bookings.blockedWords.toast.alreadyUnblocked'));
            this.removeRow(id);
            return;
          }
          this.toastr.error(reviewReportErrorMessage(err) ?? this.translate.instant('d3.toast.errorOp'));
        },
      });
  }

  clearSearch(): void {
    this.search = '';
  }

  // ── Display helpers ────────────────────────────────────────────────────────
  fmtRelative(iso: string | null | undefined): string {
    return iso ? relativeTime(iso, this.currentLang) : '—';
  }

  fmtDate(iso: string | null | undefined): string {
    return formatApiDateLocal(iso, this.currentLang, true) ?? '—';
  }

  // ── Internals ──────────────────────────────────────────────────────────────
  private applyFilter(): void {
    const q = this.searchNorm;
    this.filteredRows = q ? this.rows.filter(r => r.norm.includes(q)) : this.rows;
  }

  private removeRow(id: number): void {
    this.rows = this.rows.filter(r => r.item.id !== id);
    this.applyFilter();
  }
}

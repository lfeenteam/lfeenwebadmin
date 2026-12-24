import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MatSelect } from '@angular/material/select';
import { ToastrService } from 'ngx-toastr';
import { Subject, catchError, debounceTime, distinctUntilChanged, map, of, switchMap } from 'rxjs';
import { BookingService } from '../../services/booking.service';
import { BookingUnitOption, CHANGE_UNIT_REASON_MAX_LENGTH, ChangeBookingUnitResult, PublishedUnitsPage } from '../../interfaces/booking.model';
import { formatSarAmount } from 'src/app/utils/locale-format.util';
import { clampSearch, cleanSearchQuery } from 'src/app/pages/dashboards/dashboard3/utils/search-text.util';
import { PagedListState, PagedQuery } from 'src/app/pages/dashboards/dashboard3/utils/paged-list-state';
import { guardDialogDismiss } from 'src/app/utils/guard-dialog-dismiss.util';

/** Units per request — the API caps a page at 100 (BUG-4205). */
export const CHANGE_UNIT_PAGE_SIZE = 50;

export interface ChangeUnitDialogData {
  bookingId: string;
  bookingNumber: string;
  currentUnitId: number | null;
  propertyId: number | null;
}

const ERR = 'd3.bookings.changeUnitDialog.errors.';

/**
 * errorCodes POST bookings/{id}/change-unit returns (BUG-3894).
 * `unit`: the chosen unit can't take this booking, so the message is shown inline
 * and the admin picks another one. `reason`: the reason is the problem, so the message
 * is shown under the reason field and the dialog stays open. `booking`: the booking
 * itself can't be moved any more, so no other unit would help; a toast is shown and
 * the list is refreshed. Any other code falls back to the generic error toast.
 */
export const CHANGE_UNIT_ERRORS: Record<string, { key: string; scope: 'unit' | 'reason' | 'booking' }> = {
  CONFLICT:                           { key: ERR + 'conflict',           scope: 'unit' },
  UNIT_NOT_AVAILABLE:                 { key: ERR + 'unitNotAvailable',   scope: 'unit' },
  BOOKING_ADULT_CAPACITY_EXCEEDED:    { key: ERR + 'adultCapacity',      scope: 'unit' },
  BOOKING_CHILDREN_CAPACITY_EXCEEDED: { key: ERR + 'childrenCapacity',   scope: 'unit' },
  UNIT_LOCKED:                        { key: ERR + 'unitLocked',         scope: 'unit' },
  SAME_UNIT:                          { key: ERR + 'sameUnit',           scope: 'unit' },
  LISTING_BANNED:                     { key: 'd3.listingBan.errors.targetUnitBanned', scope: 'unit' },
  FORBIDDEN:                          { key: ERR + 'forbidden',          scope: 'unit' },
  NOT_FOUND:                          { key: ERR + 'notFound',           scope: 'unit' },
  // BUG-4521: refused before the unit is touched or anyone is notified.
  CHANGE_UNIT_REASON_TOO_LONG:        { key: ERR + 'reasonTooLong',      scope: 'reason' },
  BOOKING_ALREADY_CHECKED_IN:         { key: ERR + 'alreadyCheckedIn',   scope: 'booking' },
  BOOKING_NOT_CHANGEABLE:             { key: ERR + 'notChangeable',      scope: 'booking' },
};

@Component({
  selector: 'app-change-unit-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MaterialModule, TablerIconsModule, TranslateModule],
  templateUrl: './change-unit-dialog.component.html',
  styleUrl: './change-unit-dialog.component.scss'
})
export class ChangeUnitDialogComponent implements OnInit {
  public dialogRef = inject(MatDialogRef<ChangeUnitDialogComponent>);
  public data = inject<ChangeUnitDialogData>(MAT_DIALOG_DATA);
  private translate = inject(TranslateService);
  private bookingService = inject(BookingService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  /**
   * BUG-4205: units are searched on the server a page at a time — one request can't hold
   * every unit of a large hotel (the API caps a page at 100). Which page to ask for, and
   * what happens after a failed one, is decided by the shared PagedListState.
   */
  readonly unitPaging = new PagedListState<BookingUnitOption>();
  /** The text in the picker's search box. */
  unitSearchText = '';
  selectedUnitId: number | null = null;
  /** The picked unit, kept so its option and name survive a later search that doesn't return it. */
  private selectedUnit: BookingUnitOption | null = null;
  private unitSearch$ = new Subject<string>();
  private unitLoad$ = new Subject<PagedQuery>();
  private unitPanelScroll?: { el: HTMLElement; fn: () => void };
  reason = '';
  /** BUG-4521: the API refuses a longer reason (CHANGE_UNIT_REASON_TOO_LONG). */
  readonly maxReasonLength = CHANGE_UNIT_REASON_MAX_LENGTH;
  /** Error shown under the reason field (translated with `max`). */
  reasonErrorKey: string | null = null;
  submitting = false;
  /** The booking has no property, so no unit can be offered safely. */
  missingProperty = false;
  /** Set once the change succeeded — the dialog switches to the price summary. */
  result: ChangeBookingUnitResult | null = null;
  /** Error shown inside the dialog so the admin can pick another unit. */
  errorKey: string | null = null;

  constructor() {
    // Esc / backdrop ask first when a unit / reason was entered (BUG-4246). Ignored mid-request,
    // and on the price summary after a change, which must not be dismissed by accident.
    guardDialogDismiss({
      dialogRef: this.dialogRef,
      isDirty: () => this.selectedUnitId != null || !!this.reason.trim(),
      isBusy: () => this.submitting || !!this.result,
      close: () => this.close(),
    });
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  /** Units found by the current search (all pages that arrived), without the booking's own unit. */
  get units(): BookingUnitOption[] { return this.unitPaging.items; }
  get loadingUnits(): boolean { return this.unitPaging.loading; }
  /** The last page request failed; only «retry» continues. */
  get unitsFailed(): boolean { return this.unitPaging.failed; }
  /** More pages of the current search wait on the server. */
  get unitsHasMore(): boolean { return this.unitPaging.hasMore; }

  get selectedUnitName(): string {
    return this.selectedUnit?.name ?? this.units.find(u => u.id === this.selectedUnitId)?.name ?? '';
  }

  /**
   * Options of the picker: the picked unit first when the current results don't hold it
   * (mat-select needs an option to show its value), then the results.
   */
  get unitOptions(): BookingUnitOption[] {
    const picked = this.selectedUnit;
    if (!picked || this.units.some(u => u.id === picked.id)) return this.units;
    return [picked, ...this.units];
  }

  /** Counted after trimming, like the API. */
  get reasonLength(): number {
    return this.reason.trim().length;
  }

  get reasonTooLong(): boolean {
    return this.reasonLength > this.maxReasonLength;
  }

  onReasonChange(): void {
    this.reasonErrorKey = null;
  }

  /** The backend sent the repricing fields (older backends answer without them). */
  get hasPricing(): boolean {
    return this.result?.priceDifference != null;
  }

  ngOnInit(): void {
    const propertyId = this.data.propertyId;
    // Never fall back to every published unit — a booking can only move within its own property
    if (propertyId == null) {
      this.missingProperty = true;
      return;
    }

    this.unitSearch$
      .pipe(
        debounceTime(350),
        map(s => cleanSearchQuery(clampSearch(s))),
        distinctUntilChanged(),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(search => this.unitLoad$.next(this.unitPaging.first(search)));

    this.unitLoad$
      .pipe(
        // A newer search or page cancels the one in flight, so stale results never land.
        switchMap(q => {
          this.unitPaging.begin(q);
          return this.bookingService
            .searchPublishedUnits({ propertyId, search: q.search, page: q.page, pageSize: CHANGE_UNIT_PAGE_SIZE })
            .pipe(
              map((r): PublishedUnitsPage | null => r),
              catchError(() => of(null)),
              map(r => ({ q, r })),
            );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(({ q, r }) => {
        if (!r) {
          this.unitPaging.fail(q);
          return;
        }
        // Also filter client-side: a booking only moves within its own property, never onto its own unit.
        const items = r.items.filter(u => u.propertyId === propertyId && u.id !== this.data.currentUnitId);
        this.unitPaging.succeed(q, { items, hasMore: r.hasMore, totalCount: r.totalCount });
      });

    this.unitLoad$.next(this.unitPaging.first(''));
  }

  onUnitChange(): void {
    this.errorKey = null;
    this.selectedUnit = this.unitOptions.find(u => u.id === this.selectedUnitId) ?? null;
  }

  unitSearchChanged(value: string): void {
    this.unitSearchText = value;
    this.unitSearch$.next(value);
  }

  /** Scroll / «more»: the page after the last one that arrived — never while loading or after a failure. */
  loadMoreUnits(e?: Event): void {
    e?.stopPropagation();
    const q = this.unitPaging.next();
    if (q) this.unitLoad$.next(q);
  }

  /** Asks again for the very page that failed. */
  retryUnits(e?: Event): void {
    e?.stopPropagation();
    this.unitLoad$.next(this.unitPaging.retry());
  }

  /**
   * On open: focus the search box and load the next page when the list is scrolled near
   * its end. The panel lives in an overlay, so the listener is added by hand.
   */
  unitPickerToggled(open: boolean, select: MatSelect, input: HTMLInputElement): void {
    const panelEl = this.unitPanelScroll?.el;
    this.unitPanelScroll?.el.removeEventListener('scroll', this.unitPanelScroll.fn);
    this.unitPanelScroll = undefined;
    if (!open) {
      // Focus sat in the search box inside the overlay; put it back on the select unless it moved on.
      const active = document.activeElement;
      if (!active || active === document.body || !active.isConnected || panelEl?.contains(active)) select.focus();
      return;
    }
    setTimeout(() => input.focus());
    const el = select.panel?.nativeElement as HTMLElement | undefined;
    if (!el) return;
    const fn = () => {
      if (el.scrollTop + el.clientHeight >= el.scrollHeight - 48) this.loadMoreUnits();
    };
    el.addEventListener('scroll', fn, { passive: true });
    this.unitPanelScroll = { el, fn };
  }

  /** Keys the search box hands on to mat-select (its panel listens for keydown). */
  private static readonly PICKER_KEYS = new Set(['ArrowDown', 'ArrowUp', 'PageDown', 'PageUp', 'Enter', 'Escape', 'Tab']);

  /**
   * Arrows/Page keys move the active unit, Enter picks it, Escape and Tab close the panel —
   * all handled by mat-select. Text keys (and Space, since unit names contain spaces) stay
   * in the search box so they don't trigger mat-select's type-ahead.
   */
  unitSearchKeydown(e: KeyboardEvent, input: HTMLInputElement): void {
    if (ChangeUnitDialogComponent.PICKER_KEYS.has(e.key)) return;
    if (e.key === ' ' && !input.value) return;
    e.stopPropagation();
  }

  confirm(): void {
    if (this.selectedUnitId == null || this.submitting || this.missingProperty) return;
    // Never send a reason the API refuses: the change must not start at all (BUG-4521).
    if (this.reasonTooLong) {
      this.reasonErrorKey = ERR + 'reasonTooLong';
      return;
    }
    this.submitting = true;
    this.errorKey = null;
    this.reasonErrorKey = null;
    this.bookingService
      .changeBookingUnit(this.data.bookingId, this.selectedUnitId, this.reason.trim())
      .subscribe({
        next: res => {
          this.submitting = false;
          this.toastr.success(this.translate.instant('d3.bookings.changeUnitDialog.result.toast'));
          if (res) {
            // Keep the dialog open so the admin sees the new price; it must not be dismissed by accident.
            this.result = res;
            this.dialogRef.disableClose = true;
          } else {
            this.dialogRef.close(true);
          }
        },
        error: (err) => {
          this.submitting = false;
          const code = err?.error?.errorCode;
          const known = typeof code === 'string' && Object.prototype.hasOwnProperty.call(CHANGE_UNIT_ERRORS, code)
            ? CHANGE_UNIT_ERRORS[code]
            : null;
          if (!known) {
            this.toastr.error(this.translate.instant('d3.toast.errorOp'));
            return;
          }
          if (known.scope === 'unit') {
            // Shown inline next to the picker — the admin needs to choose a different unit.
            this.errorKey = known.key;
            return;
          }
          if (known.scope === 'reason') {
            // Shown under the reason field — the admin shortens it and confirms again.
            this.reasonErrorKey = known.key;
            return;
          }
          // The booking can no longer be moved: say why and refresh the list so its real state shows.
          this.toastr.error(this.translate.instant(known.key));
          this.dialogRef.close(true);
        },
      });
  }

  /** After a change the list must refresh however the dialog is closed. */
  close(): void {
    this.dialogRef.close(this.result ? true : undefined);
  }

  fmtMoney(value: number | null | undefined): string {
    if (value == null) return '—';
    // Two decimals, like the bookings list and the finance tab (BUG-4404, BUG-4499).
    return `${formatSarAmount(Math.abs(value), this.translate.currentLang)} ${this.currencyLabel}`;
  }

  get currencyLabel(): string {
    const code = this.result?.currencyCode;
    return !code || code.toUpperCase() === 'SAR' ? this.translate.instant('d3.banRefunds.currencySar') : code;
  }

  get diffClass(): 'up' | 'down' | 'same' {
    const d = this.result?.priceDifference ?? 0;
    return d > 0 ? 'up' : d < 0 ? 'down' : 'same';
  }
}

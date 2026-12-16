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
import { BookingUnitOption, ChangeBookingUnitResult, PublishedUnitsPage } from '../../interfaces/booking.model';
import { appLocale } from 'src/app/utils/locale-format.util';
import { clampSearch, cleanSearchQuery } from 'src/app/pages/dashboards/dashboard3/utils/search-text.util';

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
 * and the admin picks another one. `booking`: the booking itself can't be moved any
 * more, so no other unit would help; a toast is shown and the list is refreshed.
 * Any other code falls back to the generic error toast.
 */
export const CHANGE_UNIT_ERRORS: Record<string, { key: string; scope: 'unit' | 'booking' }> = {
  CONFLICT:                           { key: ERR + 'conflict',           scope: 'unit' },
  UNIT_NOT_AVAILABLE:                 { key: ERR + 'unitNotAvailable',   scope: 'unit' },
  BOOKING_ADULT_CAPACITY_EXCEEDED:    { key: ERR + 'adultCapacity',      scope: 'unit' },
  BOOKING_CHILDREN_CAPACITY_EXCEEDED: { key: ERR + 'childrenCapacity',   scope: 'unit' },
  UNIT_LOCKED:                        { key: ERR + 'unitLocked',         scope: 'unit' },
  SAME_UNIT:                          { key: ERR + 'sameUnit',           scope: 'unit' },
  LISTING_BANNED:                     { key: 'd3.listingBan.errors.targetUnitBanned', scope: 'unit' },
  FORBIDDEN:                          { key: ERR + 'forbidden',          scope: 'unit' },
  NOT_FOUND:                          { key: ERR + 'notFound',           scope: 'unit' },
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
   * Units found by the current search (all pages loaded so far), without the booking's
   * own unit. BUG-4205: searched on the server a page at a time — one request can't hold
   * every unit of a large hotel (the API caps a page at 100).
   */
  units: BookingUnitOption[] = [];
  loadingUnits = true;
  /** The last page request failed; the panel offers a retry. */
  unitsFailed = false;
  /** More pages of the current search wait on the server. */
  unitsHasMore = false;
  /** The text in the picker's search box. */
  unitSearchText = '';
  selectedUnitId: number | null = null;
  /** The picked unit, kept so its option and name survive a later search that doesn't return it. */
  private selectedUnit: BookingUnitOption | null = null;
  /** The search the shown units belong to (load-more continues it). */
  private unitQuery = { search: '', page: 1 };
  private unitSearch$ = new Subject<string>();
  private unitLoad$ = new Subject<{ search: string; page: number }>();
  private unitPanelScroll?: { el: HTMLElement; fn: () => void };
  reason = '';
  submitting = false;
  /** The booking has no property, so no unit can be offered safely. */
  missingProperty = false;
  /** Set once the change succeeded — the dialog switches to the price summary. */
  result: ChangeBookingUnitResult | null = null;
  /** Error shown inside the dialog so the admin can pick another unit. */
  errorKey: string | null = null;

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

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

  /** The backend sent the repricing fields (older backends answer without them). */
  get hasPricing(): boolean {
    return this.result?.priceDifference != null;
  }

  ngOnInit(): void {
    const propertyId = this.data.propertyId;
    // Never fall back to every published unit — a booking can only move within its own property
    if (propertyId == null) {
      this.missingProperty = true;
      this.loadingUnits = false;
      return;
    }

    this.unitSearch$
      .pipe(
        debounceTime(350),
        map(s => cleanSearchQuery(clampSearch(s))),
        distinctUntilChanged(),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(search => this.unitLoad$.next({ search, page: 1 }));

    this.unitLoad$
      .pipe(
        // A newer search or page cancels the one in flight, so stale results never land.
        switchMap(q => {
          this.unitQuery = q;
          this.loadingUnits = true;
          this.unitsFailed = false;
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
        this.loadingUnits = false;
        if (!r) {
          this.unitsFailed = true;
          if (q.page === 1) {
            this.units = [];
            this.unitsHasMore = false;
          }
          return;
        }
        // Also filter client-side: a booking only moves within its own property, never onto its own unit.
        const fresh = r.items.filter(u => u.propertyId === propertyId && u.id !== this.data.currentUnitId);
        if (q.page === 1) {
          this.units = fresh;
        } else {
          const seen = new Set(this.units.map(u => u.id));
          this.units = [...this.units, ...fresh.filter(u => !seen.has(u.id))];
        }
        this.unitsHasMore = r.hasMore;
      });

    this.unitLoad$.next({ search: '', page: 1 });
  }

  onUnitChange(): void {
    this.errorKey = null;
    this.selectedUnit = this.unitOptions.find(u => u.id === this.selectedUnitId) ?? null;
  }

  unitSearchChanged(value: string): void {
    this.unitSearchText = value;
    this.unitSearch$.next(value);
  }

  loadMoreUnits(e?: Event): void {
    e?.stopPropagation();
    if (this.loadingUnits || !this.unitsHasMore) return;
    this.unitLoad$.next({ ...this.unitQuery, page: this.unitQuery.page + 1 });
  }

  retryUnits(e?: Event): void {
    e?.stopPropagation();
    this.unitLoad$.next({ ...this.unitQuery });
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
    this.submitting = true;
    this.errorKey = null;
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
    const amount = Math.abs(value).toLocaleString(appLocale(this.translate.currentLang), {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    });
    return `${amount} ${this.currencyLabel}`;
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

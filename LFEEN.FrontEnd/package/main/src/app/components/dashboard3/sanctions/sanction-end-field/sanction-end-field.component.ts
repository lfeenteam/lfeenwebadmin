import { Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatMenuModule } from '@angular/material/menu';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { SingleDateCalendarComponent } from 'src/app/pages/dashboards/dashboard3/pages-d3/all-bookings/components/single-date-calendar/single-date-calendar.component';
import { TimeSelectComponent } from 'src/app/pages/dashboards/dashboard3/pages-d3/platform-offers/components/time-select/time-select.component';
import { SANCTION_MAX_DAYS, riyadhLocalToUtcIso, utcToRiyadhLocal } from 'src/app/pages/dashboards/dashboard3/interfaces/sanction.model';
import { riyadhDate } from '../sanction-ui.util';
import { FieldErrorDirective } from 'src/app/pages/dashboards/dashboard3/directives/field-error.directive';

const PRESET_DAYS = [1, 3, 7, 14, 30];
const QUARTER_HOUR_MS = 900_000;

/**
 * End of a suspension, in Riyadh time — the same date pill + calendar + time popover as
 * Bookings and Platform Offers (app-single-date-calendar / app-time-select), plus quick durations.
 * Value in / out: "YYYY-MM-DDTHH:mm" (Riyadh wall clock), '' when empty.
 */
@Component({
  selector: 'app-sanction-end-field',
  standalone: true,
  imports: [CommonModule, MatMenuModule, TablerIconsModule, TranslateModule, SingleDateCalendarComponent, TimeSelectComponent, FieldErrorDirective],
  templateUrl: './sanction-end-field.component.html',
  styleUrl: './sanction-end-field.component.scss',
})
export class SanctionEndFieldComponent {
  private translate = inject(TranslateService);

  @Input() value = '';
  @Input() disabled = false;
  @Input() invalid = false;
  @Input() inputId = 'sx-ends';
  /** id of the parent's message for `invalid`; ties it to the date button for screen readers (BUG-4210). */
  @Input() errorId = '';
  @Output() valueChange = new EventEmitter<string>();

  readonly presets = PRESET_DAYS;

  get lang(): string {
    return this.translate.currentLang === 'en' ? 'en' : 'ar';
  }

  /** Today and today + 365 days in Riyadh, as 'YYYY-MM-DD' for the calendar. */
  get minDate(): string {
    return utcToRiyadhLocal(new Date()).slice(0, 10);
  }

  get maxDate(): string {
    return utcToRiyadhLocal(new Date(Date.now() + SANCTION_MAX_DAYS * 86_400_000)).slice(0, 10);
  }

  get datePart(): string | null {
    return this.value ? this.value.slice(0, 10) : null;
  }

  get timePart(): string | null {
    return this.value ? this.value.slice(11, 16) : null;
  }

  get label(): string {
    const iso = riyadhLocalToUtcIso(this.value);
    return iso ? riyadhDate(iso, this.lang, true) : '';
  }

  /** Now in Riyadh rounded up to the next quarter hour: the time a fresh pick starts with. */
  private defaultTime(): string {
    return utcToRiyadhLocal(new Date(Math.ceil(Date.now() / QUARTER_HOUR_MS) * QUARTER_HOUR_MS)).slice(11, 16);
  }

  /**
   * Now + `days`, with the time rounded DOWN to the quarter hour, so the suspension never runs
   * longer than the duration picked (rounding up made "1 day" 24h + minutes — BUG-4101).
   * Stays fixed within a quarter hour, so isPresetActive keeps the chosen chip highlighted.
   */
  presetValue(days: number): string {
    return utcToRiyadhLocal(new Date(Math.floor(Date.now() / QUARTER_HOUR_MS) * QUARTER_HOUR_MS + days * 86_400_000));
  }

  private emit(v: string): void {
    this.value = v;
    this.valueChange.emit(v);
  }

  setDate(day: string): void {
    this.emit(`${day}T${this.timePart ?? this.defaultTime()}`);
  }

  setTime(time: string): void {
    // A time picked before a day lands on today.
    this.emit(`${this.datePart ?? this.minDate}T${time}`);
  }

  preset(days: number): void {
    this.emit(this.presetValue(days));
  }

  isPresetActive(days: number): boolean {
    return !!this.value && this.value === this.presetValue(days);
  }

  clear(event: Event): void {
    event.stopPropagation();
    this.emit('');
  }
}

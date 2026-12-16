import {
  AfterViewInit, Component, ElementRef, EventEmitter, Injector, Input, OnChanges, OnDestroy, Output,
  Renderer2, SimpleChanges, afterNextRender, inject,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { MAT_MENU_PANEL } from '@angular/material/menu';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { appLocale } from 'src/app/utils/locale-format.util';

/** Elements Tab can land on inside the popover (the calendar plus any sibling such as app-time-select). */
const TABBABLE = 'button, [href], input, select, textarea, [tabindex]';

interface CalendarDay {
  date: Date;
  inCurrentMonth: boolean;
  isToday: boolean;
  isSelected: boolean;
  /** Before `minDate` or after `maxDate` — shown greyed out and not selectable. */
  isBlocked: boolean;
}

const YEARS_PER_PAGE = 12;

@Component({
  selector: 'app-single-date-calendar',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule],
  templateUrl: './single-date-calendar.component.html',
  styleUrl: './single-date-calendar.component.scss'
})
export class SingleDateCalendarComponent implements OnChanges, AfterViewInit, OnDestroy {
  @Input() value: string | null = null;
  /** Optional 'YYYY-MM-DD' lower bound; earlier days, months and years can't be picked. */
  @Input() minDate: string | null = null;
  /** Optional 'YYYY-MM-DD' upper bound; later days, months and years can't be picked. */
  @Input() maxDate: string | null = null;
  @Output() dateSelected = new EventEmitter<string>();

  private translate = inject(TranslateService);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);
  private renderer = inject(Renderer2);
  /** The mat-menu this calendar is rendered in (every current usage), or null when used inline. */
  private menu = inject(MAT_MENU_PANEL, { optional: true });
  private removePanelKeydown?: () => void;

  viewMonth = this.startOfMonth(new Date());
  selected: Date | null = null;
  /** The day that holds the grid's single Tab stop (roving tabindex) and that the arrow keys move from. */
  activeDate = this.stripTime(new Date());

  /** 'days' is the normal calendar grid. Clicking the header drills up to
   *  'months' (pick a month within a year) and then 'years' (pick a year
   *  itself), so a far-off date doesn't need clicking the month arrow dozens
   *  of times. */
  view: 'days' | 'months' | 'years' = 'days';
  private yearRangeStart = this.startOfYearPage(this.viewMonth.getFullYear());

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['value']) {
      this.selected = this.value ? this.parseIsoDate(this.value) : null;
      this.viewMonth = this.startOfMonth(this.selected ?? new Date());
      this.activeDate = this.stripTime(this.selected ?? new Date());
      this.view = 'days';
      this.yearRangeStart = this.startOfYearPage(this.viewMonth.getFullYear());
    }
  }

  /**
   * Inside a mat-menu the calendar owns the keyboard: mat-menu only manages
   * mat-menu-item children, so without this focus stays on the trigger, Tab
   * closes the menu and Esc reaches the dialog behind it (BUG-4212).
   * matMenuContent re-creates the calendar on every open, so this runs per open.
   */
  ngAfterViewInit(): void {
    if (!this.menu) return;
    const host = this.host.nativeElement;
    // The menu's content box also holds siblings like app-time-select, so Tab cycles through them too.
    const container = (host.closest('.mat-mdc-menu-content') as HTMLElement | null) ?? host;
    this.removePanelKeydown = this.renderer.listen(container, 'keydown', (e: KeyboardEvent) => this.onPanelKeydown(e, container));
    afterNextRender(() => this.focusActiveDay(), { injector: this.injector });
  }

  ngOnDestroy(): void {
    this.removePanelKeydown?.();
  }

  /** Esc closes only this menu (focus goes back to its trigger); Tab stays inside the popover. */
  private onPanelKeydown(event: KeyboardEvent, container: HTMLElement): void {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    if (event.key === 'Escape' && !event.shiftKey) {
      // Stopping it here keeps the overlay keyboard dispatcher (and so any dialog behind) from seeing it.
      event.preventDefault();
      event.stopPropagation();
      // `close` is MatMenuPanel's name for MatMenu.closed; 'keydown' makes the trigger restore focus to itself.
      this.menu?.close.emit('keydown');
    } else if (event.key === 'Tab') {
      const items = Array.from(container.querySelectorAll<HTMLElement>(TABBABLE)).filter(el =>
        el.tabIndex >= 0 && !el.hasAttribute('disabled') && !el.closest('[aria-hidden="true"]') && el.getClientRects().length > 0);
      if (!items.length) return;
      const i = items.indexOf(document.activeElement as HTMLElement);
      const next = event.shiftKey
        ? (i <= 0 ? items.length - 1 : i - 1)
        : (i < 0 || i === items.length - 1 ? 0 : i + 1);
      event.preventDefault();
      event.stopPropagation();
      items[next].focus();
    }
  }

  /** Arrow keys / Home / End / PageUp / PageDown on the day grid, following the reading direction. */
  onGridKeydown(event: KeyboardEvent): void {
    if (event.altKey || event.ctrlKey || event.metaKey) return;
    const rtl = this.currentDir === 'rtl';
    const a = this.activeDate;
    let next: Date;
    switch (event.key) {
      case 'ArrowLeft': next = this.addDays(a, rtl ? 1 : -1); break;
      case 'ArrowRight': next = this.addDays(a, rtl ? -1 : 1); break;
      case 'ArrowUp': next = this.addDays(a, -7); break;
      case 'ArrowDown': next = this.addDays(a, 7); break;
      case 'Home': next = this.addDays(a, -a.getDay()); break;
      case 'End': next = this.addDays(a, 6 - a.getDay()); break;
      case 'PageUp': next = this.addMonths(a, event.shiftKey ? -12 : -1); break;
      case 'PageDown': next = this.addMonths(a, event.shiftKey ? 12 : 1); break;
      default: return;
    }
    event.preventDefault();
    event.stopPropagation();
    this.activeDate = next;
    if (!this.isSameMonth(next, this.viewMonth)) this.viewMonth = this.startOfMonth(next);
    this.focusAfterRender('.sdc-day[tabindex="0"]');
  }

  /** Clicking or tabbing onto a day makes it the arrow keys' starting point. */
  onDayFocus(day: CalendarDay): void {
    if (day.inCurrentMonth) this.activeDate = day.date;
  }

  /** The active day when it's in the shown month, otherwise the 1st, so the grid always has one Tab stop. */
  isTabStop(day: CalendarDay): boolean {
    if (!day.inCurrentMonth) return false;
    const stop = this.isSameMonth(this.activeDate, this.viewMonth) ? this.activeDate : this.viewMonth;
    return this.isSameDay(day.date, stop);
  }

  /** Full spoken date for screen readers, e.g. "الأربعاء، ١٦ ديسمبر ٢٠٢٦". */
  fullDateLabel(date: Date): string {
    const locale = this.locale;
    if (this.fullDateFmt?.locale !== locale) {
      this.fullDateFmt = {
        locale,
        fmt: new Intl.DateTimeFormat(locale, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }),
      };
    }
    return this.fullDateFmt.fmt.format(date);
  }
  private fullDateFmt?: { locale: string; fmt: Intl.DateTimeFormat };

  get weeks(): CalendarDay[][] {
    const days = this.days;
    return Array.from({ length: days.length / 7 }, (_, w) => days.slice(w * 7, w * 7 + 7));
  }

  private focusActiveDay(): void {
    this.host.nativeElement.querySelector<HTMLElement>('.sdc-day[tabindex="0"]')?.focus({ preventScroll: true });
  }

  /**
   * Moves focus once the view re-renders — only when focus was already in the
   * calendar (or lost to <body> because the focused button was just removed),
   * so a mouse click never pulls focus anywhere it wasn't.
   */
  private focusAfterRender(selector: string): void {
    const active = document.activeElement;
    if (active && active !== document.body && !this.host.nativeElement.contains(active)) return;
    afterNextRender(() => {
      const root = this.host.nativeElement;
      const el = root.querySelector<HTMLElement>(selector) ?? root.querySelector<HTMLElement>('.sdc-year:not(:disabled)');
      el?.focus({ preventScroll: true });
    }, { injector: this.injector });
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  private get locale(): string {
    return appLocale(this.currentDir === 'rtl' ? 'ar' : 'en');
  }

  /**
   * Weekday headers, Sunday first. Arabic has no short weekday form in Intl ('short' returns the
   * full name, e.g. «الخميس»), which overflowed the 36px cells (BUG-3845), so it uses the usual
   * one-letter initials — the same list as the bookings calendar.
   */
  get weekdayLabels(): string[] {
    if (this.currentDir === 'rtl') return ['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س'];
    const fmt = new Intl.DateTimeFormat(this.locale, { weekday: 'short' });
    // 2023-01-01 is a Sunday — used only as a stable anchor to read localized weekday names.
    return Array.from({ length: 7 }, (_, i) => fmt.format(new Date(2023, 0, 1 + i)));
  }

  get monthLabel(): string {
    return new Intl.DateTimeFormat(this.locale, { month: 'long', year: 'numeric' }).format(this.viewMonth);
  }

  dayNumberLabel(date: Date): string {
    return new Intl.DateTimeFormat(this.locale, { day: 'numeric' }).format(date);
  }

  get days(): CalendarDay[] {
    const year = this.viewMonth.getFullYear();
    const m = this.viewMonth.getMonth();
    const startOffset = new Date(year, m, 1).getDay();
    const today = this.stripTime(new Date());
    const min = this.min;
    const max = this.max;

    return Array.from({ length: 42 }, (_, i) => {
      const date = new Date(year, m, 1 - startOffset + i);
      return {
        date,
        inCurrentMonth: date.getMonth() === m,
        isToday: this.stripTime(date).getTime() === today.getTime(),
        isSelected: this.isSameDay(date, this.selected),
        isBlocked: (!!min && date < min) || (!!max && date > max),
      };
    });
  }

  private get min(): Date | null {
    return this.minDate ? this.parseIsoDate(this.minDate) : null;
  }

  private get max(): Date | null {
    return this.maxDate ? this.parseIsoDate(this.maxDate) : null;
  }

  /** A whole month is blocked only when it lies entirely before the minimum or after the maximum. */
  isMonthBlocked(index: number): boolean {
    const min = this.min;
    const max = this.max;
    const year = this.viewMonth.getFullYear();
    return (!!min && new Date(year, index + 1, 0) < min) || (!!max && new Date(year, index, 1) > max);
  }

  isYearBlocked(year: number): boolean {
    const min = this.min;
    const max = this.max;
    return (!!min && year < min.getFullYear()) || (!!max && year > max.getFullYear());
  }

  selectDay(day: CalendarDay): void {
    if (!day.inCurrentMonth || day.isBlocked) return;
    this.activeDate = day.date;
    this.selected = day.date;
    this.dateSelected.emit(this.toIsoDate(day.date));
  }

  prevMonth(): void {
    this.viewMonth = new Date(this.viewMonth.getFullYear(), this.viewMonth.getMonth() - 1, 1);
  }

  nextMonth(): void {
    this.viewMonth = new Date(this.viewMonth.getFullYear(), this.viewMonth.getMonth() + 1, 1);
  }

  // Drills up one level: days -> months (pick a month in the current year) ->
  // years (pick the year itself). The header text is the only affordance —
  // there's no separate caret icon to click.
  drillUp(): void {
    if (this.view === 'days') {
      this.view = 'months';
    } else if (this.view === 'months') {
      this.yearRangeStart = this.startOfYearPage(this.viewMonth.getFullYear());
      this.view = 'years';
      // The header turns disabled in the years view, which would drop keyboard focus.
      this.focusAfterRender('.sdc-year-selected:not(:disabled)');
    }
  }

  headerNavPrev(): void {
    if (this.view === 'years') this.prevYearPage();
    else if (this.view === 'months') this.shiftYear(-1);
    else this.prevMonth();
  }

  headerNavNext(): void {
    if (this.view === 'years') this.nextYearPage();
    else if (this.view === 'months') this.shiftYear(1);
    else this.nextMonth();
  }

  /** Accessible names for the header arrows — they step by month, year or year page depending on the view. */
  get navPrevLabelKey(): string {
    if (this.view === 'years') return 'common.calendar.previousYears';
    if (this.view === 'months') return 'common.calendar.previousYear';
    return 'common.calendar.previousMonth';
  }

  get navNextLabelKey(): string {
    if (this.view === 'years') return 'common.calendar.nextYears';
    if (this.view === 'months') return 'common.calendar.nextYear';
    return 'common.calendar.nextMonth';
  }

  get headerLabel(): string {
    if (this.view === 'years') return this.yearRangeLabel;
    if (this.view === 'months') return this.yearLabel(this.viewMonth.getFullYear());
    return this.monthLabel;
  }

  get monthOptions(): { index: number; label: string }[] {
    return Array.from({ length: 12 }, (_, i) => ({
      index: i,
      label: new Intl.DateTimeFormat(this.locale, { month: 'short' }).format(new Date(2023, i, 1)),
    }));
  }

  isSelectedMonth(index: number): boolean {
    return index === this.viewMonth.getMonth();
  }

  selectMonth(index: number): void {
    if (this.isMonthBlocked(index)) return;
    this.viewMonth = new Date(this.viewMonth.getFullYear(), index, 1);
    this.activeDate = this.clampDay(this.viewMonth.getFullYear(), index, this.activeDate.getDate());
    this.view = 'days';
    this.focusAfterRender('.sdc-day[tabindex="0"]');
  }

  get yearOptions(): number[] {
    return Array.from({ length: YEARS_PER_PAGE }, (_, i) => this.yearRangeStart + i);
  }

  get yearRangeLabel(): string {
    const fmt = new Intl.NumberFormat(this.locale, { useGrouping: false });
    return `${fmt.format(this.yearRangeStart)} – ${fmt.format(this.yearRangeStart + YEARS_PER_PAGE - 1)}`;
  }

  yearLabel(year: number): string {
    return new Intl.NumberFormat(this.locale, { useGrouping: false }).format(year);
  }

  isSelectedYear(year: number): boolean {
    return year === this.viewMonth.getFullYear();
  }

  private prevYearPage(): void {
    this.yearRangeStart -= YEARS_PER_PAGE;
  }

  private nextYearPage(): void {
    this.yearRangeStart += YEARS_PER_PAGE;
  }

  private shiftYear(delta: number): void {
    this.viewMonth = new Date(this.viewMonth.getFullYear() + delta, this.viewMonth.getMonth(), 1);
  }

  selectYear(year: number): void {
    if (this.isYearBlocked(year)) return;
    this.viewMonth = new Date(year, this.viewMonth.getMonth(), 1);
    this.view = 'months';
    this.focusAfterRender('.sdc-year-selected:not(:disabled)');
  }

  private addDays(date: Date, delta: number): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate() + delta);
  }

  /** Same day number in the target month, clamped to its last day (31 Jan + 1 month → 28/29 Feb). */
  private addMonths(date: Date, delta: number): Date {
    return this.clampDay(date.getFullYear(), date.getMonth() + delta, date.getDate());
  }

  private clampDay(year: number, month: number, day: number): Date {
    const last = new Date(year, month + 1, 0).getDate();
    return new Date(year, month, Math.min(day, last));
  }

  private isSameMonth(a: Date, b: Date): boolean {
    return a.getFullYear() === b.getFullYear() && a.getMonth() === b.getMonth();
  }

  private startOfYearPage(year: number): number {
    return year - (year % YEARS_PER_PAGE);
  }

  private parseIsoDate(value: string): Date {
    const [y, m, d] = value.split('-').map(Number);
    return new Date(y, m - 1, d);
  }

  private toIsoDate(date: Date): string {
    const y = date.getFullYear();
    const m = String(date.getMonth() + 1).padStart(2, '0');
    const d = String(date.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  private stripTime(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  private isSameDay(a: Date | null, b: Date | null): boolean {
    return !!a && !!b && this.stripTime(a).getTime() === this.stripTime(b).getTime();
  }

  private startOfMonth(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), 1);
  }
}

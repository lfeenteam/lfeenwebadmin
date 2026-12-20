import { Component, DestroyRef, EventEmitter, Input, OnInit, Output, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { MatMenuModule } from '@angular/material/menu';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subject, debounceTime, distinctUntilChanged } from 'rxjs';
import { formatAppDate } from 'src/app/utils/locale-format.util';
import { SingleDateCalendarComponent } from '../../all-bookings/components/single-date-calendar/single-date-calendar.component';
import { LP_SEARCH_MAX, PayClient, riyadhToday } from '../lfeen-payments.model';

/**
 * The filter row shared by the v2 lists (contract §6.3): search, connected system and a Riyadh
 * day range (the project's own calendar, in an overlay menu). Status chips and list-specific
 * filters are projected in front of it. The parent owns the state; this only reports changes.
 */
@Component({
  selector: 'app-lp-list-bar',
  standalone: true,
  imports: [CommonModule, MatMenuModule, TablerIconsModule, TranslateModule, SingleDateCalendarComponent],
  templateUrl: './lp-list-bar.component.html',
  styleUrl: './lp-list-bar.component.scss',
})
export class LpListBarComponent implements OnInit {
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  @Input() search = '';
  @Input({ required: true }) searchPlaceholderKey!: string;
  @Input() clients: PayClient[] = [];
  @Input() client = '';
  @Input() showClient = true;
  @Input() from = '';
  @Input() to = '';
  /** What the date range filters on ("تاريخ الإنشاء"). */
  @Input() dateLabelKey = 'd3.lfeenPayments.list.created';
  @Input() canReset = false;

  @Output() searchChange = new EventEmitter<string>();
  @Output() clientChange = new EventEmitter<string>();
  @Output() rangeChange = new EventEmitter<{ from: string; to: string }>();
  @Output() reset = new EventEmitter<void>();

  readonly searchMax = LP_SEARCH_MAX;
  /** Read on every use (BUG-3957): the range's upper bound follows the Riyadh day past midnight. */
  get today(): string {
    return riyadhToday();
  }
  private typed$ = new Subject<string>();

  ngOnInit(): void {
    this.typed$.pipe(debounceTime(350), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(v => this.searchChange.emit(v));
  }

  get lang(): string {
    return this.translate.currentLang || 'ar';
  }

  onType(v: string): void {
    this.typed$.next(v.trim());
  }

  get clientLabel(): string {
    if (!this.client) return this.translate.instant('d3.lfeenPayments.allSystems');
    return this.clients.find(c => c.id === this.client || c.clientId === this.client)?.name?.trim() || this.client;
  }

  pickClient(id: string): void {
    if (id !== this.client) this.clientChange.emit(id);
  }

  day(v: string): string {
    return v ? formatAppDate(`${v}T12:00:00Z`, this.lang, { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'UTC' }) : '';
  }

  setFrom(v: string): void {
    const to = this.to && this.to < v ? v : this.to;
    this.rangeChange.emit({ from: v, to });
  }

  setTo(v: string): void {
    const from = this.from && this.from > v ? v : this.from;
    this.rangeChange.emit({ from, to: v });
  }

  clearRange(): void {
    this.rangeChange.emit({ from: '', to: '' });
  }
}

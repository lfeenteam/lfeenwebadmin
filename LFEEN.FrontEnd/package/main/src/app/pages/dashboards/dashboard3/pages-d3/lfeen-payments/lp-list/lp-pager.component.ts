import { Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { getVisiblePages } from 'src/app/utils/pagination.util';

/** The footer of a v2 list: "57 دفعة" and the pages (server pages, §6.3). */
@Component({
  selector: 'app-lp-pager',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, AppPluralPipe],
  template: `
    <div class="lp-foot">
      <span>{{ totalKey | appPlural: total }}</span>
      @if (pages > 1) {
        <div class="lp-pager">
          <button type="button" [attr.aria-label]="'common.pagination.previousPage' | translate"
            [disabled]="page <= 1 || busy" (click)="go(page - 1)">
            <i-tabler [name]="rtl ? 'chevron-right' : 'chevron-left'" class="icon-16"></i-tabler>
          </button>
          @for (item of visible; track $index) {
            @if (item === '...') {
              <span class="lp-muted">…</span>
            } @else {
              <button type="button" [class.active]="page === item" [attr.aria-current]="page === item ? 'page' : null"
                [disabled]="busy" (click)="go($any(item))">{{ item }}</button>
            }
          }
          <button type="button" [attr.aria-label]="'common.pagination.nextPage' | translate"
            [disabled]="page >= pages || busy" (click)="go(page + 1)">
            <i-tabler [name]="rtl ? 'chevron-left' : 'chevron-right'" class="icon-16"></i-tabler>
          </button>
        </div>
      }
      <span class="lp-tz"><i-tabler name="clock" class="icon-14"></i-tabler>{{ 'd3.lfeenPayments.merchants.riyadhNote' | translate }}</span>
    </div>
  `,
  styleUrl: './lp-pager.component.scss',
})
export class LpPagerComponent {
  private translate = inject(TranslateService);
  @Input() page = 1;
  @Input() pages = 0;
  @Input() total = 0;
  /** Plural key for the total ("d3.lfeenPayments.payments.total"). */
  @Input({ required: true }) totalKey!: string;
  @Input() busy = false;
  @Output() pageChange = new EventEmitter<number>();

  get rtl(): boolean {
    return this.translate.currentLang !== 'en';
  }

  get visible(): (number | '...')[] {
    return getVisiblePages(this.page, Math.max(1, this.pages));
  }

  go(p: number): void {
    if (p < 1 || p > this.pages || p === this.page) return;
    this.pageChange.emit(p);
  }
}

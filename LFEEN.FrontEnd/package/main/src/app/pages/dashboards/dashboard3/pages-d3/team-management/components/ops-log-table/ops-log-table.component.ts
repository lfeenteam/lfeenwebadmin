import { Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { BreakpointObserver } from '@angular/cdk/layout';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { getCompactVisiblePages, getVisiblePages } from 'src/app/utils/pagination.util';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule } from '@ngx-translate/core';
import { AdminOperationAuditItem } from '../../../../interfaces/operation-audit.model';
import {
  auditActionIcon,
  auditDepartmentName,
  auditInitials,
  auditStatusClass,
  auditStatusKey,
  formatAuditDate
} from './audit-presentation';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { avatarTone } from '../../../../utils/avatar-tone.util';

@Component({
  selector: 'app-ops-log-table',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, TranslateModule, AppPluralPipe],
  templateUrl: './ops-log-table.component.html',
  styleUrl: './ops-log-table.component.scss'
})
export class OpsLogTableComponent {
  @Input() logs: AdminOperationAuditItem[] = [];
  @Input() currentLang = 'ar';
  @Input() isLoading = false;
  @Input() currentPage = 1;
  @Input() totalPages = 1;
  @Input() totalCount = 0;
  @Input() displayedColumns = ['dateTime', 'user', 'action', 'department', 'status', 'expand'];

  @Output() openDetails = new EventEmitter<AdminOperationAuditItem>();
  @Output() pageChange = new EventEmitter<number>();

  readonly actionIcon = auditActionIcon;
  readonly statusClass = auditStatusClass;
  readonly statusKey = auditStatusKey;
  readonly departmentName = auditDepartmentName;
  readonly initials = auditInitials;
  readonly avatarTone = avatarTone;

  /** Phones get the five-slot pager so it fits next to the arrows (same as the other lists). */
  private compactPager = false;

  constructor() {
    inject(BreakpointObserver)
      .observe('(max-width: 576px)')
      .pipe(takeUntilDestroyed())
      .subscribe(state => (this.compactPager = state.matches));
  }

  // Same pager as the other lists: first/last pages always shown, gaps as "..." (e.g. 1 2 3 ... 8 ... 119 120 121).
  get visiblePages(): (number | '...')[] {
    return this.compactPager
      ? getCompactVisiblePages(this.currentPage, this.totalPages)
      : getVisiblePages(this.currentPage, this.totalPages);
  }

  formatDate(value: string): { date: string; time: string } {
    return formatAuditDate(value, this.currentLang);
  }
}

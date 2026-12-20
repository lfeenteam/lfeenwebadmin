import { Component, Input, Output, EventEmitter, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subject } from 'rxjs';
import { debounceTime, takeUntil } from 'rxjs/operators';
import { AllEmployeesComponent, EmployeeRowAction, NO_EMPLOYEE_ACTIONS } from '../all-employees/all-employees.component';
import { ModuleActions } from 'src/app/guards/page-access';
import { Employee } from '../../../../interfaces/department.model';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';

@Component({
  selector: 'app-employee-list',
  standalone: true,
  imports: [CommonModule, FormsModule, MaterialModule, TablerIconsModule, TranslateModule, AllEmployeesComponent, AppPluralPipe],
  templateUrl: './employee-list.component.html',
  styleUrl: './employee-list.component.scss'
})
export class EmployeeListComponent implements OnDestroy {
  @Input() employees: Employee[] = [];
  @Input() title: string = '';
  @Input() showHeader: boolean = true;
  @Input() totalPages = 1;
  @Input() currentPage = 1;
  @Input() totalCount = 0;
  @Input() hasFilters = false;
  /** Which row actions and "add first" the admin may use (BUG-2739, BUG-4116). */
  @Input() actions: ModuleActions = NO_EMPLOYEE_ACTIONS;
  /** The signed-in admin's id, so their own row hides Deactivate / Delete (BUG-3908). */
  @Input() currentUserId: string | null = null;
  /** Shows the "add employee" button in the table toolbar (department view, managers only). */
  @Input() showAdd = false;

  @Output() clearFilters = new EventEmitter<void>();
  @Output() edit = new EventEmitter<EmployeeRowAction>();
  @Output() delete = new EventEmitter<EmployeeRowAction>();
  @Output() toggleStatus = new EventEmitter<EmployeeRowAction>();
  @Output() pageChange = new EventEmitter<number>();
  @Output() searchChange = new EventEmitter<string>();
  @Output() addEmployee = new EventEmitter<void>();

  searchQuery = '';

  private searchSubject = new Subject<string>();
  private destroy$ = new Subject<void>();

  constructor(private translate: TranslateService) {
    this.searchSubject.pipe(
      debounceTime(300),
      takeUntil(this.destroy$)
    ).subscribe(q => this.searchChange.emit(q));
  }

  ngOnDestroy(): void {
    this.destroy$.next();
    this.destroy$.complete();
  }

  onSearch(query: string): void {
    this.searchSubject.next(query);
  }

  onClearFilters(): void {
    this.searchQuery = '';
    this.clearFilters.emit();
  }

  get pageNumbers(): number[] {
    return Array.from({ length: this.totalPages }, (_, i) => i + 1);
  }

  onEdit(action: EmployeeRowAction): void {
    this.edit.emit(action);
  }

  onDelete(action: EmployeeRowAction): void {
    this.delete.emit(action);
  }

  onToggleStatus(action: EmployeeRowAction): void {
    this.toggleStatus.emit(action);
  }

  changePage(page: number): void {
    if (page < 1 || page > this.totalPages) return;
    this.pageChange.emit(page);
  }

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }
}

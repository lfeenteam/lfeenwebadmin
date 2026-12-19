import { Component, Input, Output, EventEmitter } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MaterialModule } from 'src/app/material.module';
import { MatIconButton } from '@angular/material/button';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { Employee } from '../../../../interfaces/department.model';
import { avatarTone } from '../../../../utils/avatar-tone.util';
import { nameInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';
import { ModuleActions, canToggleActive } from 'src/app/guards/page-access';

/**
 * A row's ⋮ menu action, with the ⋮ button itself: the menu item that opens a dialog is gone
 * when the dialog closes, so the page gives focus back to this button instead (BUG-4237).
 */
export interface EmployeeRowAction {
  employee: Employee;
  trigger?: HTMLElement | null;
}

/** The ⋮ button's element: `#menuBtn` on a mat-icon-button refers to the MatIconButton. */
function menuButtonElement(btn?: MatIconButton | HTMLElement | null): HTMLElement | null {
  if (!btn) return null;
  return btn instanceof HTMLElement ? btn : btn._elementRef?.nativeElement ?? null;
}

/** The employee is the signed-in admin (ids compared trimmed and case-insensitively). */
export function isSameUser(employeeUserId: string | null | undefined, currentUserId: string | null | undefined): boolean {
  const me = (currentUserId ?? '').trim().toLowerCase();
  return !!me && (employeeUserId ?? '').trim().toLowerCase() === me;
}

/** Nothing allowed: the default until the page passes the admin's Departments.* actions. */
export const NO_EMPLOYEE_ACTIONS: ModuleActions = Object.freeze({
  create: false, update: false, delete: false, activate: false, deactivate: false,
});

@Component({
  selector: 'app-all-employees',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent],
  templateUrl: './all-employees.component.html',
  styleUrl: './all-employees.component.scss'
})
export class AllEmployeesComponent {
  @Input() employees: Employee[] = [];
  /** A search or filter is applied, so an empty table means "no matches", not "no employees". */
  @Input() hasFilters = false;
  /**
   * Each row action needs its own Departments.* permission; the actions column is
   * hidden when none of them is held, and "add first" needs Create (BUG-2739, BUG-4116).
   */
  @Input() set actions(value: ModuleActions | null | undefined) {
    this._actions = value ?? NO_EMPLOYEE_ACTIONS;
    const a = this._actions;
    this.displayedColumns = a.update || a.delete || a.activate || a.deactivate
      ? ['employee', 'phone', 'role', 'status', 'action']
      : ['employee', 'phone', 'role', 'status'];
  }
  get actions(): ModuleActions {
    return this._actions;
  }
  private _actions: ModuleActions = NO_EMPLOYEE_ACTIONS;

  /** The signed-in admin's id: the API refuses deactivating / deleting your own account (BUG-3908). */
  @Input() currentUserId: string | null | undefined = null;

  /** This row is the signed-in admin (ids compared case-insensitively). */
  isSelf(employee: Employee): boolean {
    return isSameUser(employee?.userId, this.currentUserId);
  }

  /** Activate for an inactive employee, Deactivate for an active one — never on your own row. */
  canToggle(employee: Employee): boolean {
    return !this.isSelf(employee) && canToggleActive(this._actions, !!employee.isActive);
  }

  /** Delete needs Departments.Delete or Admins.Delete (employeeActions) and is never offered on your own row. */
  canDelete(employee: Employee): boolean {
    return this._actions.delete && !this.isSelf(employee);
  }

  /** The row's ⋮ menu has at least one item. */
  hasRowActions(employee: Employee): boolean {
    return this._actions.update || this.canDelete(employee) || this.canToggle(employee);
  }
  @Output() clearFilters = new EventEmitter<void>();
  @Output() edit = new EventEmitter<EmployeeRowAction>();
  @Output() delete = new EventEmitter<EmployeeRowAction>();
  @Output() toggleStatus = new EventEmitter<EmployeeRowAction>();
  @Output() addEmployee = new EventEmitter<void>();

  displayedColumns: string[] = ['employee', 'phone', 'role', 'status'];

  constructor(private translate: TranslateService) {}

  onEdit(employee: Employee, menuBtn?: MatIconButton | HTMLElement | null): void {
    this.edit.emit({ employee, trigger: menuButtonElement(menuBtn) });
  }

  onDelete(employee: Employee, menuBtn?: MatIconButton | HTMLElement | null): void {
    this.delete.emit({ employee, trigger: menuButtonElement(menuBtn) });
  }

  onToggleStatus(employee: Employee, menuBtn?: MatIconButton | HTMLElement | null): void {
    this.toggleStatus.emit({ employee, trigger: menuButtonElement(menuBtn) });
  }

  onAddEmployee(): void {
    this.addEmployee.emit();
  }

  getInitials(name: string): string {
    return nameInitials(name, { fallback: '', singleWord: 1 });
  }

  readonly avatarTone = avatarTone;

  getDepartmentName(employee: Employee): string {
    return (this.currentLang === 'ar' ? employee.departmentNameAr : employee.departmentNameEn)
      || employee.departmentName
      || '---';
  }

  /** Every role of the employee, not just the first (BUG-4128). */
  getRoleName(employee: Employee): string {
    const names = (employee.roles ?? [])
      .map(role => (this.currentLang === 'ar' ? role?.nameAr : role?.nameEn) || role?.name)
      .filter((name): name is string => !!name);
    return Array.from(new Set(names)).join(this.currentLang === 'ar' ? '، ' : ', ') || '---';
  }

  /** Manager when any of the roles is a manager role, wherever it sits in the list (BUG-4128). */
  isManager(employee: Employee): boolean {
    return !!employee.roles?.some(role => role?.isManagerRole);
  }

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }
}

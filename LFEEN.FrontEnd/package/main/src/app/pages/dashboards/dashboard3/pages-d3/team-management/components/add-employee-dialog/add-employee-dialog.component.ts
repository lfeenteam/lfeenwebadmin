import { Component, Inject, OnInit, OnDestroy, AfterViewInit, ChangeDetectorRef, ViewChild, ElementRef } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import {
  AbstractControl,
  FormBuilder,
  FormGroup,
  ValidationErrors,
  Validators,
  ReactiveFormsModule
} from '@angular/forms';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { Subscription } from 'rxjs';
import { DepartmentService } from '../../../../services/department.service';
import { Department, DepartmentRole, Employee } from '../../../../interfaces/department.model';
import intlTelInput from 'intl-tel-input';
import type { Iti, SomeOptions, UiTranslations } from 'intl-tel-input';

/** Same formats the API accepts: 05XXXXXXXX, 5XXXXXXXX or +9665XXXXXXXX. */
const SAUDI_MOBILE_REGEX = /^(?:05\d{8}|5\d{8}|\+9665\d{8})$/;

/** Drops the spaces/dashes/brackets intl-tel-input or the user may add, and maps Arabic-Indic digits to 0-9. */
function normalizeEmployeePhone(value: unknown): string {
  return String(value ?? '')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[\s\-().]/g, '');
}

/** The phone is optional (as in the API): empty passes, anything else must be a Saudi mobile number. */
function saudiMobileValidator(control: AbstractControl): ValidationErrors | null {
  const value = normalizeEmployeePhone(control.value);
  if (!value) return null;
  return SAUDI_MOBILE_REGEX.test(value) ? null : { pattern: true };
}

@Component({
  selector: 'app-add-employee-dialog',
  standalone: true,
  imports: [
    CommonModule,
    MaterialModule,
    TablerIconsModule,
    TranslateModule,
    ReactiveFormsModule
  ],
  templateUrl: './add-employee-dialog.component.html',
  styleUrl: './add-employee-dialog.component.scss'
})
export class AddEmployeeDialogComponent implements OnInit, AfterViewInit, OnDestroy {
  employeeForm: FormGroup;
  roles: DepartmentRole[] = [];
  isSubmitting = false;
  selectedRole: { name?: string; nameAr?: string; nameEn?: string } | null = null;
  serverErrors: Record<string, string> = {};

  // Department dropdown (used when fromAllEmployees = true)
  departments: Department[] = [];
  selectedDept: Department | null = null;

  @ViewChild('phoneInputRef') private phoneInputRef!: ElementRef<HTMLInputElement>;
  private iti: Iti | null = null;
  private langSub: Subscription | null = null;

  private readonly arUiTranslations: UiTranslations = {
    searchPlaceholder: 'بحث',
    noCountrySelected: 'اختر دولة',
    countryListAriaLabel: 'قائمة الدول',
    clearSearchAriaLabel: 'مسح البحث',
    searchEmptyState: 'لا توجد نتائج',
  };

  private readonly fieldMap: Record<string, string> = {
    'request.email': 'email',
    'request.fullname': 'fullName',
    'request.phonenumber': 'phoneNumber',
    'request.roleid': 'roleId',
    'request.roleids': 'roleId',
    'roleids': 'roleId',
    'departmentid': 'department',
    'request.departmentid': 'department',
  };

  /** Fields the template can show a server error under; anything else goes to a toast. */
  private get displayableFields(): string[] {
    const fields = ['fullName', 'email', 'phoneNumber', 'roleId'];
    if (this.data.fromAllEmployees) fields.push('department');
    return fields;
  }

  private readonly errorMessageMap: Record<string, string> = {
    'email already exists.': 'البريد الإلكتروني مستخدم بالفعل.',
    'phone number already exists.': 'رقم الهاتف مستخدم بالفعل.',
    'user not found.': 'المستخدم غير موجود.',
    'invalid password.': 'كلمة المرور غير صحيحة.',
    'role not found.': 'الدور الوظيفي غير موجود.',
    'validation failed.': 'فشل التحقق من البيانات.',
  };

  translateError(message: string): string {
    if (this.currentLang === 'ar') {
      return this.errorMessageMap[message.toLowerCase()] ?? message;
    }
    return message;
  }

  constructor(
    private fb: FormBuilder,
    private departmentService: DepartmentService,
    private translate: TranslateService,
    private cdr: ChangeDetectorRef,
    private toastr: ToastrService,
    public dialogRef: MatDialogRef<AddEmployeeDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: { departmentId: string; employee?: Partial<Employee>; fromAllEmployees?: boolean }
  ) {
    this.employeeForm = this.fb.group({
      fullName: [this.data.employee?.fullName || '', [Validators.required, Validators.minLength(2)]],
      email: [this.data.employee?.email || '', [Validators.required, Validators.email]],
      // Optional: employees without a phone must still be editable (e.g. to change their role).
      phoneNumber: [this.data.employee?.phoneNumber || '', [saudiMobileValidator]],
      roleId: [this.data.employee?.roles?.[0]?.roleId || '', Validators.required],
    });

    if (this.data.employee) {
      this.selectedRole = this.data.employee.roles?.[0] ?? null;
    }

    // In all-employees mode the roles depend on the department, so the role select stays disabled until one is picked.
    if (this.data.fromAllEmployees) {
      this.employeeForm.get('roleId')?.disable();
    }
  }

  ngOnInit(): void {
    if (this.data.fromAllEmployees) {
      this.loadDepartments();
    } else {
      this.loadRoles();
    }
  }

  ngAfterViewInit(): void {
    this.initPhoneInput();
    this.langSub = this.translate.onLangChange.subscribe(() => {
      this.reinitPhoneInput();
    });
  }

  ngOnDestroy(): void {
    this.iti?.destroy();
    this.langSub?.unsubscribe();
  }

  private initPhoneInput(restoreNumber?: string): void {
    const input = this.phoneInputRef.nativeElement;
    // Phone numbers are always read LTR regardless of the app language
    input.setAttribute('dir', 'ltr');

    const isArabic = this.currentLang === 'ar';

    const options: SomeOptions = {
      initialCountry: 'sa',
      separateDialCode: true,
      showFlags: true,
      countrySearch: true,
      countryNameLocale: isArabic ? 'ar' : 'en',
      uiTranslations: isArabic ? this.arUiTranslations : undefined,
      dropdownParent: document.body,
      // @ts-ignore — 'intl-tel-input/utils' subpath is not in typesVersions for moduleResolution:node; resolved by esbuild at build time
      loadUtils: () => import('intl-tel-input/utils'),
    };

    this.iti = intlTelInput(input, options);

    const number = restoreNumber ?? this.data.employee?.phoneNumber;
    if (number) {
      this.iti.setNumber(number);
      const national = input.value;
      this.employeeForm.get('phoneNumber')?.setValue(national, { emitEvent: false });
    }
  }

  private reinitPhoneInput(): void {
    const currentValue = this.employeeForm.get('phoneNumber')?.value as string ?? '';
    this.iti?.destroy();
    this.iti = null;
    this.initPhoneInput(currentValue || undefined);
  }

  get selectedDialCode(): string {
    const country = this.iti?.getSelectedCountry();
    return country ? `+${country.dialCode}` : '';
  }

  getFullPhoneNumber(): string {
    return this.iti?.getNumber() ?? this.employeeForm.get('phoneNumber')?.value ?? '';
  }

  loadDepartments(): void {
    this.departmentService.getAllDepartmentsForDropdown().subscribe({
      next: (depts) => {
        this.departments = depts;
        this.cdr.detectChanges();
      },
      error: () => this.toastr.error(this.translate.instant('d3.toast.errorOp'))
    });
  }

  onDepartmentChange(deptId: string): void {
    const dept = this.departments.find(d => d.id === deptId);
    if (dept) this.selectDepartment(dept);
  }

  selectDepartment(dept: Department): void {
    this.selectedDept = dept;
    delete this.serverErrors['department'];
    delete this.serverErrors['roleId'];
    this.roles = [];
    this.selectedRole = null;
    const roleControl = this.employeeForm.get('roleId');
    roleControl?.setValue('');
    roleControl?.markAsUntouched();
    roleControl?.enable();
    this.loadRoles();
    this.cdr.detectChanges();
  }

  getSelectedDeptName(): string {
    if (!this.selectedDept) return '';
    return (this.currentLang === 'ar' ? this.selectedDept.nameAr : this.selectedDept.nameEn)
      || this.selectedDept.name
      || '';
  }

  /** The form control already holds the id (formControlName); keep the selected role for the trigger text. */
  onRoleChange(roleId: string): void {
    this.selectedRole = this.roles.find(r => r.id === roleId) ?? null;
    delete this.serverErrors['roleId'];
    this.cdr.detectChanges();
  }

  loadRoles(): void {
    const deptId = this.data.fromAllEmployees ? this.selectedDept?.id : this.data.departmentId;
    if (!deptId) return;
    this.departmentService.getDepartmentRoles(deptId).subscribe({
      next: (roles) => {
        this.roles = roles;
        this.cdr.detectChanges();
      },
      error: () => this.toastr.error(this.translate.instant('d3.toast.errorOp'))
    });
  }

  getSelectedRoleName(): string {
    if (!this.selectedRole) return '';
    return this.selectedRole.nameAr
      || this.selectedRole.nameEn
      || this.selectedRole.name
      || '';
  }

  saveEmployee(): void {
    if (this.data.fromAllEmployees && !this.selectedDept) {
      this.toastr.warning(
        this.translate.instant('d3.toast.selectDeptFirst')
      );
      return;
    }

    if (this.employeeForm.valid) {
      const formData = this.employeeForm.value;
      const submissionData = {
        fullName: formData.fullName,
        email: formData.email,
        phoneNumber: normalizeEmployeePhone(formData.phoneNumber) || null,
        roleIds: [formData.roleId]
      };

      const deptId = this.data.fromAllEmployees ? this.selectedDept!.id : this.data.departmentId;

      const request = this.data.employee
        ? this.departmentService.updateEmployee(deptId, this.data.employee.userId!, submissionData)
        : this.departmentService.addEmployee(deptId, submissionData);

      this.serverErrors = {};
      this.isSubmitting = true;

      request.subscribe({
        next: () => {
          this.isSubmitting = false;
          this.toastr.success(
            this.translate.instant(this.data.employee ? 'd3.toast.updateEmployeeSuccess' : 'd3.toast.addEmployeeSuccess')
          );
          this.dialogRef.close(true);
        },
        error: (err) => {
          this.isSubmitting = false;
          const apiErrors: { field?: string; message?: string }[] = err?.error?.errors || [];
          const displayable = this.displayableFields;
          const unmapped: string[] = [];

          apiErrors.forEach(e => {
            if (!e?.message) return;
            const message = this.translateError(e.message);
            const formField = this.fieldMap[(e.field || '').toLowerCase()] || e.field || '';
            if (displayable.includes(formField)) {
              this.serverErrors[formField] = message;
            } else if (!unmapped.includes(message)) {
              unmapped.push(message);
            }
          });

          const shownInline = Object.keys(this.serverErrors).length > 0;
          if (unmapped.length) {
            this.toastr.error(unmapped.join(' '));
          } else if (!shownInline) {
            const serverMessage: string | undefined = err?.error?.message;
            this.toastr.error(
              serverMessage ? this.translateError(serverMessage) : this.translate.instant('d3.toast.errorOp')
            );
          }
          this.cdr.detectChanges();
        }
      });
    } else {
      this.employeeForm.markAllAsTouched();
      this.cdr.detectChanges();
      this.toastr.warning(
        this.translate.instant('d3.toast.fillAllRequired')
      );
    }
  }

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }
}

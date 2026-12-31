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
import {
  DepartmentService,
  conflictMessage,
  isConcurrencyConflict,
  readConcurrencyStamp
} from '../../../../services/department.service';
import { Department, DepartmentRole, Employee, EmployeeRole } from '../../../../interfaces/department.model';
import intlTelInput from 'intl-tel-input';
import type { Iti, SomeOptions, UiTranslations } from 'intl-tel-input';
import { guardDialogDismiss } from 'src/app/utils/guard-dialog-dismiss.util';
import { notBlank, trimmedMinLength, trimText } from '../../../../utils/text.validators';

/**
 * Same rule as the API (PhoneNumberPattern.IsInternational, BUG-4409): any country, an optional
 * "+" then 7 to 15 digits. The admin team is in Egypt and Saudi Arabia, so Saudi-only was wrong.
 */
const INTERNATIONAL_PHONE_REGEX = /^\+?\d{7,15}$/;

/**
 * Invisible direction/format marks that copying from WhatsApp or Arabic text wraps a number in
 * (U+2066-U+2069, U+202A-U+202E, U+200E/U+200F, U+061C, zero-width chars, BOM) - BUG-4406.
 */
const INVISIBLE_MARKS_REGEX = /[\u061C\u200B-\u200F\u202A-\u202E\u2060-\u2069\uFEFF]/g;

/**
 * Drops invisible direction marks, a leading "tel:" (copied links), the spaces/dashes/brackets
 * intl-tel-input or the user may add, and maps Arabic-Indic digits to 0-9.
 */
export function normalizeEmployeePhone(value: unknown): string {
  return String(value ?? '')
    .replace(INVISIBLE_MARKS_REGEX, '')
    .trim()
    .replace(/^tel:/i, '')
    .replace(/[٠-٩]/g, d => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, d => String(d.charCodeAt(0) - 0x06F0))
    .replace(/[\s\-().]/g, '');
}

/** The phone is optional (as in the API): empty passes, anything else must be 7-15 digits (any country). */
export function internationalPhoneValidator(control: AbstractControl): ValidationErrors | null {
  const value = normalizeEmployeePhone(control.value);
  if (!value) return null;
  return INTERNATIONAL_PHONE_REGEX.test(value) ? null : { pattern: true };
}

/** At least one role: Validators.required lets an empty array through. */
function atLeastOneRoleValidator(control: AbstractControl): ValidationErrors | null {
  const value = control.value;
  return Array.isArray(value) && value.length > 0 ? null : { required: true };
}

/** The employee's role ids, in the order the API sent them, without blanks or duplicates. */
function employeeRoleIds(employee: Partial<Employee> | null | undefined): string[] {
  const ids = (employee?.roles ?? []).map(r => r?.roleId).filter((id): id is string => !!id);
  return Array.from(new Set(ids));
}

/** The API refused the update because it changes the signed-in admin's own roles (BUG-4476). */
export function isOwnRolesError(err: unknown): boolean {
  const body = (err as { error?: { errorCode?: unknown; code?: unknown; errors?: { errorCode?: unknown; code?: unknown }[] } | null } | null)?.error;
  const codes = [body?.errorCode, body?.code, ...(Array.isArray(body?.errors) ? body!.errors.flatMap(e => [e?.errorCode, e?.code]) : [])];
  return codes.some(c => String(c ?? '').toLowerCase() === 'cannotmodifyownroles');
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
  /**
   * Edit mode: the employee's current roles that the department's role list doesn't include
   * (deleted, or from elsewhere). They stay as options so the multi-select keeps them selected
   * and the save doesn't drop them — the PUT replaces all of the employee's roles (BUG-4128).
   */
  private extraRoles: EmployeeRole[] = [];
  /** The employee's roles as last read (list row, then details GET) — the source of extraRoles. */
  private currentEmployeeRoles: EmployeeRole[] = [];
  isSubmitting = false;
  serverErrors: Record<string, string> = {};

  /** Edit mode: the employee's details (and stamp) are being read; saving waits for them. */
  isLoadingDetails = false;
  /**
   * The employee's concurrencyStamp from the details GET, sent back with the update so a save
   * over someone else's newer change is refused (409 CONFLICT) instead of silently undoing it.
   * null when the server didn't send one (or the details failed) — the save is then unchecked, as before (BUG-3697).
   */
  private concurrencyStamp: string | null = null;

  // Department dropdown (used when fromAllEmployees = true)
  departments: Department[] = [];
  selectedDept: Department | null = null;

  /**
   * Edit mode: the phone exactly as the server stored it, and the text/country the dialog showed
   * for it. Older employees have numbers in other formats ("10 13561938", "+2010…"); an untouched
   * phone is neither re-validated nor rewritten, so changing the role or name still saves (BUG-4409).
   */
  private originalPhone = '';
  private phoneShownByCode = '';
  private countryShownByCode: string | null = null;

  @ViewChild('phoneInputRef') private phoneInputRef!: ElementRef<HTMLInputElement>;
  private iti: Iti | null = null;
  /** Removes the phone sync listener when intl-tel-input is re-created or the dialog closes. */
  private phoneSyncAbort: AbortController | null = null;
  private langSub: Subscription | null = null;

  /**
   * Every UI text intl-tel-input shows or reads aloud: any key left out falls back to the
   * library's English default (BUG-4216). The ${countryName}/${dialCode} placeholders are
   * replaced by the library, so this must stay a plain string, not a template literal.
   */
  private readonly arUiTranslations: UiTranslations = {
    selectedCountryAriaLabel: 'تغيير الدولة، المختارة حاليًا: ${countryName} (${dialCode})',
    searchPlaceholder: 'بحث',
    noCountrySelected: 'اختر دولة',
    countryListAriaLabel: 'قائمة الدول',
    clearSearchAriaLabel: 'مسح البحث',
    searchEmptyState: 'لا توجد نتائج',
    searchSummaryAria: (count: number) => {
      if (count === 0) return 'لا توجد نتائج';
      if (count === 1) return 'نتيجة واحدة';
      if (count === 2) return 'نتيجتان';
      return count <= 10 ? `${count} نتائج` : `${count} نتيجة`;
    },
  };

  private readonly fieldMap: Record<string, string> = {
    'request.email': 'email',
    'request.fullname': 'fullName',
    'request.phonenumber': 'phoneNumber',
    'request.roleid': 'roleIds',
    'request.roleids': 'roleIds',
    'roleids': 'roleIds',
    'roleid': 'roleIds',
    'departmentid': 'department',
    'request.departmentid': 'department',
  };

  /** Fields the template can show a server error under; anything else goes to a toast. */
  private get displayableFields(): string[] {
    const fields = ['fullName', 'email', 'phoneNumber', 'roleIds'];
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
    // TAS-3649: only used if the server answers in English despite Accept-Language: ar.
    'a role or employee cannot hold both lfeen host and ride/driver permissions at the same time.':
      'لا يمكن أن يجمع الدور أو الموظف بين صلاحيات لفين هوست وصلاحيات رايد في آنٍ واحد.',
    "you don't have permission to assign an employee a role that combines lfeen host and ride permissions.":
      'لا تملك صلاحية إسناد دور يجمع بين صلاحيات لفين هوست ورايد إلى موظف.',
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
    @Inject(MAT_DIALOG_DATA) public data: { departmentId: string; employee?: Partial<Employee>; fromAllEmployees?: boolean; isSelf?: boolean }
  ) {
    this.originalPhone = this.phoneShownByCode = this.data.employee?.phoneNumber || '';
    this.employeeForm = this.fb.group({
      // Spaces only count as missing and the length is counted without the spaces around it (BUG-5292).
      fullName: [this.data.employee?.fullName || '', [Validators.required, notBlank, trimmedMinLength(2)]],
      email: [this.data.employee?.email || '', [Validators.required, Validators.email]],
      // Optional: employees without a phone must still be editable (e.g. to change their role).
      // Only a number the admin typed is checked; the stored one is kept as is (BUG-4409).
      phoneNumber: [this.data.employee?.phoneNumber || '', [
        (control: AbstractControl) => this.isPhoneUnchanged(control.value) ? null : internationalPhoneValidator(control)
      ]],
      // All the employee's roles, not just the first: the update PUT replaces every role (BUG-4128).
      roleIds: [employeeRoleIds(this.data.employee), atLeastOneRoleValidator],
    });

    if (this.data.employee) {
      this.currentEmployeeRoles = this.data.employee.roles ?? [];
      this.refreshExtraRoles();
    }

    // In all-employees mode the roles depend on the department, so the role select stays disabled until one is picked.
    if (this.data.fromAllEmployees) {
      this.employeeForm.get('roleIds')?.disable();
    }

    // Editing your own account: the API refuses changing your own roles, so they are shown but locked;
    // the other fields stay editable and the save sends the current roles unchanged (BUG-4476).
    if (this.ownRolesLocked) {
      this.employeeForm.get('roleIds')?.disable();
    }

    // Esc / backdrop ask first when the admin changed something; never mid-save (BUG-4246).
    // `dirty` (not a value snapshot): the phone field and the fresh details are re-set by code
    // after opening, which must not count as an edit; only the admin's own input marks it.
    guardDialogDismiss({
      dialogRef,
      isDirty: () => this.employeeForm.dirty || (!!this.data.fromAllEmployees && !!this.selectedDept),
      isBusy: () => this.isSubmitting,
    });
  }

  /** Edit mode on the signed-in admin's own account: the roles can't be changed (BUG-4476). */
  get ownRolesLocked(): boolean {
    return !!this.data.employee && (!!this.data.isSelf || this.ownRolesRefused);
  }
  /** The server answered CannotModifyOwnRoles although the row wasn't passed as yours. */
  private ownRolesRefused = false;

  ngOnInit(): void {
    if (this.data.fromAllEmployees) {
      this.loadDepartments();
    } else {
      this.loadRoles();
    }
    if (this.data.employee?.userId) this.loadEmployeeDetails(false);
  }

  /**
   * Reads the employee's current details: the list row the dialog opened with has no
   * concurrencyStamp and may be older than the server's copy (BUG-3697). The form takes the fresh
   * values — on open only while untouched; after a refused save always, so the next save starts
   * from what the other admin saved.
   */
  private loadEmployeeDetails(afterConflict: boolean): void {
    const userId = this.data.employee?.userId;
    if (!userId) return;
    this.isLoadingDetails = true;
    this.departmentService.getEmployeeById(userId).subscribe({
      next: employee => {
        this.isLoadingDetails = false;
        this.concurrencyStamp = readConcurrencyStamp(employee);
        if (afterConflict || this.employeeForm.pristine) this.applyEmployee(employee);
        this.cdr.detectChanges();
      },
      error: () => {
        // Keep the list row's values; without a stamp the save goes through unchecked, as before.
        this.isLoadingDetails = false;
        if (afterConflict) this.toastr.error(this.translate.instant('d3.toast.errorOp'));
        this.cdr.detectChanges();
      }
    });
  }

  private applyEmployee(employee: Partial<Employee> | null | undefined): void {
    if (!employee) return;
    const roleIds = employeeRoleIds(employee);
    this.employeeForm.patchValue({
      fullName: employee.fullName ?? '',
      email: employee.email ?? '',
      ...(roleIds.length ? { roleIds } : {})
    });
    if (roleIds.length) {
      this.currentEmployeeRoles = employee.roles ?? [];
      this.refreshExtraRoles();
    }
    this.applyPhone(employee.phoneNumber ?? '');
    this.serverErrors = {};
    this.employeeForm.markAsPristine();
  }

  /** Same conversion as initPhoneInput: the control holds the national form shown in the input. */
  private applyPhone(number: string): void {
    const control = this.employeeForm.get('phoneNumber');
    this.originalPhone = number;
    if (!number) {
      this.phoneShownByCode = '';
      this.countryShownByCode = this.iti?.getSelectedCountry()?.iso2 ?? null;
      control?.setValue('', { emitEvent: false });
      if (this.phoneInputRef?.nativeElement) this.phoneInputRef.nativeElement.value = '';
      return;
    }
    if (this.iti) {
      this.iti.setNumber(number);
      this.markPhoneShownByCode(this.phoneInputRef.nativeElement.value);
      control?.setValue(this.phoneInputRef.nativeElement.value, { emitEvent: false });
    } else {
      this.phoneShownByCode = number;
      control?.setValue(number, { emitEvent: false });
    }
  }

  /** Remembers what the dialog itself put in the phone field (before setting the control, so the validator sees it). */
  private markPhoneShownByCode(shown: string): void {
    this.phoneShownByCode = shown;
    this.countryShownByCode = this.iti?.getSelectedCountry()?.iso2 ?? null;
  }

  /** The field still holds the stored number the dialog opened with: the admin didn't change it. */
  private isPhoneUnchanged(value: unknown): boolean {
    const shown = normalizeEmployeePhone(this.phoneShownByCode);
    return !!shown && normalizeEmployeePhone(value) === shown;
  }

  /**
   * The phone to send (BUG-4409):
   * - untouched (same digits, same country): the stored value as is, so old formats aren't rewritten;
   * - empty: null (removes it, as before);
   * - typed with "+" or with Saudi Arabia selected: the cleaned number, exactly as before;
   * - another country selected: the full international number, so the country code isn't lost.
   */
  private phoneForSubmit(raw: unknown): string | null {
    const value = normalizeEmployeePhone(raw);
    if (!value) return null;
    const country = this.iti?.getSelectedCountry();
    const sameCountry = (country?.iso2 ?? null) === this.countryShownByCode;
    if (this.originalPhone && this.isPhoneUnchanged(value) && sameCountry) return this.originalPhone;
    if (value.startsWith('+') || !country?.dialCode || country.iso2 === 'sa') return value;
    try {
      const full = normalizeEmployeePhone(this.iti?.getNumber());
      if (/^\+\d{7,15}$/.test(full)) return full;
    } catch {
      // intl-tel-input's utils aren't loaded yet: build the number from the dial code below.
    }
    return `+${country.dialCode}${value.replace(/^0+/, '')}`;
  }

  ngAfterViewInit(): void {
    this.initPhoneInput();
    this.langSub = this.translate.onLangChange.subscribe(() => {
      this.reinitPhoneInput();
    });
  }

  ngOnDestroy(): void {
    this.phoneSyncAbort?.abort();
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
    this.bindPhoneSync(input);

    const number = restoreNumber ?? this.data.employee?.phoneNumber;
    if (number) {
      this.iti.setNumber(number);
      const national = input.value;
      // A re-init after a language change restores the admin's own input: it stays an edit.
      if (restoreNumber === undefined) this.markPhoneShownByCode(national);
      this.employeeForm.get('phoneNumber')?.setValue(national, { emitEvent: false });
    } else if (restoreNumber === undefined) {
      this.countryShownByCode = this.iti.getSelectedCountry()?.iso2 ?? null;
    }
  }

  /**
   * intl-tel-input (strictMode) cleans a paste — and strips a typed dial code — inside its own
   * input listener, writing the input without a new input event. Angular's listener ran before it
   * and kept the raw text (e.g. WhatsApp's direction marks, "tel:"), so the control was invalid
   * while the field showed a valid number (BUG-4406). This listener is added after the library's,
   * so it runs once the cleaning is done and copies the shown value into the control.
   * Only real user input: the library's own synthetic events (setNumber / country change) are
   * CustomEvents and keep their current handling.
   */
  private bindPhoneSync(input: HTMLInputElement): void {
    this.phoneSyncAbort?.abort();
    this.phoneSyncAbort = new AbortController();
    input.addEventListener('input', (event: Event) => {
      if (event instanceof CustomEvent) return;
      const control = this.employeeForm.get('phoneNumber');
      if (!control || control.value === input.value) return;
      // The view already shows this value; only the model is behind.
      control.setValue(input.value, { emitModelToViewChange: false });
    }, { signal: this.phoneSyncAbort.signal });
  }

  private reinitPhoneInput(): void {
    const currentValue = this.employeeForm.get('phoneNumber')?.value as string ?? '';
    // Keep the chosen country: re-creating starts from 'sa', which would turn an Egyptian number Saudi.
    const country = this.iti?.getSelectedCountry()?.iso2;
    this.iti?.destroy();
    this.iti = null;
    this.initPhoneInput(currentValue || undefined);
    // initPhoneInput set this.iti again (TypeScript still narrows it to null from the line above).
    const iti = this.iti as Iti | null;
    if (country && iti && iti.getSelectedCountry()?.iso2 !== country) {
      iti.setSelectedCountry(country);
    }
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
    delete this.serverErrors['roleIds'];
    this.roles = [];
    this.extraRoles = [];
    const roleControl = this.employeeForm.get('roleIds');
    roleControl?.setValue([]);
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

  /** The form control already holds the ids (formControlName); only the server error needs clearing. */
  onRoleChange(): void {
    delete this.serverErrors['roleIds'];
    this.cdr.detectChanges();
  }

  /** The department's roles plus any current role of the employee the list doesn't include. */
  get roleOptions(): { id: string; label: string; isManagerRole: boolean }[] {
    const options = this.roles.map(r => ({ id: r.id, label: this.roleLabel(r), isManagerRole: !!r.isManagerRole }));
    for (const r of this.extraRoles) {
      options.push({ id: r.roleId, label: this.roleLabel(r), isManagerRole: !!r.isManagerRole });
    }
    return options;
  }

  private roleLabel(role: { name?: string; nameAr?: string; nameEn?: string }): string {
    return (this.currentLang === 'ar' ? role.nameAr : role.nameEn)
      || role.name
      || role.nameAr
      || role.nameEn
      || '';
  }

  private refreshExtraRoles(): void {
    const known = new Set(this.roles.map(r => r.id));
    const seen = new Set<string>();
    this.extraRoles = this.currentEmployeeRoles.filter(r => {
      if (!r?.roleId || known.has(r.roleId) || seen.has(r.roleId)) return false;
      seen.add(r.roleId);
      return true;
    });
  }

  loadRoles(): void {
    const deptId = this.data.fromAllEmployees ? this.selectedDept?.id : this.data.departmentId;
    if (!deptId) return;
    this.departmentService.getDepartmentRoles(deptId).subscribe({
      next: (roles) => {
        this.roles = roles;
        this.refreshExtraRoles();
        this.cdr.detectChanges();
      },
      error: () => this.toastr.error(this.translate.instant('d3.toast.errorOp'))
    });
  }

  /** Trigger text: every selected role's name, comma-separated. */
  getSelectedRoleName(): string {
    const ids: string[] = this.employeeForm.get('roleIds')?.value ?? [];
    const options = this.roleOptions;
    return ids
      .map(id => options.find(o => o.id === id)?.label)
      .filter((label): label is string => !!label)
      .join(this.currentLang === 'ar' ? '، ' : ', ');
  }

  saveEmployee(): void {
    if (this.data.fromAllEmployees && !this.selectedDept) {
      this.toastr.warning(
        this.translate.instant('d3.toast.selectDeptFirst')
      );
      return;
    }

    // The fresh details (and their stamp) are still loading — saving now would send the list row unchecked.
    if (this.isLoadingDetails || this.isSubmitting) return;

    if (this.employeeForm.valid) {
      const formData = this.employeeForm.value;
      const submissionData = {
        fullName: trimText(formData.fullName),
        email: formData.email,
        phoneNumber: this.phoneForSubmit(formData.phoneNumber),
        // Every selected role: the update replaces all of the employee's roles (BUG-4128).
        // Locked (own account): `value` skips a disabled control, so send its current roles unchanged (BUG-4476).
        roleIds: Array.from(new Set<string>(
          (this.ownRolesLocked ? this.employeeForm.get('roleIds')?.value : formData.roleIds) ?? []
        ))
      };

      const deptId = this.data.fromAllEmployees ? this.selectedDept!.id : this.data.departmentId;

      const request = this.data.employee
        ? this.departmentService.updateEmployee(deptId, this.data.employee.userId!, {
            ...submissionData,
            expectedConcurrencyStamp: this.concurrencyStamp
          })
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
          if (this.data.employee && isConcurrencyConflict(err)) {
            // Someone else saved this employee after the details were read: nothing was written.
            // Show the server's (localized) message and reload the details before another save.
            this.toastr.warning(conflictMessage(err, this.translate.instant('d3.toast.employeeConflict')));
            this.loadEmployeeDetails(true);
            this.cdr.detectChanges();
            return;
          }
          if (this.data.employee && isOwnRolesError(err)) {
            // Your own roles were changed (the row wasn't recognised as yours): say it under the
            // role field instead of a toast only, and lock the field back to the saved roles.
            this.serverErrors['roleIds'] = this.translate.instant('d3.teamManagement.addEmployeeDialog.ownRolesLocked');
            const roleControl = this.employeeForm.get('roleIds');
            roleControl?.setValue(employeeRoleIds({ roles: this.currentEmployeeRoles }));
            roleControl?.disable();
            this.ownRolesRefused = true;
            this.cdr.detectChanges();
            return;
          }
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
      // Only the phone is wrong: its own message is shown under it, so no "fill all required"
      // toast (every required field is filled) — just take the admin to the field (BUG-4409).
      const invalid = Object.entries(this.employeeForm.controls)
        .filter(([, control]) => control.enabled && control.invalid)
        .map(([name]) => name);
      if (invalid.length === 1 && invalid[0] === 'phoneNumber') {
        this.phoneInputRef?.nativeElement?.focus();
        return;
      }
      this.toastr.warning(
        this.translate.instant('d3.toast.fillAllRequired')
      );
    }
  }

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }
}

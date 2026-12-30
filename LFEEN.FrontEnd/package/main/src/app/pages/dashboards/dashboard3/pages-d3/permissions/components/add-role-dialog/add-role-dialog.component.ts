import { Component, Inject, ChangeDetectorRef, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { FormBuilder, FormGroup, ReactiveFormsModule } from '@angular/forms';
import { MatDialog, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DepartmentService, isConcurrencyConflict } from '../../../../services/department.service';
import { LoginService } from '../../../../services/login/login.service';
import { DepartmentRole, RolePayload } from '../../../../interfaces/department.model';
import { actionErrorMessage } from '../../../../utils/api-error.util';
import { applyRoleNameServerError, RoleNameField } from '../../../../utils/role-error.util';
import { roleNameValidators, trimRoleText } from '../../../../utils/role-name.validators';
import {
  GRANT_CROSS_DOMAIN_PERMISSION, apiFieldMessage, readAllowsBothDomains
} from '../../../../utils/permission-domain.util';
import { hasPermission } from 'src/app/guards/page-access';
import {
  DELETE_CONFIRM_A11Y, DeleteConfirmDialogComponent
} from '../../../team-management/components/delete-confirm-dialog/delete-confirm-dialog.component';

@Component({
  selector: 'app-add-role-dialog',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, ReactiveFormsModule, TranslateModule],
  templateUrl: './add-role-dialog.component.html',
  styleUrl: './add-role-dialog.component.scss'
})
export class AddRoleDialogComponent implements OnInit {
  roleForm: FormGroup;
  isSubmitting = false;
  showNameSecondary = false;
  showDescSecondary = false;

  private readonly dialog = inject(MatDialog);
  private readonly login = inject(LoginService);

  /** TAS-3649: Roles.GrantCrossDomain — needed to turn the Host/Ride exemption on (not off). */
  readonly canGrantCrossDomain = hasPermission(this.login.permissions(), GRANT_CROSS_DOMAIN_PERMISSION);
  /** The saved `allowsBothDomains` of the edited role; null when unknown (older API) or a new role. */
  private originalAllowsBoth: boolean | null = null;
  /** The server's refusal of the exemption change, shown under the switch. */
  crossDomainError: string | null = null;

  private get hasSecondaryName(): boolean {
    const r = this.data.role;
    if (!r) return false;
    // لو فيه قيمتين مختلفتين للعربي والانجليزي افتح الفيلدين تلقائياً
    return !!(r.nameEn && r.nameAr && r.nameEn !== r.nameAr);
  }

  private get hasSecondaryDesc(): boolean {
    const r = this.data.role;
    if (!r) return false;
    return !!(r.descriptionEn && r.descriptionAr && r.descriptionEn !== r.descriptionAr);
  }

  constructor(
    private fb: FormBuilder,
    private departmentService: DepartmentService,
    private translate: TranslateService,
    private cdr: ChangeDetectorRef,
    private toastr: ToastrService,
    public dialogRef: MatDialogRef<AddRoleDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: { departmentId?: string | null; role?: DepartmentRole; deptName?: string }
  ) {
    const lang = this.translate.currentLang || 'ar';
    const r = this.data.role;
    this.roleForm = this.fb.group({
      nameAr: [
        r?.nameAr || (lang === 'ar' ? r?.name : '') || '',
        lang === 'ar' ? roleNameValidators() : [] // BUG-5270: spaces only = required
      ],
      nameEn: [
        r?.nameEn || (lang === 'en' ? r?.name : '') || '',
        lang === 'en' ? roleNameValidators() : []
      ],
      descriptionAr: [r?.descriptionAr || (lang === 'ar' ? r?.description : '') || ''],
      descriptionEn: [r?.descriptionEn || (lang === 'en' ? r?.description : '') || ''],
      isManagerRole: [r?.isManagerRole ?? false],
      allowsBothDomains: [readAllowsBothDomains(r) ?? false]
    });
    this.originalAllowsBoth = r ? readAllowsBothDomains(r) : null;

    this.showNameSecondary = this.hasSecondaryName;
    this.showDescSecondary = this.hasSecondaryDesc;
  }

  ngOnInit(): void {
    if (this.data.role?.id) {
      this.departmentService.getRoleById(this.data.role.id).subscribe({
        next: (role) => {
          const lang = this.currentLang;
          this.roleForm.patchValue({
            nameAr: role.nameAr || (lang === 'ar' ? role.name : '') || '',
            nameEn: role.nameEn || (lang === 'en' ? role.name : '') || '',
            descriptionAr: role.descriptionAr || (lang === 'ar' ? role.description : '') || '',
            descriptionEn: role.descriptionEn || (lang === 'en' ? role.description : '') || '',
            isManagerRole: role.isManagerRole
          });
          // TAS-3649: the role's real exemption (the list row may be older or lack the field).
          const allowsBoth = readAllowsBothDomains(role);
          if (allowsBoth !== null) {
            this.originalAllowsBoth = allowsBoth;
            const control = this.roleForm.get('allowsBothDomains');
            if (!control?.dirty) control?.setValue(allowsBoth);
          }
          this.showNameSecondary = !!(role.nameEn && role.nameAr && role.nameEn !== role.nameAr);
          this.showDescSecondary = !!(role.descriptionEn && role.descriptionAr && role.descriptionEn !== role.descriptionAr);
          this.cdr.detectChanges();
        },
        error: () => {}
      });
    }
  }

  /**
   * TAS-3649: after a concurrent-change refusal, re-read the role's saved exemption (the typed name and
   * description stay as the admin left them) so the next save compares against the server's value.
   */
  private reloadRole(): void {
    const id = this.data.role?.id;
    if (!id) return;
    this.departmentService.getRoleById(id).subscribe({
      next: (role) => {
        const allowsBoth = readAllowsBothDomains(role);
        if (allowsBoth === null) return;
        this.originalAllowsBoth = allowsBoth;
        const control = this.roleForm.get('allowsBothDomains');
        if (!control?.dirty) control?.setValue(allowsBoth);
        this.cdr.detectChanges();
      },
      error: () => {}
    });
  }

  /** The current language's name/description are the main fields; the other language opens on demand. */
  get primaryNameField(): RoleNameField {
    return this.currentLang === 'ar' ? 'nameAr' : 'nameEn';
  }

  get secondaryNameField(): RoleNameField {
    return this.currentLang === 'ar' ? 'nameEn' : 'nameAr';
  }

  get isManager(): boolean {
    return !!this.roleForm.get('isManagerRole')?.value;
  }

  /** Compact switch writing the same control the slide toggle used. */
  toggleManager(): void {
    const control = this.roleForm.get('isManagerRole');
    control?.setValue(!control.value);
    control?.markAsDirty();
  }

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }

  // ── Host/Ride exemption (TAS-3649) ──

  get allowsBoth(): boolean {
    return !!this.roleForm.get('allowsBothDomains')?.value;
  }

  /**
   * Shown to admins who may grant it, and on a role that already has it (so anyone who can edit
   * the role sees it and may switch it off). Hidden otherwise: nothing changes for them.
   */
  get showCrossDomain(): boolean {
    return this.canGrantCrossDomain || this.originalAllowsBoth === true || this.allowsBoth;
  }

  /** Off and the admin can't grant it: the switch can't be turned on. */
  get crossDomainLocked(): boolean {
    return !this.allowsBoth && !this.canGrantCrossDomain;
  }

  toggleCrossDomain(): void {
    if (this.crossDomainLocked) return;
    const control = this.roleForm.get('allowsBothDomains');
    control?.setValue(!control.value);
    control?.markAsDirty();
    this.crossDomainError = null;
  }

  /**
   * What to send as `allowsBothDomains`: on an edit, the switch's value whenever the saved value is
   * known or the admin touched the switch (a rename then never reads as "switch it off"); on a new
   * role, only when switched on. Otherwise left out, as before.
   */
  private allowsBothForPayload(): boolean | undefined {
    const control = this.roleForm.get('allowsBothDomains');
    if (this.data.role) {
      return this.originalAllowsBoth !== null || control?.dirty ? this.allowsBoth : undefined;
    }
    return this.allowsBoth ? true : undefined;
  }

  nameInvalid(field: RoleNameField): boolean {
    const c = this.roleForm.get(field);
    return !!(c?.invalid && c?.touched);
  }

  /** Server message (e.g. duplicate name) wins over the local validation text. */
  nameError(field: RoleNameField): string {
    const c = this.roleForm.get(field);
    const server = c?.getError('serverError');
    if (server) return server;
    if (c?.hasError('required')) return this.translate.instant('d3.addRoleDialog.validation.nameRequired');
    if (c?.hasError('minlength')) return this.translate.instant('d3.addRoleDialog.validation.nameMinLength');
    return '';
  }

  save(): void {
    if (this.roleForm.invalid) {
      this.roleForm.markAllAsTouched();
      this.cdr.detectChanges();
      this.toastr.warning(
        this.translate.instant('d3.toast.fillRequired')
      );
      return;
    }

    // TAS-3649: switching the exemption off can be refused when employees rely on it — say so first.
    if (this.data.role && this.originalAllowsBoth === true && !this.allowsBoth) {
      this.dialog.open(DeleteConfirmDialogComponent, {
        width: '440px',
        data: {
          title: 'd3.addRoleDialog.crossDomainOffTitle',
          message: 'd3.addRoleDialog.crossDomainOffMessage',
          tone: 'warning',
          confirmLabel: 'd3.addRoleDialog.crossDomainOffConfirm'
        },
        panelClass: 'custom-confirm-dialog',
        ...DELETE_CONFIRM_A11Y
      }).afterClosed().subscribe(ok => { if (ok) this.submit(); });
      return;
    }

    this.submit();
  }

  private submit(): void {
    if (this.isSubmitting) return;
    this.isSubmitting = true;
    this.crossDomainError = null;
    // BUG-5270: names and descriptions without the spaces around them — in the request and in the
    // row handed back to the table.
    const v = {
      ...this.roleForm.value,
      nameAr: trimRoleText(this.roleForm.value.nameAr),
      nameEn: trimRoleText(this.roleForm.value.nameEn),
      descriptionAr: trimRoleText(this.roleForm.value.descriptionAr),
      descriptionEn: trimRoleText(this.roleForm.value.descriptionEn)
    };
    const allowsBothDomains = this.allowsBothForPayload();

    const payload: RolePayload = {
      nameAr: v.nameAr || v.nameEn,
      nameEn: v.nameEn || v.nameAr,
      descriptionAr: v.descriptionAr || v.descriptionEn,
      descriptionEn: v.descriptionEn || v.descriptionAr,
      isManagerRole: v.isManagerRole,
      ...(this.data.departmentId ? { departmentId: this.data.departmentId } : {}),
      ...(allowsBothDomains !== undefined ? { allowsBothDomains } : {})
    };

    const request = this.data.role
      ? this.departmentService.updateRole(this.data.role.id, payload)
      : this.departmentService.createRole(payload);

    request.subscribe({
      next: (response) => {
        this.isSubmitting = false;
        // Trust what the server saved, not what the form sent, so the table never shows
        // a manager flag that wasn't stored (BUG-2691).
        const savedIsManager: boolean =
          typeof response?.isManagerRole === 'boolean' ? response.isManagerRole : v.isManagerRole;
        if (savedIsManager !== v.isManagerRole) {
          this.toastr.warning(this.translate.instant('d3.toast.roleManagerNotSaved'));
        } else {
          this.toastr.success(
            this.translate.instant(this.data.role ? 'd3.toast.editRoleSuccess' : 'd3.toast.addRoleSuccess')
          );
        }
        // بعتت البيانات المحدثة للـ parent component
        // TAS-3649: the saved exemption: the server's answer, else what was sent, else unchanged.
        const savedAllowsBoth =
          readAllowsBothDomains(response) ?? allowsBothDomains ?? this.originalAllowsBoth ?? this.data.role?.allowsBothDomains;
        const updatedData = {
          ...this.data.role,
          ...v,
          isManagerRole: savedIsManager,
          allowsBothDomains: savedAllowsBoth,
          id: this.data.role?.id || response?.id
        };
        this.dialogRef.close(updatedData);
      },
      error: (err) => {
        this.isSubmitting = false;
        const field = applyRoleNameServerError(err, this.roleForm);
        const primary = this.currentLang === 'ar' ? 'nameAr' : 'nameEn';
        if (field && field !== primary) this.showNameSecondary = true;
        // TAS-3649: a refused exemption change (no Roles.GrantCrossDomain, or employees rely on it):
        // the message under the switch, and the switch back to the saved value (API guide 6.2).
        this.crossDomainError = apiFieldMessage(err, 'allowsBothDomains');
        if (this.crossDomainError && this.originalAllowsBoth !== null) {
          const control = this.roleForm.get('allowsBothDomains');
          control?.setValue(this.originalAllowsBoth);
          control?.markAsPristine();
        }
        // TAS-3649: a concurrent change (409): nothing was saved — re-read the role, the admin saves again.
        if (isConcurrencyConflict(err)) this.reloadRole();
        this.toastr.error(actionErrorMessage(err, this.translate, 'd3.toast.errorOp')); // BUG-3836
        this.cdr.detectChanges();
      }
    });
  }
}

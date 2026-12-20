import { Component, ChangeDetectorRef, OnInit, OnDestroy } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule, ReactiveFormsModule, FormBuilder, FormGroup, Validators } from '@angular/forms';
import { Router, ActivatedRoute } from '@angular/router';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { catchError, map, switchMap } from 'rxjs/operators';
import { forkJoin, Observable, of, Subscription, throwError } from 'rxjs';
import { ToastrService } from 'ngx-toastr';
import { DepartmentService } from '../../../../services/department.service';
import { LoginService } from '../../../../services/login/login.service';
import { PermissionGroup, RolePayload, RolePermission } from '../../../../interfaces/department.model';
import { extractApiErrorMessage, extractApiFieldErrors } from '../../../../utils/api-error.util';
import { buildPermissionTree, PermissionTreeGroup } from '../../../../utils/permission-tree.util';
import { resolveTransitiveImpliedIds } from '../../../../utils/permission-graph.util';

/** A top-level permission group from the catalog, shown as one card of the matrix. */
interface PermissionGroupCard {
  id: string;
  name: string;
  permissionIds: string[];
  enabled: boolean;
}

type DeptField = 'deptNameAr' | 'deptNameEn' | 'deptCode' | 'deptDescriptionAr' | 'deptDescriptionEn';

/** Same rules as the API's CreateDepartmentValidator. */
export const DEPT_NAME_MAX = 200;
export const DEPT_CODE_MAX = 100;
export const DEPT_DESCRIPTION_MAX = 1000;
export const DEPT_CODE_PATTERN = /^[A-Za-z][A-Za-z0-9._-]*$/;

/** Server field (lower-cased, e.g. "request.code") → form control. */
const SERVER_FIELD_MAP: Record<string, DeptField> = {
  code: 'deptCode',
  namear: 'deptNameAr',
  nameen: 'deptNameEn',
  descriptionar: 'deptDescriptionAr',
  descriptionen: 'deptDescriptionEn',
};

/** Reads the new department's id from either response shape (`{ id }` or `{ data: { id } }` / `{ data: id }`). */
export function readCreatedId(res: any): string | null {
  const id = res?.id ?? res?.data?.id ?? (typeof res?.data === 'string' ? res.data : null);
  return id ? String(id) : null;
}

@Component({
  selector: 'app-add-department',
  standalone: true,
  imports: [CommonModule, FormsModule, ReactiveFormsModule, MaterialModule, TablerIconsModule, TranslateModule, AppPluralPipe],
  templateUrl: './add-department.component.html',
  styleUrl: './add-department.component.scss'
})
export class AddDepartmentComponent implements OnInit, OnDestroy {
  readonly nameMax = DEPT_NAME_MAX;
  readonly codeMax = DEPT_CODE_MAX;
  readonly descriptionMax = DEPT_DESCRIPTION_MAX;

  form: FormGroup;
  isSubmitting = false;

  showDeptNameSecondary = false;
  showDeptDescSecondary = false;

  /** The real permission catalog, grouped by top-level permission group. */
  permissionGroups: PermissionGroupCard[] = [];
  isLoadingPerms = true;
  permsLoadError = false;
  private catalog: RolePermission[] = [];

  private readonly subs = new Subscription();

  constructor(
    private fb: FormBuilder,
    private router: Router,
    private route: ActivatedRoute,
    private translate: TranslateService,
    private cdr: ChangeDetectorRef,
    private toastr: ToastrService,
    private departmentService: DepartmentService,
    private loginService: LoginService
  ) {
    this.form = this.fb.group({
      deptNameAr: ['', [Validators.maxLength(DEPT_NAME_MAX)]],
      deptNameEn: ['', [Validators.maxLength(DEPT_NAME_MAX)]],
      deptCode: ['', [Validators.required, Validators.maxLength(DEPT_CODE_MAX), Validators.pattern(DEPT_CODE_PATTERN)]],
      deptDescriptionAr: ['', [Validators.maxLength(DEPT_DESCRIPTION_MAX)]],
      deptDescriptionEn: ['', [Validators.maxLength(DEPT_DESCRIPTION_MAX)]],
    });
  }

  ngOnInit(): void {
    this.updateNameValidators();
    this.loadPermissions();
    this.subs.add(this.translate.onLangChange.subscribe(() => {
      this.updateNameValidators();
      this.loadPermissions();
    }));
  }

  ngOnDestroy(): void {
    this.subs.unsubscribe();
  }

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }

  /** The name in the page's language is the required one; the other is copied from it when left empty. */
  private updateNameValidators(): void {
    const primary = this.form.get(this.currentLang === 'ar' ? 'deptNameAr' : 'deptNameEn')!;
    const secondary = this.form.get(this.currentLang === 'ar' ? 'deptNameEn' : 'deptNameAr')!;
    primary.setValidators([Validators.required, Validators.minLength(2), Validators.maxLength(DEPT_NAME_MAX)]);
    secondary.setValidators([Validators.maxLength(DEPT_NAME_MAX)]);
    primary.updateValueAndValidity();
    secondary.updateValueAndValidity();
  }

  loadPermissions(): void {
    const enabledIds = new Set(this.permissionGroups.filter(g => g.enabled).map(g => g.id));
    this.isLoadingPerms = true;
    this.permsLoadError = false;
    this.subs.add(
      forkJoin({
        perms: this.departmentService.getPermissions(),
        groups: this.departmentService.getAllPermissionGroupsForDropdown(),
      }).subscribe({
        next: ({ perms, groups }) => {
          this.catalog = perms ?? [];
          const tree: PermissionTreeGroup<RolePermission>[] = buildPermissionTree(
            this.catalog,
            (groups as PermissionGroup[]) ?? [],
            this.currentLang,
            this.translate.instant('d3.addRolePage.ungrouped')
          );
          this.permissionGroups = tree.map(g => ({
            id: g.id,
            name: g.name,
            permissionIds: g.allPerms.map(p => p.id),
            enabled: enabledIds.has(g.id),
          }));
          this.isLoadingPerms = false;
          this.cdr.detectChanges();
        },
        error: () => {
          this.permissionGroups = [];
          this.isLoadingPerms = false;
          this.permsLoadError = true;
          this.cdr.detectChanges();
        }
      })
    );
  }

  enableAll(): void {
    this.permissionGroups.forEach(g => g.enabled = true);
  }

  disableAll(): void {
    this.permissionGroups.forEach(g => g.enabled = false);
  }

  /** Every permission of the enabled groups, plus whatever those permissions imply. */
  private selectedPermissionIds(): string[] {
    const ids = new Set<string>();
    const byId = new Map(this.catalog.map(p => [p.id, p]));
    for (const group of this.permissionGroups.filter(g => g.enabled)) {
      for (const id of group.permissionIds) {
        ids.add(id);
        resolveTransitiveImpliedIds(id, x => byId.get(x)?.impliedPermissionIds).forEach(i => ids.add(i));
      }
    }
    return [...ids];
  }

  // ── Field errors ──

  invalid(field: DeptField): boolean {
    const c = this.form.get(field);
    return !!(c?.invalid && c?.touched);
  }

  /** The server's message wins; otherwise the first local rule that failed. */
  errorText(field: DeptField): string {
    const c = this.form.get(field);
    if (!c?.errors) return '';
    const server = c.getError('serverError');
    if (server) return server;
    const isName = field === 'deptNameAr' || field === 'deptNameEn';
    if (c.hasError('required')) {
      return this.translate.instant(field === 'deptCode' ? 'd3.addDepartment.codeRequired' : 'd3.addDepartment.nameRequired');
    }
    if (c.hasError('minlength')) return this.translate.instant('d3.addDepartment.nameMinLength');
    if (c.hasError('pattern')) return this.translate.instant('d3.addDepartment.codePattern');
    if (c.hasError('maxlength')) {
      const max = field === 'deptCode' ? DEPT_CODE_MAX : isName ? DEPT_NAME_MAX : DEPT_DESCRIPTION_MAX;
      return this.translate.instant('d3.addDepartment.maxLength', { max });
    }
    return '';
  }

  /**
   * Puts the API's rejection under the matching field (e.g. VALIDATION_ERROR on Request.Code,
   * or a duplicate code). Returns the messages that couldn't be placed on a field.
   */
  private applyServerErrors(err: any): string[] {
    const unplaced: string[] = [];
    const place = (field: DeptField, message: string) => {
      const control = this.form.get(field)!;
      control.setErrors({ ...(control.errors ?? {}), serverError: message });
      control.markAsTouched();
      if (field === (this.currentLang === 'ar' ? 'deptNameEn' : 'deptNameAr')) this.showDeptNameSecondary = true;
      if (field === (this.currentLang === 'ar' ? 'deptDescriptionEn' : 'deptDescriptionAr')) this.showDeptDescSecondary = true;
    };

    const fieldErrors = extractApiFieldErrors(err);
    for (const e of fieldErrors) {
      const key = e.field.split('.').pop() ?? '';
      const field = SERVER_FIELD_MAP[key];
      const message = e.message || err?.error?.message || '';
      if (field && message) place(field, message);
      else if (message && !unplaced.includes(message)) unplaced.push(message);
    }

    // A duplicate code comes back as an error code with a message but no field.
    if (fieldErrors.length === 0) {
      const code = String(err?.error?.errorCode ?? err?.error?.code ?? '');
      const message: string = err?.error?.message ?? '';
      if (message && /code/i.test(code)) place('deptCode', message);
      else if (message) unplaced.push(message);
    }
    return unplaced;
  }

  save(): void {
    if (this.isSubmitting || this.isLoadingPerms || this.permsLoadError) return;

    const code = String(this.form.get('deptCode')?.value ?? '').trim();
    if (code !== this.form.get('deptCode')?.value) this.form.get('deptCode')?.setValue(code);

    if (this.form.invalid) {
      this.form.markAllAsTouched();
      // The required name may sit in the hidden second-language box
      const secondaryName = this.currentLang === 'ar' ? 'deptNameEn' : 'deptNameAr';
      if (this.form.get(secondaryName)?.invalid) this.showDeptNameSecondary = true;
      this.toastr.warning(this.translate.instant('d3.toast.fillRequired'));
      return;
    }

    this.isSubmitting = true;
    const v = this.form.value;
    const nameAr = (v.deptNameAr || v.deptNameEn || '').trim();
    const nameEn = (v.deptNameEn || v.deptNameAr || '').trim();
    const descriptionAr = (v.deptDescriptionAr || v.deptDescriptionEn || '').trim();
    const descriptionEn = (v.deptDescriptionEn || v.deptDescriptionAr || '').trim();
    const managerId = this.loginService.currentUser()?.userId ?? '';
    const permissionIds = this.selectedPermissionIds();

    this.departmentService.createDepartment({ nameAr, nameEn, code, descriptionAr, descriptionEn, managerId }).pipe(
      // The department exists from here on: a failure below must never be reported as "not created".
      switchMap((res): Observable<{ roleError: any | null; noId: boolean }> => {
        if (permissionIds.length === 0) return of({ roleError: null, noId: false });
        const departmentId = readCreatedId(res);
        if (!departmentId) return of({ roleError: null, noId: true });
        const role: RolePayload = {
          nameAr,
          nameEn,
          descriptionAr: '',
          descriptionEn: '',
          departmentId,
          isManagerRole: false,
          permissionIds,
        };
        return this.departmentService.createRole(role).pipe(
          map(() => ({ roleError: null, noId: false })),
          catchError(roleError => of({ roleError, noId: false }))
        );
      }),
      catchError(err => throwError(() => ({ deptError: err })))
    ).subscribe({
      next: ({ roleError, noId }) => {
        this.isSubmitting = false;
        if (roleError || noId) {
          const reason = roleError ? extractApiErrorMessage(roleError, '') : '';
          this.toastr.warning(
            this.translate.instant('d3.addDepartment.roleFailed') + (reason ? ` ${reason}` : '')
          );
        } else {
          this.toastr.success(this.translate.instant('d3.toast.addDeptSuccess'));
        }
        this.router.navigate(['../'], { relativeTo: this.route });
      },
      error: ({ deptError }) => {
        this.isSubmitting = false;
        const unplaced = this.applyServerErrors(deptError);
        if (unplaced.length) {
          this.toastr.error(unplaced.join(' - '));
        } else if (!Object.keys(this.form.controls).some(k => this.form.get(k)?.hasError('serverError'))) {
          this.toastr.error(this.translate.instant('d3.toast.errorOp'));
        }
        this.cdr.detectChanges();
      }
    });
  }

  cancel(): void {
    this.router.navigate(['../'], { relativeTo: this.route });
  }
}

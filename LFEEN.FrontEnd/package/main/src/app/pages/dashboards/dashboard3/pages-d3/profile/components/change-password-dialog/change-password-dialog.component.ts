import { Component, ElementRef, Injector, afterNextRender, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule, FormBuilder, FormGroup, Validators, AbstractControl, ValidationErrors } from '@angular/forms';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { MatDialogRef } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { LoginService } from '../../../../services/login/login.service';
import { extractApiErrorMessage, extractApiFieldErrors } from '../../../../utils/api-error.util';
import { PASSWORD_RULES, PasswordRuleKey, passwordComplexityValidator } from '../../../../utils/password-rules.util';
import { FieldErrorDirective } from '../../../../directives/field-error.directive';

function passwordsMatchValidator(control: AbstractControl): ValidationErrors | null {
  const newPassword = control.get('newPassword')?.value;
  const confirmPassword = control.get('confirmPassword')?.value;
  return newPassword && confirmPassword && newPassword !== confirmPassword
    ? { passwordsMismatch: true }
    : null;
}

function notSameAsCurrentValidator(control: AbstractControl): ValidationErrors | null {
  const currentPassword = control.get('currentPassword')?.value;
  const newPassword = control.get('newPassword')?.value;
  return currentPassword && newPassword && currentPassword === newPassword
    ? { sameAsCurrent: true }
    : null;
}

/** API field names (lower-cased, see normalizeApiField) shown under their own input. */
const FIELD_CONTROLS: Record<string, 'currentPassword' | 'newPassword' | 'confirmPassword'> = {
  currentpassword: 'currentPassword',
  newpassword: 'newPassword',
  confirmpassword: 'confirmPassword',
};

/** Fields in on-screen order, with their input and error-message ids (see the template). */
const FIELD_ORDER = [
  { control: 'currentPassword', inputId: 'cp-current', errorId: 'cp-current-err' },
  { control: 'newPassword', inputId: 'cp-new', errorId: 'cp-new-err' },
  { control: 'confirmPassword', inputId: 'cp-confirm', errorId: 'cp-confirm-err' },
] as const;

@Component({
  selector: 'app-change-password-dialog',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, MaterialModule, TablerIconsModule, TranslateModule, FieldErrorDirective],
  templateUrl: './change-password-dialog.component.html',
  styleUrl: './change-password-dialog.component.scss'
})
export class ChangePasswordDialogComponent {
  private fb = inject(FormBuilder);
  private translate = inject(TranslateService);
  private loginService = inject(LoginService);
  private toastr = inject(ToastrService);
  private injector = inject(Injector);
  private host: HTMLElement = inject(ElementRef<HTMLElement>).nativeElement;
  public dialogRef = inject(MatDialogRef<ChangePasswordDialogComponent>);

  readonly passwordRules = PASSWORD_RULES;

  showCurrent = false;
  showNew = false;
  showConfirm = false;
  saving = false;

  form: FormGroup = this.fb.group(
    {
      currentPassword: ['', Validators.required],
      newPassword: ['', [Validators.required, passwordComplexityValidator]],
      confirmPassword: ['', Validators.required]
    },
    { validators: [passwordsMatchValidator, notSameAsCurrentValidator] }
  );

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  /** Show validation feedback for a control once the user has typed in it or left it. */
  showErrors(name: string): boolean {
    const control = this.form.get(name);
    return !!control && (control.dirty || control.touched);
  }

  isRuleMet(key: PasswordRuleKey): boolean {
    const value: string = this.form.get('newPassword')?.value ?? '';
    return PASSWORD_RULES.find((rule) => rule.key === key)!.test(value);
  }

  serverErrors(name: string): string[] {
    return this.form.get(name)?.errors?.['server'] ?? [];
  }

  /** True while any message shows under this field — the same conditions as the template (BUG-4210). */
  errorShown(name: 'currentPassword' | 'newPassword' | 'confirmPassword'): boolean {
    const control = this.form.get(name);
    if (control?.hasError('required') && control.touched) return true;
    if (this.serverErrors(name).length) return true;
    if (name === 'newPassword') return !!this.form.errors?.['sameAsCurrent'] && this.showErrors(name);
    if (name === 'confirmPassword') return !!this.form.errors?.['passwordsMismatch'] && this.showErrors(name);
    return false;
  }

  save(): void {
    // A second press while the request runs (the button is aria-disabled, not disabled,
    // so it keeps keyboard focus — BUG-4288) does nothing.
    if (this.saving) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return;
    }

    const { currentPassword, newPassword } = this.form.value;
    this.saving = true;

    this.loginService.changePassword(currentPassword, newPassword).subscribe({
      next: () => {
        this.saving = false;
        this.toastr.success(this.translate.instant('d3.profile.changePasswordDialog.success'));
        this.dialogRef.close();
      },
      error: (err) => {
        this.saving = false;
        if (this.showFieldErrors(err)) {
          this.focusFirstError();
          return;
        }
        const message = extractApiErrorMessage(
          err,
          this.translate.instant('d3.profile.changePasswordDialog.error')
        );
        this.toastr.error(message);
      }
    });
  }

  /**
   * After a server error, put the keyboard focus on the first field showing a message, so it
   * is read out with it (aria-describedby) and the user can fix it right away — otherwise focus
   * fell to <body> (BUG-4288). Runs once the message is drawn; scrolls just enough to show it.
   */
  private focusFirstError(): void {
    afterNextRender(
      () => {
        const field = FIELD_ORDER.find((f) => this.serverErrors(f.control).length);
        if (!field) return;
        this.host.querySelector<HTMLInputElement>(`#${field.inputId}`)?.focus({ preventScroll: true });
        this.host.querySelector<HTMLElement>(`#${field.errorId}`)?.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
      },
      { injector: this.injector }
    );
  }

  /**
   * Puts the server's field errors under their inputs (cleared as soon as the user edits
   * the field, since Angular re-runs the validators). Returns false when none matched a field.
   */
  private showFieldErrors(err: any): boolean {
    const messages = new Map<string, string[]>();
    for (const { field, message } of extractApiFieldErrors(err)) {
      const controlName = FIELD_CONTROLS[field];
      if (!controlName || !message) continue;
      messages.set(controlName, [...(messages.get(controlName) ?? []), message]);
    }
    messages.forEach((list, controlName) => {
      const control = this.form.get(controlName)!;
      control.setErrors({ ...(control.errors ?? {}), server: list });
      control.markAsTouched();
    });
    return messages.size > 0;
  }
}

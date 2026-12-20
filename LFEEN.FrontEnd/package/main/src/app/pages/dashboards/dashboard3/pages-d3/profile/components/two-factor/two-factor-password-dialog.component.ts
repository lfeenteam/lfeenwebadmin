import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Observable, finalize } from 'rxjs';
import { TwoFactorService, retryAfterSeconds } from '../../../../services/two-factor.service';
import { TwoFactorCodesResponse, TwoFactorMessageResponse } from '../../../../interfaces/two-factor.model';
import { extractApiErrorMessage } from '../../../../utils/api-error.util';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';

/** disable: turn 2FA off entirely · regenerate: replace the recovery codes. */
export type TwoFactorPasswordAction = 'disable' | 'regenerate';

export interface TwoFactorPasswordDialogData {
  action: TwoFactorPasswordAction;
}

/**
 * Both actions weaken or reset the account's protection, so the server asks for the
 * current password, not a 2FA code (TAS-2362). Closes with the server's response.
 */
@Component({
  selector: 'app-two-factor-password-dialog',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, MaterialModule, TablerIconsModule, TranslateModule],
  templateUrl: './two-factor-password-dialog.component.html',
  styleUrl: './two-factor-dialogs.scss',
})
export class TwoFactorPasswordDialogComponent {
  private api = inject(TwoFactorService);
  private translate = inject(TranslateService);
  readonly data = inject<TwoFactorPasswordDialogData>(MAT_DIALOG_DATA);
  readonly dialogRef = inject(
    MatDialogRef<TwoFactorPasswordDialogComponent, TwoFactorMessageResponse | TwoFactorCodesResponse>
  );

  readonly password = new FormControl('', { nonNullable: true });
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  showPassword = false;

  constructor() {
    this.password.valueChanges.subscribe(() => this.error.set(null));
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  /** Translation prefix for this action's texts. */
  get keys(): string {
    return `d3.profile.twoFactor.${this.data.action}Dialog`;
  }

  submit(): void {
    const password = this.password.value;
    if (!password || this.saving()) return;
    this.saving.set(true);
    this.error.set(null);

    const request$: Observable<TwoFactorMessageResponse | TwoFactorCodesResponse> =
      this.data.action === 'disable' ? this.api.disable(password) : this.api.regenerateRecoveryCodes(password);

    request$.pipe(finalize(() => this.saving.set(false))).subscribe({
      next: (response) => this.dialogRef.close(response),
      error: (err) => {
        const wait = retryAfterSeconds(err);
        this.error.set(
          wait !== null
            ? translatePlural(this.translate, 'd3.profile.twoFactor.errors.tooManyAttempts', wait)
            : extractApiErrorMessage(err, this.translate.instant('d3.toast.errorOp'))
        );
      },
    });
  }
}

import { Component, OnDestroy, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { finalize } from 'rxjs';
import { TwoFactorService, retryAfterSeconds } from '../../../../services/two-factor.service';
import { TwoFactorCodesResponse } from '../../../../interfaces/two-factor.model';
import { extractApiErrorMessage } from '../../../../utils/api-error.util';
import { sixDigitCodeControl } from './two-factor-form.util';
import { AppPluralPipe, translatePlural } from 'src/app/pipes/app-plural.pipe';

export interface EmailTwoFactorDialogData {
  email?: string;
}

const RESEND_SECONDS = 60;

/**
 * Turns on sign-in codes by email (TAS-2362): a code goes to the admin's own address
 * as the dialog opens, and confirming it enables the method.
 */
@Component({
  selector: 'app-email-two-factor-dialog',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, MaterialModule, TablerIconsModule, TranslateModule, AppPluralPipe],
  templateUrl: './email-two-factor-dialog.component.html',
  styleUrl: './two-factor-dialogs.scss',
})
export class EmailTwoFactorDialogComponent implements OnInit, OnDestroy {
  private api = inject(TwoFactorService);
  private translate = inject(TranslateService);
  readonly data = inject<EmailTwoFactorDialogData>(MAT_DIALOG_DATA, { optional: true }) ?? {};
  readonly dialogRef = inject(MatDialogRef<EmailTwoFactorDialogComponent, TwoFactorCodesResponse>);

  readonly sending = signal(false);
  readonly sent = signal(false);
  readonly resendIn = signal(0);
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly code = sixDigitCodeControl(() => this.error.set(null));

  private ticker?: ReturnType<typeof setInterval>;

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get codeValid(): boolean {
    return /^\d{6}$/.test(this.code.value);
  }

  ngOnInit(): void {
    this.ticker = setInterval(() => {
      if (this.resendIn() > 0) this.resendIn.update((s) => s - 1);
    }, 1000);
    this.sendCode();
  }

  ngOnDestroy(): void {
    clearInterval(this.ticker);
  }

  sendCode(): void {
    if (this.sending() || this.resendIn() > 0) return;
    this.sending.set(true);
    this.error.set(null);
    this.api
      .sendEmailSetupCode()
      .pipe(finalize(() => this.sending.set(false)))
      .subscribe({
        next: () => {
          this.sent.set(true);
          this.resendIn.set(RESEND_SECONDS);
        },
        error: (err) => {
          const wait = retryAfterSeconds(err);
          if (wait !== null) this.resendIn.set(wait);
          this.error.set(this.errorMessage(err, 'd3.profile.twoFactor.errors.sendFailed'));
        },
      });
  }

  enable(): void {
    if (!this.codeValid || this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    this.api
      .enableEmail(this.code.value)
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: (response) => this.dialogRef.close(response),
        error: (err) => {
          this.error.set(this.errorMessage(err, 'd3.profile.twoFactor.errors.enableFailed'));
          this.code.setValue('', { emitEvent: false });
        },
      });
  }

  private errorMessage(err: unknown, fallbackKey: string): string {
    const wait = retryAfterSeconds(err);
    return wait !== null
      ? translatePlural(this.translate, 'd3.profile.twoFactor.errors.tooManyAttempts', wait)
      : extractApiErrorMessage(err, this.translate.instant(fallbackKey));
  }
}

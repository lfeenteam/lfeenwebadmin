import { Component, ElementRef, Injector, OnInit, afterNextRender, inject, signal, viewChild } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ReactiveFormsModule } from '@angular/forms';
import { sixDigitCodeControl } from './two-factor-form.util';
import { renderBrandedQrDataUrl } from './qr-svg.util';
import { MatDialogRef } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { finalize } from 'rxjs';
import { TwoFactorService, retryAfterSeconds } from '../../../../services/two-factor.service';
import { CopyService } from '../../../../services/copy.service';
import { TwoFactorCodesResponse } from '../../../../interfaces/two-factor.model';
import { extractApiErrorMessage } from '../../../../utils/api-error.util';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';

/**
 * Turns on the authenticator app (TAS-2362): scan the QR (or type the key), then
 * confirm with a code. Closes with the enable response, or nothing when cancelled.
 */
@Component({
  selector: 'app-authenticator-setup-dialog',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, MaterialModule, TablerIconsModule, TranslateModule],
  templateUrl: './authenticator-setup-dialog.component.html',
  styleUrl: './two-factor-dialogs.scss',
})
export class AuthenticatorSetupDialogComponent implements OnInit {
  private api = inject(TwoFactorService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private copier = inject(CopyService);
  private injector = inject(Injector);
  private codeInput = viewChild<ElementRef<HTMLInputElement>>('codeInput');
  private codeError = viewChild<ElementRef<HTMLElement>>('codeError');
  readonly dialogRef = inject(MatDialogRef<AuthenticatorSetupDialogComponent, TwoFactorCodesResponse>);

  readonly loading = signal(true);
  readonly loadError = signal<string | null>(null);
  readonly qrDataUrl = signal<string | null>(null);
  readonly sharedKey = signal('');
  readonly saving = signal(false);
  readonly error = signal<string | null>(null);
  readonly keyCopied = signal(false);
  readonly code = sixDigitCodeControl(() => this.error.set(null));

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  /** The key in groups of four, easier to type by hand. */
  get groupedKey(): string {
    return this.sharedKey().replace(/(.{4})(?=.)/g, '$1 ');
  }

  get codeValid(): boolean {
    return /^\d{6}$/.test(this.code.value);
  }

  ngOnInit(): void {
    this.loadSetup();
  }

  loadSetup(): void {
    this.loading.set(true);
    this.loadError.set(null);
    this.api.setupAuthenticator().subscribe({
      next: async ({ sharedKey, authenticatorUri }) => {
        this.sharedKey.set(sharedKey);
        try {
          this.qrDataUrl.set(await renderBrandedQrDataUrl(authenticatorUri));
        } catch (err) {
          console.warn('Authenticator QR could not be drawn; the manual key still works.', err);
          this.qrDataUrl.set(null);
        }
        this.loading.set(false);
      },
      error: (err) => {
        this.loadError.set(extractApiErrorMessage(err, this.translate.instant('d3.profile.twoFactor.errors.setupFailed')));
        this.loading.set(false);
      },
    });
  }

  copyKey(): void {
    // Silent: this dialog has its own "copy the code by hand" message.
    if (!this.copier.copy(this.sharedKey(), { silent: true })) {
      this.toastr.error(this.translate.instant('d3.profile.twoFactor.copyFailed'));
      return;
    }
    this.keyCopied.set(true);
    setTimeout(() => this.keyCopied.set(false), 2000);
  }

  enable(): void {
    if (!this.codeValid || this.saving()) return;
    this.saving.set(true);
    this.error.set(null);
    this.api
      .enableAuthenticator(this.code.value)
      .pipe(finalize(() => this.saving.set(false)))
      .subscribe({
        next: (response) => this.dialogRef.close(response),
        error: (err) => {
          const wait = retryAfterSeconds(err);
          this.error.set(
            wait !== null
              ? translatePlural(this.translate, 'd3.profile.twoFactor.errors.tooManyAttempts', wait)
              : extractApiErrorMessage(err, this.translate.instant('d3.profile.twoFactor.errors.enableFailed'))
          );
          this.code.setValue('', { emitEvent: false });
          this.revealError();
        },
      });
  }

  /**
   * The code field sits at the bottom of a tall, scrolling content area, so the error line
   * that appears under it landed below the fold, behind the buttons (BUG-3866). Once it is
   * drawn: put the cursor back in the (now empty) field without jumping, then scroll the
   * content just enough to show the message.
   */
  private revealError(): void {
    afterNextRender(
      () => {
        this.codeInput()?.nativeElement.focus({ preventScroll: true });
        this.codeError()?.nativeElement.scrollIntoView?.({ block: 'nearest', behavior: 'smooth' });
      },
      { injector: this.injector }
    );
  }
}

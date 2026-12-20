import { Component, OnInit, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatDialog } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { ToastrService } from 'ngx-toastr';
import { LoginService } from '../../../../services/login/login.service';
import { TwoFactorService } from '../../../../services/two-factor.service';
import { LOW_RECOVERY_CODES, TwoFactorCodesResponse, TwoFactorStatus } from '../../../../interfaces/two-factor.model';
import type { TwoFactorPasswordAction } from './two-factor-password-dialog.component';

/**
 * "Two-step verification" card of the profile page (TAS-2362): the admin turns the
 * authenticator app and/or email codes on, sees how many recovery codes are left,
 * regenerates them, or turns 2FA off. Dialogs are loaded on demand.
 */
@Component({
  selector: 'app-two-factor-settings',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, TranslateModule, AppPluralPipe],
  templateUrl: './two-factor-settings.component.html',
  styleUrls: ['../../profile.component.scss', '../../profile-layout.scss', './two-factor-settings.component.scss'],
})
export class TwoFactorSettingsComponent implements OnInit {
  private api = inject(TwoFactorService);
  private dialog = inject(MatDialog);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private loginService = inject(LoginService);

  readonly status = signal<TwoFactorStatus | null>(null);
  readonly loading = signal(true);
  readonly loadError = signal(false);
  readonly lowCodes = LOW_RECOVERY_CODES;

  private get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  private get email(): string | undefined {
    return this.loginService.getUser()?.email ?? undefined;
  }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.loadError.set(false);
    this.api.getStatus().subscribe({
      next: (status) => {
        this.status.set(status);
        this.loading.set(false);
      },
      error: () => {
        this.loadError.set(true);
        this.loading.set(false);
      },
    });
  }

  async enableAuthenticator(): Promise<void> {
    const { AuthenticatorSetupDialogComponent } = await import('./authenticator-setup-dialog.component');
    const ref = this.dialog.open(AuthenticatorSetupDialogComponent, this.dialogConfig('480px'));
    ref.afterClosed().subscribe((result) => this.afterEnabled(result, 'd3.profile.twoFactor.authenticatorEnabled'));
  }

  async enableEmail(): Promise<void> {
    const { EmailTwoFactorDialogComponent } = await import('./email-two-factor-dialog.component');
    const ref = this.dialog.open(EmailTwoFactorDialogComponent, {
      ...this.dialogConfig('440px'),
      data: { email: this.email },
    });
    ref.afterClosed().subscribe((result) => this.afterEnabled(result, 'd3.profile.twoFactor.emailEnabled'));
  }

  async regenerate(): Promise<void> {
    const result = await this.askPassword('regenerate');
    if (!result) return;
    this.load();
    const codes = (result as TwoFactorCodesResponse).recoveryCodes;
    if (codes?.length) await this.showRecoveryCodes(codes);
  }

  async disable(): Promise<void> {
    const result = await this.askPassword('disable');
    if (!result) return;
    this.toastr.success(this.translate.instant('d3.profile.twoFactor.disabled'));
    this.load();
  }

  /** First method turned on → the codes come once and must be shown now; otherwise just confirm. */
  private async afterEnabled(result: TwoFactorCodesResponse | undefined, successKey: string): Promise<void> {
    if (!result) return;
    this.load();
    if (result.recoveryCodes?.length) {
      await this.showRecoveryCodes(result.recoveryCodes);
    }
    this.toastr.success(this.translate.instant(successKey));
  }

  private async showRecoveryCodes(codes: string[]): Promise<void> {
    const { RecoveryCodesDialogComponent } = await import('./recovery-codes-dialog.component');
    const ref = this.dialog.open(RecoveryCodesDialogComponent, {
      ...this.dialogConfig('480px'),
      disableClose: true, // only "I saved them" closes it
      data: { codes, email: this.email },
    });
    await new Promise<void>((resolve) => ref.afterClosed().subscribe(() => resolve()));
  }

  private async askPassword(action: TwoFactorPasswordAction) {
    const { TwoFactorPasswordDialogComponent } = await import('./two-factor-password-dialog.component');
    const ref = this.dialog.open(TwoFactorPasswordDialogComponent, {
      ...this.dialogConfig('440px'),
      data: { action },
    });
    return new Promise<unknown>((resolve) => ref.afterClosed().subscribe(resolve));
  }

  private dialogConfig(width: string) {
    return {
      width,
      maxWidth: 'calc(100vw - 32px)',
      panelClass: 'change-password-dialog-panel',
      direction: this.currentDir,
      autoFocus: 'first-tabbable' as const,
      // Every two-factor dialog puts this id on its heading.
      ariaLabelledBy: 'tf-dialog-title',
    };
  }
}

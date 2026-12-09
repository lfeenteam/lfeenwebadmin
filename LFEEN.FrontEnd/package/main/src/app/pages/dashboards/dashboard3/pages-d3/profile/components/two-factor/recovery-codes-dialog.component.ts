import { Component, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { CopyService } from '../../../../services/copy.service';

export interface RecoveryCodesDialogData {
  codes: string[];
  /** The admin's email, written in the downloaded file so they know which account it is. */
  email?: string;
}

/**
 * The one time the recovery codes are shown (TAS-2362): after the first 2FA method is
 * turned on, and after a regenerate. It can't be dismissed until the admin confirms
 * they saved them.
 */
@Component({
  selector: 'app-recovery-codes-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MaterialModule, TablerIconsModule, TranslateModule],
  templateUrl: './recovery-codes-dialog.component.html',
  styleUrls: ['./two-factor-dialogs.scss', './recovery-codes-dialog.component.scss'],
})
export class RecoveryCodesDialogComponent {
  readonly data = inject<RecoveryCodesDialogData>(MAT_DIALOG_DATA);
  private dialogRef = inject(MatDialogRef<RecoveryCodesDialogComponent>);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private copier = inject(CopyService);

  saved = false;
  readonly copied = signal(false);

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  private get fileText(): string {
    return [
      this.translate.instant('d3.profile.twoFactor.codesDialog.fileTitle'),
      ...(this.data.email ? [this.data.email] : []),
      new Date().toISOString().slice(0, 10),
      '',
      ...this.data.codes,
      '',
      this.translate.instant('d3.profile.twoFactor.codesDialog.fileNote'),
    ].join('\r\n');
  }

  copyAll(): void {
    // Silent: this dialog has its own "copy the codes by hand" message.
    if (!this.copier.copy(this.data.codes.join('\n'), { silent: true })) {
      this.toastr.error(this.translate.instant('d3.profile.twoFactor.copyFailed'));
      return;
    }
    this.copied.set(true);
    setTimeout(() => this.copied.set(false), 2000);
  }

  download(): void {
    const blob = new Blob([this.fileText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'lfeen-admin-recovery-codes.txt';
    document.body.appendChild(link);
    link.click();
    link.remove();
    setTimeout(() => URL.revokeObjectURL(url));
  }

  close(): void {
    if (this.saved) this.dialogRef.close();
  }
}

import { Component, ElementRef, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { A11yModule } from '@angular/cdk/a11y';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { AccountProfileChangesService } from '../../../../services/account-profile-changes.service';
import { BANK_UPDATE_REASON_MAX } from '../../../../interfaces/account-profile-change.model';

export interface RequestBankUpdateDialogData {
  accountId: string;
  accountName: string;
}

type DialogState = 'idle' | 'loading' | 'success' | 'error';

/**
 * BUG-1486: "Request a bank account update" — sends the owner a notification with the reason.
 * It changes nothing on the account; the owner submits a new IBAN from their app.
 */
@Component({
  selector: 'app-request-bank-update-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, A11yModule, TranslateModule, TablerIconsModule],
  templateUrl: './request-bank-update-dialog.component.html',
  styleUrl: './request-bank-update-dialog.component.scss'
})
export class RequestBankUpdateDialogComponent {
  private service = inject(AccountProfileChangesService);
  readonly dialogRef = inject(MatDialogRef<RequestBankUpdateDialogComponent>);
  readonly data = inject<RequestBankUpdateDialogData>(MAT_DIALOG_DATA);

  readonly reasonMax = BANK_UPDATE_REASON_MAX;
  reason = '';
  state: DialogState = 'idle';
  errorKey = 'common.errorOccurred';

  get isLoading(): boolean { return this.state === 'loading'; }
  get canSend(): boolean {
    const r = this.reason.trim();
    return !this.isLoading && !!r && r.length <= this.reasonMax;
  }

  @ViewChild('reasonInput') private reasonInput?: ElementRef<HTMLTextAreaElement>;
  @ViewChild('successEl') private successEl?: ElementRef<HTMLElement>;

  send(): void {
    if (!this.canSend) return;
    this.state = 'loading';
    this.service.requestBankUpdate(this.data.accountId, this.reason.trim()).subscribe({
      next: () => {
        this.state = 'success';
        // BUG-3632: the form (and the focused button) is replaced — move focus to the result, not <body>.
        this.focusAfterRender(() => this.successEl);
        setTimeout(() => this.dialogRef.close(true), 1700);
      },
      error: (err) => {
        this.state = 'error';
        // BUG-3632: the disabled controls dropped focus to <body>; return it to the reason to fix/retry.
        // The error itself is announced by its role="alert".
        this.focusAfterRender(() => this.reasonInput);
        const status = err?.status;
        this.errorKey = !navigator.onLine || status === 0 ? 'common.noInternet'
          : status === 403 ? 'd3.profileChanges.errors.forbidden'
          : status === 404 ? 'd3.profileChanges.errors.accountNotFound'
          : status === 400 ? 'd3.reviewAccount.bankUpdate.invalidReason'
          : 'common.errorOccurred';
      }
    });
  }

  /** Runs after the state change has rendered (controls re-enabled / result section in the DOM). */
  private focusAfterRender(target: () => ElementRef<HTMLElement> | undefined): void {
    setTimeout(() => target()?.nativeElement.focus());
  }
}

import { ChangeDetectorRef, Component, DestroyRef, ElementRef, ViewChild, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { A11yModule } from '@angular/cdk/a11y';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { AccountProfileChangesService } from '../../../../services/account-profile-changes.service';
import { BANK_UPDATE_REASON_MAX } from '../../../../interfaces/account-profile-change.model';
import { guardDialogDismiss } from 'src/app/utils/guard-dialog-dismiss.util';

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
  private cdr = inject(ChangeDetectorRef);
  /** Esc/backdrop can close the dialog while the request is in flight — then there's nothing to focus. */
  private destroyed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => this.destroyed = true);
    // Esc / backdrop ask first when a reason was typed and not sent; never mid-request (BUG-4246).
    guardDialogDismiss({
      dialogRef: this.dialogRef,
      isDirty: () => this.state !== 'success' && !!this.reason.trim(),
      isBusy: () => this.isLoading,
    });
  }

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
        const status = err?.status;
        const code: string | undefined = err?.error?.errorCode ?? err?.error?.code;
        this.errorKey = !navigator.onLine || status === 0 ? 'common.noInternet'
          // BUG-4199: the owner already submitted a new IBAN that waits for review
          : code === 'BANK_CHANGE_PENDING' || status === 409 ? 'd3.reviewAccount.bankUpdate.alreadyPending'
          : status === 403 ? 'd3.profileChanges.errors.forbidden'
          : status === 404 ? 'd3.profileChanges.errors.accountNotFound'
          : status === 400 ? 'd3.reviewAccount.bankUpdate.invalidReason'
          : 'common.errorOccurred';
        // BUG-3632: the disabled controls dropped focus to <body>; return it to the reason to fix/retry.
        // The error itself is announced by its role="alert".
        this.focusAfterRender(() => this.reasonInput);
      }
    });
  }

  /**
   * BUG-3632: focus the result of a state change once it is really on screen.
   * - detectChanges() renders now: with eventCoalescing the app's own render waits for the next
   *   animation frame, so a bare setTimeout could run first (success section not in the DOM yet).
   * - NgModel lifts [disabled] in a microtask after that render; the setTimeout runs after it,
   *   so the textarea is enabled by the time it's focused.
   */
  private focusAfterRender(target: () => ElementRef<HTMLElement> | undefined): void {
    if (this.destroyed) return;
    this.cdr.detectChanges();
    setTimeout(() => {
      if (!this.destroyed) target()?.nativeElement.focus();
    });
  }
}

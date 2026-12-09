import { Component, inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';

export interface CloseActivationRequestDialogData {
  contactName: string;
}

// The in-page confirmation before marking an activation request as Closed (never window.confirm).
// It only answers yes/no: the panel still makes the call, so its spinner and errors stay where they are.
@Component({
  selector: 'app-close-activation-request-dialog',
  standalone: true,
  imports: [TablerIconsModule, TranslateModule],
  template: `
    <div class="da-root da-dialog" [dir]="lang === 'en' ? 'ltr' : 'rtl'">
      <div class="da-dialog__head">
        <span class="da-dialog__icon danger"><i-tabler name="circle-x" class="icon-20"></i-tabler></span>
        <h2>{{ 'd3.demoAccounts.activation.closeConfirm.title' | translate }}</h2>
      </div>
      <div class="da-dialog__body">
        <p dir="auto">{{ 'd3.demoAccounts.activation.closeConfirm.body' | translate: { name: data.contactName } }}</p>
      </div>
      <div class="da-dialog__footer">
        <button type="button" class="da-btn" (click)="dialogRef.close(false)">
          {{ 'd3.demoAccounts.activation.closeConfirm.keep' | translate }}
        </button>
        <button type="button" class="da-btn danger" (click)="dialogRef.close(true)">
          <i-tabler name="circle-x" class="icon-16"></i-tabler>
          {{ 'd3.demoAccounts.activation.closeConfirm.confirm' | translate }}
        </button>
      </div>
    </div>
  `,
  styles: [`@use '../../demo-accounts';`]
})
export class CloseActivationRequestDialogComponent {
  readonly data = inject<CloseActivationRequestDialogData>(MAT_DIALOG_DATA);
  readonly dialogRef = inject(MatDialogRef<CloseActivationRequestDialogComponent, boolean>);
  readonly lang = inject(TranslateService).currentLang || 'ar';
}

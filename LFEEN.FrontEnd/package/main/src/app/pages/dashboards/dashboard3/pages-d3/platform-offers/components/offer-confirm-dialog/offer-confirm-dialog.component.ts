import { CommonModule } from '@angular/common';
import { Component, Inject } from '@angular/core';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';

export interface OfferConfirmDialogData {
  title: string;
  message: string;
  /** Values for the message's {{placeholders}} — optional, so plain messages are unchanged. */
  messageParams?: Record<string, unknown>;
  confirmLabel: string;
  icon: string;
  tone: 'success' | 'warning' | 'danger' | 'info';
}

@Component({
  selector: 'app-offer-confirm-dialog',
  standalone: true,
  imports: [CommonModule, TranslateModule, TablerIconsModule],
  templateUrl: './offer-confirm-dialog.component.html',
})
export class OfferConfirmDialogComponent {
  constructor(
    public dialogRef: MatDialogRef<OfferConfirmDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: OfferConfirmDialogData,
  ) {}
}

import { Component, Inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';

export type ConfirmTone = 'danger' | 'warning' | 'success' | 'info';

export interface DeleteConfirmDialogData {
  /** Translation key or already-translated text. */
  title: string;
  /** Translation key or already-translated text. */
  message: string;
  /** Colour and icon of the dialog. Default 'danger' (a delete). */
  tone?: ConfirmTone;
  /** Confirm button text. Default: "Delete" for danger, "Confirm" otherwise. */
  confirmLabel?: string;
  /** Overrides the tone's icon (a tabler icon name). */
  icon?: string;
  /** Optional summary of the item being acted on. */
  details?: { name: string; meta?: string; icon?: string };
  /** The admin types this word before the confirm button unlocks. */
  typeToConfirm?: string;
  /** Informational popup: show only the confirm button (no Cancel). Default false. */
  hideCancel?: boolean;
}

/**
 * BUG-4237: spread into every `dialog.open(DeleteConfirmDialogComponent, …)` config so the
 * dialog container (role="dialog") is named by the title and described by the message.
 */
export const DELETE_CONFIRM_A11Y = { ariaLabelledBy: 'd3c-title', ariaDescribedBy: 'd3c-message' } as const;

const TONE_ICONS: Record<ConfirmTone, string> = {
  danger: 'trash',
  warning: 'alert-triangle',
  success: 'circle-check',
  info: 'info-circle',
};

/** Shared confirmation popup (delete, activate, deactivate…). Closes with true on confirm. */
@Component({
  selector: 'app-delete-confirm-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslateModule, TablerIconsModule],
  templateUrl: './delete-confirm-dialog.component.html',
})
export class DeleteConfirmDialogComponent {
  typed = '';

  constructor(
    public dialogRef: MatDialogRef<DeleteConfirmDialogComponent>,
    @Inject(MAT_DIALOG_DATA) public data: DeleteConfirmDialogData
  ) {}

  get tone(): ConfirmTone {
    return this.data.tone ?? 'danger';
  }

  get icon(): string {
    return this.data.icon ?? TONE_ICONS[this.tone];
  }

  get confirmLabel(): string {
    return this.data.confirmLabel ?? (this.tone === 'danger' ? 'common.delete' : 'common.confirm');
  }

  get typedMismatch(): boolean {
    return !!this.data.typeToConfirm && this.typed.trim() !== this.data.typeToConfirm;
  }

  confirm(): void {
    if (this.typedMismatch) return;
    this.dialogRef.close(true);
  }
}

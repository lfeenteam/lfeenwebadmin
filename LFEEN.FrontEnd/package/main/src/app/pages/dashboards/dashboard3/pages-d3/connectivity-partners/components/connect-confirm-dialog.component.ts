import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule } from '@ngx-translate/core';
import { filter } from 'rxjs';

/** Spread into every dialog.open() of this dialog, so the screen reader names it by its title and reads the warning. */
export const CONNECT_CONFIRM_A11Y = {
  ariaLabelledBy: 'connect-confirm-title',
  ariaDescribedBy: 'connect-confirm-desc',
} as const;

export interface ConnectConfirmData {
  title: string;
  /** One paragraph per entry. */
  lines: string[];
  confirmLabel: string;
  tone?: 'default' | 'danger';
  icon?: string;
  /** A bulleted list under the lines (e.g. the missing certification steps, by name). */
  items?: string[];
  /** Monospace block under the lines (e.g. a key's client id). */
  detail?: string | null;
  /** A required text (reason / resolution). */
  text?: { label: string; max: number; required: boolean; placeholder?: string };
  /** The admin types this word to unlock the button (destructive actions). */
  typeToConfirm?: string;
  /** An optional checkbox, returned in the result. */
  checkbox?: { label: string; checked: boolean };
  /** A second, secondary way out besides cancel (e.g. "Open the report"). */
  altLabel?: string;
  /**
   * Which button gets focus when the dialog opens. Default 'confirm' (unchanged for the existing
   * callers). 'cancel' for a dialog opened from a menu item by keyboard, so a second Enter does not
   * confirm by mistake (BUG-4469).
   */
  initialFocus?: 'confirm' | 'cancel';
}

export interface ConnectConfirmResult {
  action: 'confirm' | 'alt';
  text: string;
  checked: boolean;
}

// Every confirmation of the connected-systems screens. Closed with undefined = cancelled.
@Component({
  selector: 'app-connect-confirm-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule],
  template: `
    <div class="da-root da-dialog">
      <div class="da-dialog__head">
        <span class="da-dialog__icon" [class.danger]="data.tone === 'danger'">
          <i-tabler [name]="data.icon || (data.tone === 'danger' ? 'alert-triangle' : 'help-circle')" class="icon-20"></i-tabler>
        </span>
        <h2 [id]="titleId">{{ data.title }}</h2>
      </div>

      <div class="da-dialog__body">
        <div class="cc-desc" [id]="descId">
          @for (line of data.lines; track $index) {
            <p>{{ line }}</p>
          }
        </div>

        @if (data.items?.length) {
          <ul class="cc-items">
            @for (item of data.items; track $index) { <li>{{ item }}</li> }
          </ul>
        }

        @if (data.detail) {
          <pre class="cc-detail" dir="ltr">{{ data.detail }}</pre>
        }

        @if (data.text; as t) {
          <div class="da-field">
            <label for="cc-text">{{ t.label }} @if (t.required) {<span class="req">*</span>}</label>
            <textarea id="cc-text" class="da-input" [maxLength]="t.max" [placeholder]="t.placeholder || ''"
                      [(ngModel)]="text" [class.invalid]="touched && textMissing"></textarea>
            <p class="da-helper"><span></span><span class="da-ltr">{{ text.length }} / {{ t.max }}</span></p>
            @if (touched && textMissing) {
              <p class="da-error">{{ 'd3.connect.validation.required' | translate }}</p>
            }
          </div>
        }

        @if (data.typeToConfirm) {
          <div class="da-field">
            <label for="cc-type">{{ 'd3.connect.confirm.typeToConfirm' | translate: { word: data.typeToConfirm } }}</label>
            <input id="cc-type" class="da-input da-mono" dir="ltr" autocomplete="off" [(ngModel)]="typed" />
          </div>
        }

        @if (data.checkbox; as c) {
          <label class="da-check">
            <input type="checkbox" [(ngModel)]="checked" />
            {{ c.label }}
          </label>
        }
      </div>

      <div class="da-dialog__footer">
        <button type="button" class="da-btn cc-cancel" [attr.cdkFocusInitial]="focusCancel ? '' : null"
                (click)="cancel()">{{ 'd3.connect.actions.cancel' | translate }}</button>
        @if (data.altLabel) {
          <button type="button" class="da-btn" (click)="close('alt')">{{ data.altLabel }}</button>
        }
        <button type="button" class="da-btn cc-confirm" [attr.cdkFocusInitial]="focusCancel ? null : ''"
                [class.primary]="data.tone !== 'danger'" [class.danger]="data.tone === 'danger'"
                [disabled]="typedMismatch" (click)="close('confirm')">
          {{ data.confirmLabel }}
        </button>
      </div>
    </div>
  `,
  styles: [`
    @use '../connect';
    /* Only groups the lines under one id for aria-describedby — keeps the body's flex gaps as before. */
    .cc-desc { display: contents; }
    .cc-items {
      margin: 0; padding: 12px 14px; padding-inline-start: 32px; border-radius: 12px; background: var(--d3-slate-50);
      border: 1px solid var(--d3-slate-200); font-size: 13px; font-weight: 600; line-height: 1.9; color: var(--d3-ink-900);
      max-height: 220px; overflow: auto;
    }
    .cc-detail {
      margin: 0; padding: 12px 14px; border-radius: 12px; background: var(--d3-slate-50);
      border: 1px solid var(--d3-slate-200); font-size: 12px; line-height: 1.7; white-space: pre-wrap;
      word-break: break-word; max-height: 220px; overflow: auto; color: var(--d3-ink-900);
    }
  `]
})
export class ConnectConfirmDialogComponent {
  readonly data = inject<ConnectConfirmData>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<ConnectConfirmDialogComponent, ConnectConfirmResult>);

  readonly titleId = CONNECT_CONFIRM_A11Y.ariaLabelledBy;
  readonly descId = CONNECT_CONFIRM_A11Y.ariaDescribedBy;
  readonly focusCancel = this.data.initialFocus === 'cancel';

  constructor() {
    // Opened with disableClose (a backdrop click must not dismiss it) — Esc still cancels, like the cancel button.
    this.ref.keydownEvents()
      .pipe(filter(e => e.key === 'Escape'), takeUntilDestroyed())
      .subscribe(() => this.cancel());
  }

  text = '';
  typed = '';
  checked = this.data.checkbox?.checked ?? false;
  touched = false;

  get textMissing(): boolean {
    return !!this.data.text?.required && !this.text.trim();
  }

  get typedMismatch(): boolean {
    return !!this.data.typeToConfirm && this.typed.trim() !== this.data.typeToConfirm;
  }

  cancel(): void {
    this.ref.close();
  }

  close(action: 'confirm' | 'alt'): void {
    if (action === 'confirm') {
      this.touched = true;
      if (this.textMissing || this.typedMismatch) return;
    }
    this.ref.close({ action, text: this.text.trim(), checked: this.checked });
  }
}

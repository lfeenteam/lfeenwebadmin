import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule } from '@ngx-translate/core';

export interface ConnectConfirmData {
  title: string;
  /** One paragraph per entry. */
  lines: string[];
  confirmLabel: string;
  tone?: 'default' | 'danger';
  icon?: string;
  /** Monospace block under the lines (e.g. the server's list of missing steps). */
  detail?: string | null;
  /** A required text (reason / resolution). */
  text?: { label: string; max: number; required: boolean; placeholder?: string };
  /** The admin types this word to unlock the button (destructive actions). */
  typeToConfirm?: string;
  /** An optional checkbox, returned in the result. */
  checkbox?: { label: string; checked: boolean };
  /** A second, secondary way out besides cancel (e.g. "Open the report"). */
  altLabel?: string;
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
        <h2>{{ data.title }}</h2>
      </div>

      <div class="da-dialog__body">
        @for (line of data.lines; track $index) {
          <p>{{ line }}</p>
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
        <button type="button" class="da-btn" (click)="cancel()">{{ 'd3.connect.actions.cancel' | translate }}</button>
        @if (data.altLabel) {
          <button type="button" class="da-btn" (click)="close('alt')">{{ data.altLabel }}</button>
        }
        <button type="button" class="da-btn" cdkFocusInitial
                [class.primary]="data.tone !== 'danger'" [class.danger]="data.tone === 'danger'"
                [disabled]="typedMismatch" (click)="close('confirm')">
          {{ data.confirmLabel }}
        </button>
      </div>
    </div>
  `,
  styles: [`
    @use '../connect';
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

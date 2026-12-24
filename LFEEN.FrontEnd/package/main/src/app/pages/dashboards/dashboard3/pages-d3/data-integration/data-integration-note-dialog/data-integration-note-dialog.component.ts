import { Component, inject } from '@angular/core';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';

export interface DataIntegrationNoteDialogData {
  /** Translation keys (or translated text). */
  title: string;
  message: string;
  label: string;
  confirmLabel: string;
  tone: 'danger' | 'success' | 'info';
  icon: string;
  /** Required = the confirm button stays off until something is written. */
  required: boolean;
  /** A one-line name (input) instead of a note (textarea). */
  singleLine?: boolean;
  value?: string;
  maxLength: number;
}

export const NOTE_DIALOG_A11Y = { ariaLabelledBy: 'di-note-title', ariaDescribedBy: 'di-note-message' } as const;

/**
 * One text before a step (TAS-3900): «جاهز» with a note for the host, «قفل الطلب» with the reason the host reads,
 * and a general mapping's name. Closes with the trimmed text ('' for an empty optional note), or undefined.
 */
@Component({
  selector: 'app-data-integration-note-dialog',
  standalone: true,
  imports: [FormsModule, TranslateModule, TablerIconsModule],
  template: `
    <section class="d3c d3c--{{ data.tone }}" role="dialog">
      <div class="d3c__body">
        <div class="d3c__head">
          <span class="d3c__icon"><i-tabler [name]="data.icon"></i-tabler></span>
          <button type="button" class="d3c__close" (click)="ref.close()" [attr.aria-label]="'common.close' | translate">
            <i-tabler name="x"></i-tabler>
          </button>
        </div>
        <div class="d3c__text">
          <h2 class="d3c__title" id="di-note-title">{{ data.title | translate }}</h2>
          <p class="d3c__message" id="di-note-message">{{ data.message | translate }}</p>
        </div>
        <div class="d3c__field">
          <label for="di-note-input">
            {{ data.label | translate }}
            @if (!data.required) { <span class="di-optional">({{ 'd3.dataIntegration.dialog.optional' | translate }})</span> }
          </label>
          @if (data.singleLine) {
            <input id="di-note-input" type="text" autocomplete="off" [maxlength]="data.maxLength"
                   [(ngModel)]="text" (keydown.enter)="confirm()" cdkFocusInitial />
          } @else {
            <textarea id="di-note-input" rows="4" [maxlength]="data.maxLength" [(ngModel)]="text" cdkFocusInitial></textarea>
          }
          <small class="di-counter">{{ text.length }} / {{ data.maxLength }}</small>
        </div>
      </div>
      <div class="d3c__footer">
        <button type="button" class="d3c__btn d3c__btn--primary" [disabled]="blocked" (click)="confirm()">
          {{ data.confirmLabel | translate }}
        </button>
        <button type="button" class="d3c__btn d3c__btn--ghost" (click)="ref.close()">{{ 'common.cancel' | translate }}</button>
      </div>
    </section>
  `,
  styles: [`
    .di-optional { color: var(--d3-ink-500); font-weight: 500; }
    .di-counter { align-self: flex-end; color: var(--d3-ink-500); font: 500 12px 'Cairo', sans-serif; font-variant-numeric: tabular-nums; }
    textarea {
      box-sizing: border-box; width: 100%; min-height: 96px; padding: 10px 14px; resize: vertical;
      border: 1px solid var(--d3-slate-300); border-radius: 12px; background: var(--d3-ink-0); color: var(--d3-slate-900);
      font: 500 14px/1.7 'Cairo', sans-serif; outline: none;
    }
    textarea:focus { border-color: var(--d3c-tone); box-shadow: 0 0 0 3px color-mix(in srgb, var(--d3c-tone) 18%, transparent); }
  `],
})
export class DataIntegrationNoteDialogComponent {
  readonly ref = inject(MatDialogRef<DataIntegrationNoteDialogComponent, string | undefined>);
  readonly data = inject<DataIntegrationNoteDialogData>(MAT_DIALOG_DATA);
  text = this.data.value ?? '';

  get blocked(): boolean {
    return this.data.required && !this.text.trim();
  }

  confirm(): void {
    if (this.blocked) return;
    this.ref.close(this.text.trim());
  }
}

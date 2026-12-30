import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DemoLeadsService } from '../../../../services/demo-leads.service';
import { FieldErrorDirective } from '../../../../directives/field-error.directive';
import {
  DEMO_LEAD_LIMITS,
  DEMO_LEAD_REJECT_REASONS,
  DemoLead,
  DemoLeadRejectReason
} from '../../../../interfaces/demo-lead.model';
import { readDemoError } from '../../demo-accounts.util';
import { LEAD_RELOAD_CODES, canSubmitReject, demoLeadErrorMessage, rejectNoteRequired } from '../demo-leads.util';

export interface RejectLeadDialogData {
  lead: DemoLead;
}

export type RejectLeadDialogResult =
  | { type: 'rejected'; lead: DemoLead }
  | { type: 'reload'; message: string };

// «رفض»: an internal reason (fake / duplicate / not_relevant / other — the last needs a note).
// Nothing is sent to the customer.
@Component({
  selector: 'app-reject-lead-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, FieldErrorDirective],
  template: `
    <form class="da-root da-dialog" novalidate [dir]="lang === 'en' ? 'ltr' : 'rtl'" (ngSubmit)="submit()">
      <div class="da-dialog__head">
        <span class="da-dialog__icon danger"><i-tabler name="circle-x" class="icon-20"></i-tabler></span>
        <h2>{{ 'd3.demoLeads.reject.title' | translate }}</h2>
      </div>

      <div class="da-dialog__body">
        @if (error) {
          <div class="da-alert danger" role="alert">
            <i-tabler name="alert-circle" class="icon-18"></i-tabler>
            <p>{{ error }}</p>
          </div>
        }

        <fieldset class="rl-reasons" [disabled]="submitting">
          <legend class="da-label">{{ 'd3.demoLeads.reject.reason' | translate }}</legend>
          @for (r of reasons; track r) {
            <label class="da-check">
              <input type="radio" name="reason" [value]="r" [(ngModel)]="reason" />
              {{ ('d3.demoLeads.rejectReasons.' + r) | translate }}
            </label>
          }
        </fieldset>

        <div class="da-field">
          <label for="rl-note">
            {{ 'd3.demoLeads.reject.note' | translate }}
            @if (noteRequired) { <span class="req">*</span> }
          </label>
          <textarea id="rl-note" name="note" class="da-input" rows="3" [maxLength]="limits.note"
                    [class.invalid]="showNoteError" [appFieldError]="showNoteError" fieldErrorId="rl-note-error"
                    [disabled]="submitting" [(ngModel)]="note"></textarea>
          @if (showNoteError) {
            <p id="rl-note-error" class="da-error" role="alert">{{ 'd3.demoLeads.reject.noteRequired' | translate }}</p>
          }
        </div>

        <div class="da-alert soft">
          <i-tabler name="info-circle" class="icon-18"></i-tabler>
          <p>{{ 'd3.demoLeads.reject.nothingSent' | translate }}</p>
        </div>
      </div>

      <div class="da-dialog__footer">
        <button type="button" class="da-btn" [disabled]="submitting" (click)="dialogRef.close()">
          {{ 'd3.demoAccounts.actions.cancel' | translate }}
        </button>
        <button type="submit" class="da-btn danger" [disabled]="submitting || !reason">
          @if (submitting) { <span class="da-spin"></span> }
          {{ 'd3.demoLeads.reject.confirm' | translate }}
        </button>
      </div>
    </form>
  `,
  styles: [`
    @use '../../demo-accounts';
    .rl-reasons { border: 0; margin: 0; padding: 0; display: flex; flex-direction: column; gap: 10px; }
    .rl-reasons legend { padding: 0; margin-bottom: 4px; font-size: 13px; font-weight: 700; color: var(--d3-ink-900); }
  `]
})
export class RejectLeadDialogComponent {
  readonly data = inject<RejectLeadDialogData>(MAT_DIALOG_DATA);
  readonly dialogRef = inject(MatDialogRef<RejectLeadDialogComponent, RejectLeadDialogResult>);
  private readonly service = inject(DemoLeadsService);
  private readonly translate = inject(TranslateService);

  readonly lang = this.translate.currentLang || 'ar';
  readonly reasons = DEMO_LEAD_REJECT_REASONS;
  readonly limits = DEMO_LEAD_LIMITS;

  reason: DemoLeadRejectReason | null = null;
  note = '';
  /** The note error shows once the admin tried to submit, not while typing. */
  tried = false;
  submitting = false;
  error: string | null = null;

  get noteRequired(): boolean {
    return rejectNoteRequired(this.reason);
  }

  get showNoteError(): boolean {
    return this.tried && this.noteRequired && !this.note.trim();
  }

  submit(): void {
    if (this.submitting) return;
    this.tried = true;
    if (!canSubmitReject(this.reason, this.note)) return;
    this.submitting = true;
    this.error = null;
    const note = this.note.trim();
    this.service.reject(this.data.lead.id, { reason: this.reason!, ...(note ? { note } : {}) }).subscribe({
      next: lead => this.dialogRef.close({ type: 'rejected', lead }),
      error: err => {
        this.submitting = false;
        const e = readDemoError(err);
        const message = demoLeadErrorMessage(e, this.translate);
        if (e.code && LEAD_RELOAD_CODES.has(e.code)) {
          this.dialogRef.close({ type: 'reload', message });
          return;
        }
        this.error = message;
      },
    });
  }
}

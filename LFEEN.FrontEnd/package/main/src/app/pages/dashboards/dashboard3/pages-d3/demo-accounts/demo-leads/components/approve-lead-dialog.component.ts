import { Component, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DemoLeadsService } from '../../../../services/demo-leads.service';
import { NumericInputDirective } from '../../../../directives/numeric-input.directive';
import { FieldErrorDirective } from '../../../../directives/field-error.directive';
import { DEMO_LIMITS } from '../../../../interfaces/demo-account.model';
import { ApproveDemoLeadRequest, DEMO_LEAD_LIMITS, DemoLead } from '../../../../interfaces/demo-lead.model';
import { readDemoError } from '../../demo-accounts.util';
import { LEAD_RELOAD_CODES, demoLeadErrorMessage, toPositiveInt } from '../demo-leads.util';

export interface ApproveLeadDialogData {
  lead: DemoLead;
}

export type ApproveLeadDialogResult =
  | { type: 'approved'; lead: DemoLead }
  /** Decided / changed elsewhere or erased: the page reloads the request. */
  | { type: 'reload'; message: string };

/** The approve body: only what the admin filled (the rest comes from the campaign or the defaults). */
export function buildApproveBody(v: {
  days: number | string | null;
  language: '' | 'ar' | 'en';
  subject: string;
  message: string;
  note: string;
}): ApproveDemoLeadRequest {
  const body: ApproveDemoLeadRequest = {};
  const days = toPositiveInt(v.days);
  if (days !== null) body.durationDays = days;
  if (v.language) body.invitationLanguage = v.language;
  if (v.subject.trim()) body.invitationSubject = v.subject.trim();
  if (v.message.trim()) body.invitationMessage = v.message.trim();
  if (v.note.trim()) body.note = v.note.trim();
  return body;
}

// «موافقة»: creates the trial account and emails it. Every field is optional. The dialog owns
// the call (spinner, inline errors, no automatic retry); pressing twice gets the same account.
@Component({
  selector: 'app-approve-lead-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule, NumericInputDirective, FieldErrorDirective],
  template: `
    <form class="da-root da-dialog" novalidate [dir]="lang === 'en' ? 'ltr' : 'rtl'" (ngSubmit)="submit()">
      <div class="da-dialog__head">
        <span class="da-dialog__icon success"><i-tabler name="circle-check" class="icon-20"></i-tabler></span>
        <h2>{{ 'd3.demoLeads.approve.title' | translate }}</h2>
      </div>

      <div class="da-dialog__body">
        <p>{{ 'd3.demoLeads.approve.text' | translate }}</p>

        @if (error) {
          <div class="da-alert danger" role="alert">
            <i-tabler name="alert-circle" class="icon-18"></i-tabler>
            <p>{{ error }}</p>
          </div>
        }

        <div class="da-alert soft">
          <i-tabler name="mail" class="icon-18"></i-tabler>
          <p>
            {{ 'd3.demoLeads.approve.sendTo' | translate }}
            <span class="da-ltr" dir="ltr">{{ data.lead.email }}</span>
          </p>
        </div>

        <div class="da-field">
          <label for="al-days">{{ 'd3.demoLeads.approve.days' | translate }}</label>
          <input id="al-days" name="days" type="text" class="da-input" dir="ltr" inputmode="numeric"
                 appNumericInput="decimal" [placeholder]="'d3.demoLeads.approve.daysPlaceholder' | translate"
                 [class.invalid]="!daysValid" [appFieldError]="!daysValid" fieldErrorId="al-days-err"
                 [disabled]="submitting" [(ngModel)]="days" />
          @if (!daysValid) {
            <p id="al-days-err" class="da-error" role="alert">{{ 'd3.demoLeads.approve.daysError' | translate: { min: limits.minDays, max: limits.maxDays } }}</p>
          } @else {
            <p class="da-helper">{{ 'd3.demoLeads.approve.daysHelp' | translate }}</p>
          }
        </div>

        <div class="da-field">
          <label for="al-lang">{{ 'd3.demoLeads.approve.language' | translate }}</label>
          <select id="al-lang" name="language" class="da-input" [disabled]="submitting" [(ngModel)]="language">
            <option value="">{{ 'd3.demoLeads.approve.languageDefault' | translate }}</option>
            <option value="ar">{{ 'd3.demoLeads.languages.ar' | translate }}</option>
            <option value="en">{{ 'd3.demoLeads.languages.en' | translate }}</option>
          </select>
        </div>

        <div class="da-field">
          <label for="al-subject">{{ 'd3.demoLeads.approve.subject' | translate }}</label>
          <input id="al-subject" name="subject" type="text" class="da-input" [maxLength]="leadLimits.invitationSubject"
                 [placeholder]="'d3.demoLeads.approve.subjectPlaceholder' | translate"
                 [disabled]="submitting" [(ngModel)]="subject" />
        </div>

        <div class="da-field">
          <label for="al-message">{{ 'd3.demoLeads.approve.message' | translate }}</label>
          <textarea id="al-message" name="message" class="da-input" rows="4" [maxLength]="leadLimits.invitationMessage"
                    [placeholder]="'d3.demoLeads.approve.messagePlaceholder' | translate"
                    [disabled]="submitting" [(ngModel)]="message"></textarea>
        </div>

        <div class="da-field">
          <label for="al-note">{{ 'd3.demoLeads.approve.note' | translate }}</label>
          <input id="al-note" name="note" type="text" class="da-input" [maxLength]="leadLimits.note"
                 [disabled]="submitting" [(ngModel)]="note" />
        </div>

        <p class="da-helper">{{ 'd3.demoLeads.approve.noCredentials' | translate }}</p>
      </div>

      <div class="da-dialog__footer">
        <button type="button" class="da-btn" [disabled]="submitting" (click)="dialogRef.close()">
          {{ 'd3.demoAccounts.actions.cancel' | translate }}
        </button>
        <button type="submit" class="da-btn primary" [disabled]="submitting || !daysValid">
          @if (submitting) { <span class="da-spin"></span> }
          {{ 'd3.demoLeads.approve.confirm' | translate }}
        </button>
      </div>
    </form>
  `,
  styles: [`@use '../../demo-accounts';`]
})
export class ApproveLeadDialogComponent {
  readonly data = inject<ApproveLeadDialogData>(MAT_DIALOG_DATA);
  readonly dialogRef = inject(MatDialogRef<ApproveLeadDialogComponent, ApproveLeadDialogResult>);
  private readonly service = inject(DemoLeadsService);
  private readonly translate = inject(TranslateService);

  readonly lang = this.translate.currentLang || 'ar';
  readonly limits = DEMO_LIMITS;
  readonly leadLimits = DEMO_LEAD_LIMITS;

  days: number | string | null = null;
  language: '' | 'ar' | 'en' = '';
  subject = '';
  message = '';
  note = '';

  submitting = false;
  error: string | null = null;

  /** Empty is fine (campaign / default duration); otherwise a whole number within the demo limits. */
  get daysValid(): boolean {
    if (this.days === null || String(this.days).trim() === '') return true;
    const n = toPositiveInt(this.days);
    return n !== null && n >= this.limits.minDays && n <= this.limits.maxDays;
  }

  submit(): void {
    if (this.submitting || !this.daysValid) return;
    this.submitting = true;
    this.error = null;
    const body = buildApproveBody({ days: this.days, language: this.language, subject: this.subject, message: this.message, note: this.note });
    this.service.approve(this.data.lead.id, body).subscribe({
      next: lead => this.dialogRef.close({ type: 'approved', lead }),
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

import { Component, OnDestroy, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Clipboard } from '@angular/cdk/clipboard';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';

export interface ConnectSecretData {
  mode: 'credential' | 'webhook';
  clientId?: string;
  secret: string;
}

/**
 * The only place a client secret / webhook secret is ever shown. It lives in this
 * component only: taken out of the dialog data on open, wiped on close — never stored,
 * logged or put in a URL. No backdrop / Esc: the button below is the only way out.
 */
@Component({
  selector: 'app-connect-secret-dialog',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule],
  template: `
    <div class="da-root da-dialog">
      <div class="da-dialog__head">
        <span class="da-dialog__icon success"><i-tabler name="key" class="icon-20"></i-tabler></span>
        <h2>{{ (mode === 'credential' ? 'd3.connect.secret.credentialTitle' : 'd3.connect.secret.webhookTitle') | translate }}</h2>
      </div>

      <div class="da-dialog__body">
        @if (clientId) {
          <div class="sd-row">
            <span class="sd-label">{{ 'd3.connect.credentials.clientId' | translate }}</span>
            <span class="sd-value da-mono" dir="ltr">{{ clientId }}</span>
            <button type="button" class="da-icon-btn" [class.copied]="copied === 'id'"
                    [attr.aria-label]="'d3.connect.actions.copy' | translate" (click)="copy('id')">
              <i-tabler [name]="copied === 'id' ? 'check' : 'copy'" class="icon-18"></i-tabler>
            </button>
          </div>
        }

        <div class="sd-row">
          <span class="sd-label">{{ (mode === 'credential' ? 'd3.connect.secret.clientSecret' : 'd3.connect.secret.webhookSecret') | translate }}</span>
          <span class="sd-value da-mono" dir="ltr">{{ secret || '—' }}</span>
          <button type="button" class="da-icon-btn" [class.copied]="copied === 'secret'" [disabled]="!secret"
                  [attr.aria-label]="'d3.connect.actions.copy' | translate" (click)="copy('secret')">
            <i-tabler [name]="copied === 'secret' ? 'check' : 'copy'" class="icon-18"></i-tabler>
          </button>
        </div>

        <div class="da-alert warning">
          <i-tabler name="alert-triangle" class="icon-18"></i-tabler>
          <p>{{ 'd3.connect.secret.onceWarning' | translate }}</p>
        </div>
        @if (mode === 'webhook') {
          <div class="da-alert info">
            <i-tabler name="info-circle" class="icon-18"></i-tabler>
            <p>{{ 'd3.connect.secret.webhookHint' | translate }}</p>
          </div>
        }
      </div>

      <div class="da-dialog__footer">
        <button type="button" class="da-btn primary" cdkFocusInitial (click)="close()">
          <i-tabler name="check" class="icon-18"></i-tabler>
          {{ 'd3.connect.secret.confirmClose' | translate }}
        </button>
      </div>
    </div>
  `,
  styles: [`
    @use '../connect';
    .sd-row {
      display: flex; align-items: center; gap: 10px; padding: 12px 14px; border-radius: 12px;
      background: var(--d3-slate-50); border: 1px solid var(--d3-slate-200);
    }
    .sd-label { font-size: 12px; font-weight: 700; color: var(--d3-ink-500); flex-shrink: 0; min-width: 90px; }
    .sd-value { flex: 1 1 auto; min-width: 0; font-size: 13px; font-weight: 700; color: var(--d3-ink-900); word-break: break-all; }
  `]
})
export class ConnectSecretDialogComponent implements OnDestroy {
  private readonly data = inject<ConnectSecretData>(MAT_DIALOG_DATA);
  private readonly ref = inject(MatDialogRef<ConnectSecretDialogComponent>);
  private readonly clipboard = inject(Clipboard);
  private readonly translate = inject(TranslateService);
  private readonly toastr = inject(ToastrService);

  readonly mode = this.data.mode;
  readonly clientId = this.data.clientId ?? '';
  secret = this.data.secret;
  copied: 'id' | 'secret' | null = null;
  private timer?: ReturnType<typeof setTimeout>;

  constructor() {
    // Drop the caller's reference so the secret only exists here.
    this.data.secret = '';
  }

  copy(key: 'id' | 'secret'): void {
    const value = key === 'id' ? this.clientId : this.secret;
    if (!value || !this.clipboard.copy(value)) {
      this.toastr.error(this.translate.instant('d3.connect.toasts.copyFailed'));
      return;
    }
    this.copied = key;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => (this.copied = null), 1800);
    this.toastr.success(this.translate.instant('d3.connect.toasts.copied'));
  }

  close(): void {
    this.secret = '';
    this.ref.close();
  }

  ngOnDestroy(): void {
    clearTimeout(this.timer);
    this.secret = '';
  }
}

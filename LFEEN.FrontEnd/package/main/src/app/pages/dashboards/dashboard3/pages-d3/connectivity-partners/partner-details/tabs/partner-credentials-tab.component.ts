import { Component, DestroyRef, EventEmitter, Input, Output, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { MatDialog } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { ConnectivityService } from '../../../../services/connectivity.service';
import { ConnectivityPartner, PartnerCredential } from '../../../../interfaces/connectivity.model';
import {
  ConnectConfirmData,
  ConnectConfirmDialogComponent,
  ConnectConfirmResult,
  CONNECT_CONFIRM_A11Y,
} from '../../components/connect-confirm-dialog.component';
import { ConnectSecretData, ConnectSecretDialogComponent } from '../../components/connect-secret-dialog.component';
import { connectDate, connectErrorMessage, readConnectError } from '../../connectivity.util';

@Component({
  selector: 'app-partner-credentials-tab',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule],
  template: `
    <div class="da-root cr">
      <section class="da-card">
        <div class="cr__head">
          <h3><i-tabler name="key" class="icon-18"></i-tabler>{{ 'd3.connect.credentials.title' | translate }}</h3>
          @if (canManage) {
            <button type="button" class="da-btn primary sm" [disabled]="creating" (click)="createKey()">
              @if (creating) { <span class="da-spin"></span> } @else { <i-tabler name="plus" class="icon-16"></i-tabler> }
              {{ 'd3.connect.credentials.new' | translate }}
            </button>
          }
        </div>
        <p class="cr__text">{{ 'd3.connect.credentials.rotateHint' | translate }}</p>

        <div class="table-box cards-on-mobile">
          <div class="table-responsive">
            <table class="table cn-table m-0">
              <thead>
                <tr>
                  <th>{{ 'd3.connect.credentials.clientId' | translate }}</th>
                  <th>{{ 'd3.connect.credentials.secretHint' | translate }}</th>
                  <th>{{ 'd3.connect.credentials.createdAt' | translate }}</th>
                  <th>{{ 'd3.connect.credentials.lastUsed' | translate }}</th>
                  <th>{{ 'd3.connect.credentials.state' | translate }}</th>
                  <th></th>
                </tr>
              </thead>
              <tbody>
                @for (c of partner.credentials; track c.id) {
                  <tr [class.cr__revoked]="!!c.revokedAtUtc">
                    <td class="cn-first"><span class="cn-cell da-mono" dir="ltr">{{ c.clientId }}</span></td>
                    <td>
                      <span class="mobile-field-label">{{ 'd3.connect.credentials.secretHint' | translate }}</span>
                      <span class="cn-cell da-mono" dir="ltr">{{ c.secretHint }}…</span>
                    </td>
                    <td>
                      <span class="mobile-field-label">{{ 'd3.connect.credentials.createdAt' | translate }}</span>
                      <span class="cn-cell da-ltr" dir="ltr">{{ date(c.createdAtUtc) }}</span>
                    </td>
                    <td>
                      <span class="mobile-field-label">{{ 'd3.connect.credentials.lastUsed' | translate }}</span>
                      <span class="cn-cell da-ltr" dir="ltr">{{ date(c.lastUsedAtUtc) }}</span>
                    </td>
                    <td>
                      <span class="mobile-field-label">{{ 'd3.connect.credentials.state' | translate }}</span>
                      @if (c.revokedAtUtc) {
                        <span class="cn-badge tone-red" [title]="date(c.revokedAtUtc)"><span class="dot"></span>{{ 'd3.connect.credentials.revoked' | translate }}</span>
                      } @else {
                        <span class="cn-badge tone-green"><span class="dot"></span>{{ 'd3.connect.credentials.active' | translate }}</span>
                      }
                    </td>
                    <td class="cn-actions-cell">
                      @if (canManage && !c.revokedAtUtc) {
                        <button type="button" class="da-btn sm danger-outline" [disabled]="busyId === c.id" (click)="revoke(c)">
                          {{ 'd3.connect.credentials.revoke' | translate }}
                        </button>
                      }
                    </td>
                  </tr>
                } @empty {
                  <tr><td colspan="6" class="cn-empty cr__empty">{{ 'd3.connect.credentials.empty' | translate }}</td></tr>
                }
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <section class="da-card">
        <h3><i-tabler name="webhook" class="icon-18"></i-tabler>{{ 'd3.connect.webhook.title' | translate }}</h3>
        <p class="cr__text">{{ 'd3.connect.webhook.desc' | translate }}</p>
        @if (!partner.webhookUrl) {
          <div class="da-alert info">
            <i-tabler name="info-circle" class="icon-18"></i-tabler>
            <p>{{ 'd3.connect.webhook.noUrl' | translate }}</p>
          </div>
        }
        @if (canManage) {
          <div>
            <button type="button" class="da-btn" [disabled]="rotating" (click)="rotateWebhook()">
              @if (rotating) { <span class="da-spin"></span> } @else { <i-tabler name="refresh" class="icon-18"></i-tabler> }
              {{ 'd3.connect.webhook.rotate' | translate }}
            </button>
          </div>
        }
      </section>
    </div>
  `,
  styles: [`
    @use '../../connect';
    .cr { display: flex; flex-direction: column; gap: 16px; }
    .cr__head { display: flex; align-items: center; justify-content: space-between; gap: 12px; flex-wrap: wrap;
      h3 { margin: 0; display: flex; align-items: center; gap: 8px; font-size: 15px; font-weight: 800; color: var(--d3-ink-900); } }
    .cr__text { margin: 0; font-size: 13px; font-weight: 600; color: var(--d3-slate-600); line-height: 1.8; }
    .cr__revoked td { opacity: 0.6; }
    .cr__empty { text-align: center !important; color: var(--d3-ink-500); font-size: 13px; font-weight: 600; padding: 24px !important; }
  `]
})
export class PartnerCredentialsTabComponent {
  @Input({ required: true }) partner!: ConnectivityPartner;
  @Input() canManage = false;
  @Output() changed = new EventEmitter<void>();

  private readonly destroyRef = inject(DestroyRef);
  private readonly dialog = inject(MatDialog);
  private readonly translate = inject(TranslateService);
  private readonly toastr = inject(ToastrService);
  private readonly service = inject(ConnectivityService);

  creating = false;
  rotating = false;
  busyId: string | null = null;

  date(v: string | null): string {
    return connectDate(v, this.translate.currentLang || 'ar');
  }

  createKey(): void {
    this.creating = true;
    this.service.createCredential(this.partner.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: cred => {
        this.creating = false;
        this.showSecret({ mode: 'credential', clientId: cred.clientId, secret: cred.clientSecret });
        cred.clientSecret = '';
      },
      error: err => {
        this.creating = false;
        this.toastr.error(connectErrorMessage(readConnectError(err), this.translate));
      },
    });
  }

  revoke(c: PartnerCredential): void {
    this.confirm({
      title: this.t('credentials.revokeTitle'),
      lines: [this.t('credentials.revokeConfirm')],
      detail: c.clientId,
      confirmLabel: this.t('credentials.revoke'),
      tone: 'danger',
      icon: 'key-off',
    }).subscribe(r => {
      if (r?.action !== 'confirm') return;
      this.busyId = c.id;
      this.service.revokeCredential(this.partner.id, c.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: () => {
          this.busyId = null;
          this.toastr.success(this.t('toasts.credentialRevoked'));
          this.changed.emit();
        },
        error: err => {
          this.busyId = null;
          this.toastr.error(connectErrorMessage(readConnectError(err), this.translate));
        },
      });
    });
  }

  rotateWebhook(): void {
    this.confirm({
      title: this.t('webhook.rotateTitle'),
      lines: [this.t('webhook.rotateConfirm')],
      confirmLabel: this.t('webhook.rotate'),
      tone: 'danger',
      icon: 'webhook',
    }).subscribe(r => {
      if (r?.action !== 'confirm') return;
      this.rotating = true;
      this.service.rotateWebhookSecret(this.partner.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: secret => {
          this.rotating = false;
          this.showSecret({ mode: 'webhook', secret });
        },
        error: err => {
          this.rotating = false;
          this.toastr.error(connectErrorMessage(readConnectError(err), this.translate));
        },
      });
    });
  }

  private showSecret(data: ConnectSecretData): void {
    this.dialog.open(ConnectSecretDialogComponent, {
      width: '560px',
      maxWidth: '94vw',
      disableClose: true,
      direction: this.translate.currentLang === 'en' ? 'ltr' : 'rtl',
      data,
    }).afterClosed().subscribe(() => this.changed.emit());
  }

  private confirm(data: ConnectConfirmData) {
    return this.dialog.open<ConnectConfirmDialogComponent, ConnectConfirmData, ConnectConfirmResult>(ConnectConfirmDialogComponent, {
      ...CONNECT_CONFIRM_A11Y,
      width: '500px',
      maxWidth: '94vw',
      disableClose: true,
      direction: this.translate.currentLang === 'en' ? 'ltr' : 'rtl',
      data,
    }).afterClosed();
  }

  private t(key: string): string {
    return this.translate.instant(`d3.connect.${key}`);
  }
}

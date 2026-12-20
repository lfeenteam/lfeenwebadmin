import { ChangeDetectorRef, Component, DestroyRef, ElementRef, EventEmitter, Input, Output, inject, viewChild } from '@angular/core';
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
import { captureDialogTrigger, refocusTriggerOr } from '../../../../../../../utils/dialog-trigger-focus.util';

@Component({
  selector: 'app-partner-credentials-tab',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule],
  template: `
    <div class="da-root cr">
      <section class="da-card">
        <div class="cr__head">
          <h3 #heading tabindex="-1"><i-tabler name="key" class="icon-18"></i-tabler>{{ 'd3.connect.credentials.title' | translate }}</h3>
          @if (canManage) {
            <button #newKeyBtn type="button" class="da-btn primary sm" [disabled]="creating" (click)="createKey()">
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
                  <th><span class="tw-sr-only">{{ 'common.actions' | translate }}</span></th>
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
                        <button type="button" class="da-btn sm danger-outline" [attr.data-cred-id]="c.id"
                                [disabled]="busyId === c.id" (click)="revoke(c)">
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
  private readonly cdr = inject(ChangeDetectorRef);
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly heading = viewChild<ElementRef<HTMLElement>>('heading');
  private readonly newKeyBtn = viewChild<ElementRef<HTMLElement>>('newKeyBtn');

  creating = false;
  rotating = false;
  busyId: string | null = null;

  date(v: string | null): string {
    return connectDate(v, this.translate.currentLang || 'ar');
  }

  createKey(): void {
    // BUG-4159: the button is disabled while the request runs, so focus falls to <body> before the
    // secret dialog opens — capture it now and focus it again ourselves when the dialog closes.
    const trigger = captureDialogTrigger();
    this.creating = true;
    this.service.createCredential(this.partner.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: cred => {
        this.creating = false;
        this.showSecret({ mode: 'credential', clientId: cred.clientId, secret: cred.clientSecret }, trigger);
        cred.clientSecret = '';
      },
      error: err => {
        this.creating = false;
        this.toastr.error(connectErrorMessage(readConnectError(err), this.translate));
        refocusTriggerOr(trigger, this.cdr, this.heading()?.nativeElement);
      },
    });
  }

  revoke(c: PartnerCredential): void {
    const trigger = captureDialogTrigger();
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
          // BUG-4159: a revoked key has no "revoke" button, so focus would fall to <body>. Show the row
          // as revoked now (the reload below confirms it) and move focus to the nearest key that can
          // still be revoked, else "new key", else the heading.
          const target = this.revokeFocusTarget(c);
          c.revokedAtUtc = new Date().toISOString();
          this.toastr.success(this.t('toasts.credentialRevoked'));
          refocusTriggerOr(target, this.cdr, this.newKeyBtn()?.nativeElement ?? this.heading()?.nativeElement);
          this.changed.emit();
        },
        error: err => {
          this.busyId = null;
          this.toastr.error(connectErrorMessage(readConnectError(err), this.translate));
          refocusTriggerOr(trigger, this.cdr, this.heading()?.nativeElement);
        },
      });
    });
  }

  /** The "revoke" button of the next active key after `c` (or the one before it), if any. */
  private revokeFocusTarget(c: PartnerCredential): HTMLElement | null {
    const list = this.partner.credentials ?? [];
    const i = list.findIndex(x => x.id === c.id);
    const active = (x: PartnerCredential) => x.id !== c.id && !x.revokedAtUtc;
    const next = list.slice(i + 1).find(active) ?? list.slice(0, Math.max(i, 0)).reverse().find(active);
    if (!next) return null;
    return Array.from(this.host.nativeElement.querySelectorAll<HTMLElement>('button[data-cred-id]'))
      .find(b => b.getAttribute('data-cred-id') === next.id) ?? null;
  }

  rotateWebhook(): void {
    const trigger = captureDialogTrigger();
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
          this.showSecret({ mode: 'webhook', secret }, trigger);
        },
        error: err => {
          this.rotating = false;
          this.toastr.error(connectErrorMessage(readConnectError(err), this.translate));
          refocusTriggerOr(trigger, this.cdr, this.heading()?.nativeElement);
        },
      });
    });
  }

  /**
   * The trigger was disabled while its request ran, so MatDialog may have recorded <body> as the
   * element to return to (BUG-4159) — restore focus to the captured trigger instead.
   */
  private showSecret(data: ConnectSecretData, trigger: HTMLElement | null): void {
    this.dialog.open(ConnectSecretDialogComponent, {
      width: '560px',
      maxWidth: '94vw',
      disableClose: true,
      restoreFocus: false,
      direction: this.translate.currentLang === 'en' ? 'ltr' : 'rtl',
      data,
    }).afterClosed().subscribe(() => {
      refocusTriggerOr(trigger, this.cdr, this.heading()?.nativeElement);
      this.changed.emit();
    });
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

import { Component, DestroyRef, EventEmitter, Input, OnChanges, Output, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';
import { ConnectivityService } from '../../../../services/connectivity.service';
import {
  ConnectivityPartner,
  PARTNER_LIMITS,
  PARTNER_STATUSES,
  PartnerBody,
  PartnerStatus,
} from '../../../../interfaces/connectivity.model';
import {
  ConnectConfirmData,
  ConnectConfirmDialogComponent,
  ConnectConfirmResult,
  CONNECT_CONFIRM_A11Y,
} from '../../components/connect-confirm-dialog.component';
import {
  certStepTitle,
  connectDate,
  connectErrorMessage,
  missingCertSteps,
  readConnectError,
} from '../../connectivity.util';
import { PARTNER_STATUS_TONES } from '../../connectivity.labels';
import type { PartnerTab } from '../partner-details.component';

@Component({
  selector: 'app-partner-status-tab',
  standalone: true,
  imports: [CommonModule, FormsModule, TablerIconsModule, TranslateModule],
  template: `
    <div class="da-root st">
      <section class="da-card">
        <h3><i-tabler name="toggle-right" class="icon-18"></i-tabler>{{ 'd3.connect.status.title' | translate }}</h3>

        @if (partner.status === 'Suspended') {
          <div class="da-alert danger">
            <i-tabler name="player-pause" class="icon-18"></i-tabler>
            <div class="da-alert__body">
              <p>{{ 'd3.connect.status.suspendedSince' | translate: { date: date(partner.suspendedAtUtc) } }}</p>
              @if (partner.suspendedReason) { <p dir="auto">{{ partner.suspendedReason }}</p> }
            </div>
          </div>
        }

        <div class="st__options" role="radiogroup" [attr.aria-label]="'d3.connect.status.title' | translate">
          @for (s of statuses; track s) {
            <label class="st__option" [class.on]="selected === s" [class.disabled]="!canManage || saving">
              <input type="radio" name="partner-status" [value]="s" [(ngModel)]="selected" [disabled]="!canManage || saving" />
              <span class="cn-badge" [ngClass]="tones[s]"><span class="dot"></span>{{ ('d3.connect.partnerStatus.' + s) | translate }}</span>
              <small>{{ ('d3.connect.status.hints.' + s) | translate }}</small>
            </label>
          }
        </div>

        @if (selected === 'Suspended' && partner.status !== 'Suspended') {
          <div class="da-field">
            <label for="st-reason">{{ 'd3.connect.status.reason' | translate }} <span class="req">*</span></label>
            <textarea id="st-reason" class="da-input" [maxLength]="reasonMax" [(ngModel)]="reason"
                      [class.invalid]="reasonTouched && !reason.trim()"></textarea>
            <p class="da-helper"><span></span><span class="da-ltr">{{ reason.length }} / {{ reasonMax }}</span></p>
            @if (reasonTouched && !reason.trim()) { <p class="da-error">{{ 'd3.connect.validation.required' | translate }}</p> }
          </div>
        }

        @if (partner.status === 'Suspended' && selected !== 'Suspended') {
          <div class="da-alert warning">
            <i-tabler name="alert-triangle" class="icon-18"></i-tabler>
            <p>{{ 'd3.connect.status.unsuspendWarning' | translate }}</p>
          </div>
        }

        @if (canManage) {
          <div class="st__actions">
            <button type="button" class="da-btn primary" [disabled]="saving || selected === partner.status" (click)="apply()">
              @if (saving) { <span class="da-spin"></span> }
              {{ 'd3.connect.status.apply' | translate }}
            </button>
          </div>
        }
      </section>

      @if (canManage) {
        <section class="da-card st__danger">
          <h3><i-tabler name="link-off" class="icon-18"></i-tabler>{{ 'd3.connect.status.revokeTitle' | translate }}</h3>
          <p class="st__text">{{ 'd3.connect.status.revokeDesc' | translate }}</p>
          @if (!hasConnections) {
            <div class="da-alert soft">
              <i-tabler name="info-circle" class="icon-18"></i-tabler>
              <p>{{ 'd3.connect.status.noActiveConnections' | translate }}</p>
            </div>
          }
          <div>
            <button type="button" class="da-btn danger-outline" [disabled]="revoking || !hasConnections" (click)="revokeAll()">
              @if (revoking) { <span class="da-spin"></span> } @else { <i-tabler name="link-off" class="icon-18"></i-tabler> }
              {{ 'd3.connect.status.revokeAction' | translate }}
            </button>
          </div>
        </section>
      }
    </div>
  `,
  styles: [`
    @use '../../connect';
    .st { display: flex; flex-direction: column; gap: 16px; }
    .st__options { display: grid; grid-template-columns: repeat(auto-fill, minmax(220px, 1fr)); gap: 10px; }
    .st__option {
      display: flex; flex-direction: column; align-items: flex-start; gap: 6px; padding: 12px 14px; border-radius: 12px;
      border: 1px solid var(--d3-slate-200); cursor: pointer; position: relative;
      input { position: absolute; opacity: 0; pointer-events: none; }
      small { font-size: 12px; font-weight: 600; color: var(--d3-ink-500); line-height: 1.6; }
      &.on { border-color: var(--d3-ink-900); background: var(--d3-slate-50); }
      &.disabled { cursor: default; }
      &:focus-within { outline: 2px solid var(--d3-slate-400); }
    }
    .st__actions { display: flex; justify-content: flex-end; }
    .st__text { margin: 0; font-size: 13px; font-weight: 600; color: var(--d3-slate-600); line-height: 1.8; }
    .st__danger { border-color: var(--d3-red-100); }
  `]
})
export class PartnerStatusTabComponent implements OnChanges {
  @Input({ required: true }) partner!: ConnectivityPartner;
  @Input() canManage = false;
  @Output() changed = new EventEmitter<ConnectivityPartner | null>();
  @Output() openTab = new EventEmitter<PartnerTab>();

  private readonly destroyRef = inject(DestroyRef);
  private readonly dialog = inject(MatDialog);
  private readonly translate = inject(TranslateService);
  private readonly toastr = inject(ToastrService);
  private readonly service = inject(ConnectivityService);

  readonly statuses = PARTNER_STATUSES;
  readonly tones = PARTNER_STATUS_TONES;
  readonly reasonMax = PARTNER_LIMITS.suspendedReason;

  selected: PartnerStatus = 'Sandbox';
  reason = '';
  reasonTouched = false;
  saving = false;
  revoking = false;

  ngOnChanges(): void {
    this.selected = this.partner.status;
    this.reason = '';
    this.reasonTouched = false;
  }

  /** Nothing to end when the system has no live links with hosts. */
  get hasConnections(): boolean {
    return (this.partner.activeConnections ?? 0) > 0;
  }

  date(v: string | null): string {
    return connectDate(v, this.translate.currentLang || 'ar');
  }

  apply(): void {
    if (this.selected === this.partner.status || this.saving) return;
    const target = this.selected;

    if (target === 'Suspended') {
      this.reasonTouched = true;
      if (!this.reason.trim()) return;
      this.confirm({
        title: this.t('status.suspendTitle'),
        lines: [this.t('status.suspendConfirm')],
        confirmLabel: this.t('status.suspendAction'),
        tone: 'danger',
        icon: 'player-pause',
      }).subscribe(r => {
        if (r?.action === 'confirm') this.send({ status: target, suspendedReason: this.reason.trim() });
      });
      return;
    }

    const wasSuspended = this.partner.status === 'Suspended';
    this.send({ status: target }, wasSuspended);
  }

  private send(body: PartnerBody, wasSuspended = false): void {
    this.saving = true;
    this.service.updatePartner(this.partner.id, body).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: p => {
        this.saving = false;
        this.toastr.success(this.t('toasts.statusChanged'));
        if (wasSuspended) this.toastr.info(this.t('status.unsuspendWarning'));
        this.changed.emit(p ?? null);
      },
      error: err => {
        this.saving = false;
        const e = readConnectError(err);
        if (e.code === 'PARTNER_NOT_CERTIFIED') {
          this.notCertified(body);
          return;
        }
        this.toastr.error(connectErrorMessage(e, this.translate));
      },
    });
  }

  /**
   * 409 PARTNER_NOT_CERTIFIED. The server's message is English for developers (step keys and an
   * API parameter), so the missing steps are named from the certification report instead.
   */
  private notCertified(body: PartnerBody): void {
    this.saving = true;
    this.service.certification(this.partner.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: report => {
        this.saving = false;
        this.askSkipCertification(body, missingCertSteps(report).map(s => certStepTitle(this.translate, s)));
      },
      // No report: the dialog still offers to open it or go on.
      error: () => {
        this.saving = false;
        this.askSkipCertification(body, []);
      },
    });
  }

  /** Show the missing steps; open the report or go on at our own risk. */
  private askSkipCertification(body: PartnerBody, missing: string[]): void {
    this.confirm({
      title: this.t('status.notCertifiedTitle'),
      lines: [this.t(missing.length ? 'status.notCertifiedDesc' : 'status.notCertifiedNoList')],
      items: missing,
      confirmLabel: this.t('status.skipCheck'),
      altLabel: this.t('status.openReport'),
      tone: 'danger',
      icon: 'certificate-off',
    }).subscribe(r => {
      if (r?.action === 'alt') this.openTab.emit('certification');
      if (r?.action === 'confirm') this.send({ ...body, skipCertificationCheck: true });
    });
  }

  revokeAll(): void {
    if (this.revoking || !this.hasConnections) return;
    this.confirm({
      title: this.t('status.revokeTitle'),
      lines: [this.t('status.revokeConfirm')],
      typeToConfirm: this.partner.code,
      confirmLabel: this.t('status.revokeAction'),
      tone: 'danger',
      icon: 'link-off',
    }).subscribe(r => {
      if (r?.action !== 'confirm') return;
      this.revoking = true;
      this.service.revokeConnections(this.partner.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: count => {
          this.revoking = false;
          // The count shown may be stale (links ended elsewhere meanwhile): 0 closed is not a success.
          if (count > 0) this.toastr.success(translatePlural(this.translate, 'd3.connect.toasts.connectionsRevoked', count));
          else this.toastr.info(this.t('status.noActiveConnections'));
          this.changed.emit(null);
        },
        error: err => {
          this.revoking = false;
          this.toastr.error(connectErrorMessage(readConnectError(err), this.translate));
        },
      });
    });
  }

  private confirm(data: ConnectConfirmData) {
    return this.dialog.open<ConnectConfirmDialogComponent, ConnectConfirmData, ConnectConfirmResult>(ConnectConfirmDialogComponent, {
      ...CONNECT_CONFIRM_A11Y,
      width: '520px',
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

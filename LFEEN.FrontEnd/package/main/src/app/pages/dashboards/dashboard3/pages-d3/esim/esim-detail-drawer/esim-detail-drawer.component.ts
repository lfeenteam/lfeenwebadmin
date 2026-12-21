import { Component, EventEmitter, HostListener, Input, OnChanges, OnDestroy, Output, SimpleChanges, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { A11yModule } from '@angular/cdk/a11y';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { format } from 'date-fns';
import { ar, enUS } from 'date-fns/locale';
import { formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { parseApiUtc } from 'src/app/utils/date-format.util';
import {
  EsimAdminActionKey, EsimDetail, EsimStateAction, EsimTimelineKey, esimAdminActionKey, esimDurationKey, esimIsClosed, esimIsUnlimited,
  esimStatusKey, esimSupportsStateActions,
} from '../interfaces/esim.model';
import { appLocale } from 'src/app/utils/locale-format.util';
import { CopyService } from '../../../services/copy.service';
import { nameInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';

interface JourneyStep {
  titleKey: string;
  icon: string;
  date: string | null;
  /** Translation key shown in place of the date (a step that has no date, e.g. a cancellation). */
  noteKey?: string;
  done: boolean;
  /** The last step once the SIM has expired or was cancelled (drawn in red). */
  end?: boolean;
}

/** One row of the support-actions log, ready to render. */
interface AdminLogEntry {
  /** null = an actionType we don't know yet; `label` then holds the raw value. */
  key: EsimAdminActionKey | null;
  label: string;
  icon: string;
  adminName: string;
  reason: string | null;
  amount: number | null;
  date: string | null;
}

const ADMIN_ACTION_ICONS: Record<EsimAdminActionKey, string> = {
  refund: 'receipt-refund',
  suspend: 'player-pause',
  unsuspend: 'player-play',
  revoke: 'trash',
  sms: 'message',
};

@Component({
  selector: 'app-esim-detail-drawer',
  standalone: true,
  imports: [CommonModule, A11yModule, TablerIconsModule, TranslateModule],
  templateUrl: './esim-detail-drawer.component.html',
  styleUrls: ['./esim-detail-drawer.component.scss', './esim-detail-drawer-layout.scss']
})
export class EsimDetailDrawerComponent implements OnChanges, OnDestroy {
  private readonly copier = inject(CopyService);
  private translate = inject(TranslateService);

  @Input() sim: EsimDetail | null = null;
  /** Esim.ManageState — shows the order refund button. */
  @Input() canRefund = false;
  /** Another action on a SIM is in flight. */
  @Input() busy = false;
  @Output() refund = new EventEmitter<void>();
  /** Suspend / unsuspend / revoke — the page runs the same flow as the row menu. */
  @Output() stateChange = new EventEmitter<EsimStateAction>();
  @Output() closed = new EventEmitter<void>();

  /** Same rules as the row menu. */
  get canSuspend(): boolean { return this.supportsState && this.sim?.statusBucket === 'Active'; }
  get canUnsuspend(): boolean { return this.supportsState && this.sim?.statusBucket === 'Suspended'; }
  get canRevoke(): boolean { return this.supportsState && !!this.sim && !esimIsClosed(this.sim.statusBucket); }
  /**
   * BUG-4532: an open SIM whose provider can't change state (eSIMerge) — the footer says why the
   * suspend / revoke buttons aren't there instead of letting the admin hit a 422.
   */
  get stateActionsUnavailable(): boolean {
    return !!this.sim && !this.supportsState && !esimIsClosed(this.sim.statusBucket);
  }
  private get supportsState(): boolean { return esimSupportsStateActions(this.sim); }

  /** True for a moment after the transaction number is copied (the icon turns into a check). */
  copied = false;
  private copyTimer?: ReturnType<typeof setTimeout>;

  copyTranNo(): void {
    const value = this.sim?.esimTranNo;
    if (!this.copier.copy(value)) return;
    this.copied = true;
    clearTimeout(this.copyTimer);
    this.copyTimer = setTimeout(() => (this.copied = false), 1600);
  }

  /** Gauge geometry (r = 40). */
  readonly gaugeLength = 2 * Math.PI * 40;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['sim']) {
      document.body.style.overflow = this.sim ? 'hidden' : '';
    }
  }

  ngOnDestroy(): void {
    document.body.style.overflow = '';
    clearTimeout(this.copyTimer);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.sim) this.close();
  }

  get currentLang(): string {
    return this.translate.currentLang || 'ar';
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get currencyIconSrc(): string {
    return this.currentLang === 'en'
      ? './assets/images/logos/saudi-riyal-en.svg'
      : './assets/images/logos/saudi-riyal.svg';
  }

  get initials(): string {
    return nameInitials(this.sim?.userName, { fallback: '-' });
  }

  /** Consumed share of the plan's data, 0–100 (pre-computed by the API). */
  get usagePercent(): number {
    return Math.min(100, Math.max(0, Math.round(this.sim?.usedPercent ?? 0)));
  }

  get durationKey(): string {
    return esimDurationKey(this.sim?.totalDuration ?? 0, this.sim?.durationUnit ?? '');
  }

  get statusKey(): string {
    return this.sim ? esimStatusKey(this.sim.statusBucket) : 'expired';
  }

  /** Translation segment under d3.esim.payment.* — also the pill's `pay-*` class. */
  get paymentStatusKey(): string {
    switch (this.sim?.paymentStatus) {
      case 'Paid':              return 'paid';
      case 'Authorized':        return 'authorized';
      case 'PartiallyRefunded': return 'partiallyRefunded';
      case 'Refunded':          return 'refunded';
      case 'Failed':            return 'failed';
      case 'Cancelled':         return 'cancelled';
      case 'CheckoutCreated':   return 'checkoutCreated';
      default:                  return 'other';
    }
  }

  get paymentStatusLabel(): string {
    const key = this.paymentStatusKey;
    return key === 'other' ? (this.sim?.paymentStatus ?? '') : this.translate.instant(`d3.esim.payment.${key}`);
  }

  // TAS-1816: usedPercent is null on Unlimited plans — that's "no cap", not "0% used".
  get isUnlimited(): boolean {
    return (!!this.sim && this.sim.usedPercent === null) || esimIsUnlimited(this.sim?.dataPlanLabel);
  }

  /** "8988240001928473" → "8988 2400 0192 8473". */
  get formattedIccid(): string {
    const iccid = (this.sim?.iccid ?? '').replace(/\s+/g, '');
    return iccid ? iccid.replace(/(.{4})(?=.)/g, '$1 ') : '-';
  }

  /** All four API steps, drawn as a horizontal stepper. */
  get journey(): JourneyStep[] {
    const s = this.sim;
    if (!s) return [];
    const at = (key: EsimTimelineKey) => s.timeline?.find(t => t.key === key)?.atUtc ?? null;
    const installedAt = at('installed') ?? s.installedAtUtc;
    const activatedAt = at('activated') ?? s.activatedAtUtc;
    return [
      { titleKey: 'd3.esim.layout.stepPurchased', icon: 'shopping-cart', date: this.fmtShort(at('purchased') ?? s.createdAtUtc), done: true },
      { titleKey: 'd3.esim.layout.stepInstalled', icon: 'download', date: this.fmtShort(installedAt), done: !!installedAt },
      { titleKey: 'd3.esim.layout.stepActivated', icon: 'bolt', date: this.fmtShort(activatedAt), done: !!activatedAt },
      this.lastStep(s, at, !!activatedAt),
    ];
  }

  /**
   * expiresAtUtc means the plan's end only once the SIM was activated; before that it's the
   * last day to install / activate it (the API's `installDeadline`), so it's never "ended".
   */
  private lastStep(s: EsimDetail, at: (key: EsimTimelineKey) => string | null, activated: boolean): JourneyStep {
    // The provider cancelled it before activation — the deadline date means nothing any more.
    if (s.statusBucket === 'Cancelled') {
      return { titleKey: 'd3.esim.layout.stepCancelled', icon: 'ban', date: null, noteKey: 'd3.esim.layout.cancelledByProvider', done: false, end: true };
    }
    const deadline = !!s.timeline?.some(t => t.key === 'installDeadline')
      || (!activated && !!s.neverActivated);
    if (deadline) {
      const date = this.fmtShort(at('installDeadline') ?? at('expires') ?? s.expiresAtUtc);
      return { titleKey: 'd3.esim.layout.stepInstallDeadline', icon: 'hourglass', date, done: false };
    }
    const expired = s.statusBucket === 'Expired';
    return { titleKey: 'd3.esim.layout.stepExpires', icon: 'flag', date: this.fmtShort(at('expires') ?? s.expiresAtUtc), done: expired, end: expired };
  }

  /** Share of the line between the first and the last step that is done (0–100). */
  get journeyFill(): number {
    const steps = this.journey;
    const last = steps.map(s => s.done).lastIndexOf(true);
    return steps.length > 1 ? (Math.max(0, last) / (steps.length - 1)) * 100 : 0;
  }

  get expiryDate(): string | null {
    return this.fmtDate(this.sim?.expiresAtUtc ?? null);
  }

  /** Refunded share of the order total, 0–100. */
  get refundedPercent(): number {
    const s = this.sim;
    return s && s.totalSar > 0 ? Math.min(100, (s.refundedSar / s.totalSar) * 100) : 0;
  }

  private fmtShort(value: string | null): string | null {
    const date = parseApiUtc(value);
    return date ? format(date, 'd MMM yyyy', { locale: this.currentLang === 'en' ? enUS : ar }) : null;
  }

  /** Support actions (refund / suspend / revoke / SMS…), newest first as the API sends them. */
  get adminLog(): AdminLogEntry[] {
    return (this.sim?.adminActions ?? []).map(a => {
      const key = esimAdminActionKey(a.actionType);
      return {
        key,
        label: key ? this.translate.instant(`d3.esim.adminLog.types.${key}`) : (a.actionType || '-'),
        icon: key ? ADMIN_ACTION_ICONS[key] : 'history',
        adminName: a.adminName?.trim() || a.adminUserId || this.translate.instant('d3.esim.adminLog.unknownAdmin'),
        reason: a.reason?.trim() || null,
        amount: a.amount ?? null,
        date: this.fmtDateTime(a.createdAtUtc),
      };
    });
  }

  fmt(value: number): string {
    return formatLocalizedNumber(value, this.currentLang);
  }

  fmtAmount(value: number): string {
    return value.toLocaleString(appLocale(this.currentLang), {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
  }

  close(): void {
    this.closed.emit();
  }

  private fmtDate(value: string | null): string | null {
    const date = parseApiUtc(value);
    return date ? format(date, 'd MMMM yyyy', { locale: this.currentLang === 'en' ? enUS : ar }) : null;
  }

  private fmtDateTime(value: string | null): string | null {
    const date = parseApiUtc(value);
    const en = this.currentLang === 'en';
    return date ? format(date, en ? 'd MMM yyyy, HH:mm' : 'd MMM yyyy، HH:mm', { locale: en ? enUS : ar }) : null;
  }
}

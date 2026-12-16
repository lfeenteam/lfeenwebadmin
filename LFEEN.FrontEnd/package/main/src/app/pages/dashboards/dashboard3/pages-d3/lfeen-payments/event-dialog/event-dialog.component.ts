import { ChangeDetectorRef, Component, DestroyRef, ElementRef, EventEmitter, HostListener, Input, OnInit, Output, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { A11yModule } from '@angular/cdk/a11y';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { LfeenPaymentsService } from '../../../services/lfeen-payments.service';
import { LoginService } from '../../../services/login/login.service';
import { CopyService } from '../../../services/copy.service';
import { transportErrorMessage } from '../../../utils/transport-error.util';
import {
  EVENT_DISPLAY_STATUSES, PayEvent, isUncertainWrite, lfeenAbilities, lpDate, lpErrorKey, lpEventStatus, lpRelative, lpTone, lpValueKey,
  prettyJson,
} from '../lfeen-payments.model';
import { lpFocusAfterRender } from '../lp-focus';

/**
 * One event (contract v2 §9.2): delivery state, attempts, last error, and the payload exactly as
 * the system receives it. «إعادة الإرسال» (§9.3) shows only when `canRedeliver` and the admin
 * holds LfeenPayments.Operations, and asks first: the system may then get an event older than
 * ones it already received. Never retried on its own.
 */
@Component({
  selector: 'app-lp-event-dialog',
  standalone: true,
  imports: [CommonModule, A11yModule, TablerIconsModule, TranslateModule],
  templateUrl: './event-dialog.component.html',
  styleUrl: './event-dialog.component.scss',
})
export class LpEventDialogComponent implements OnInit {
  private service = inject(LfeenPaymentsService);
  private translate = inject(TranslateService);
  private login = inject(LoginService);
  private copier = inject(CopyService);
  private destroyRef = inject(DestroyRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private cdr = inject(ChangeDetectorRef);
  private destroyed = false;

  constructor() {
    this.destroyRef.onDestroy(() => (this.destroyed = true));
  }

  /** The row the dialog opened from — shown at once while the detail loads. */
  @Input({ required: true }) event!: PayEvent;
  @Input() dir: 'rtl' | 'ltr' = 'rtl';
  /** Opened from a row's «إعادة الإرسال»: start on the confirmation step. */
  @Input() startConfirming = false;
  @Output() closed = new EventEmitter<void>();
  /** The event after a redelivery, so the opener can update its row. */
  @Output() redelivered = new EventEmitter<PayEvent>();

  payload = '';
  loading = true;
  loadError: string | null = null;

  confirming = false;
  busy = false;
  error: string | null = null;
  done = false;

  ngOnInit(): void {
    this.confirming = this.startConfirming && this.canRedeliver;
    this.load();
  }

  get lang(): string {
    return this.translate.currentLang || 'ar';
  }

  get canRedeliver(): boolean {
    return !!this.event.canRedeliver && lfeenAbilities(this.login.permissions()).operations;
  }

  load(): void {
    this.loading = true;
    this.loadError = null;
    this.service.event(this.event.publicId || this.event.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: d => {
        this.loading = false;
        if (d?.event) this.event = { ...this.event, ...d.event };
        this.payload = prettyJson(d?.payload);
      },
      error: err => {
        this.loading = false;
        const key = lpErrorKey(err, 'event');
        this.loadError = key ? this.translate.instant(key)
          : transportErrorMessage(err, this.translate) ?? this.translate.instant('d3.lfeenPayments.errors.generic');
      },
    });
  }

  /**
   * The drawer's «إعادة الإرسال» opens the confirmation step. Its footer is replaced, so the
   * pressed button leaves the DOM — focus goes to «تأكيد إعادة الإرسال» (BUG-3734).
   */
  startConfirm(): void {
    if (this.busy || !this.canRedeliver) return;
    this.confirming = true;
    this.error = null;
    this.focusAfterRender('[data-ev-confirm]');
  }

  /**
   * The confirm button stays focusable while the call runs (aria-disabled, guarded here), so focus
   * isn't lost (BUG-4112). Sent: the confirmation footer goes away, so focus goes to «إغلاق».
   * Failed: back on the confirm button.
   */
  redeliver(): void {
    if (this.busy || !this.canRedeliver) return;
    this.busy = true;
    this.error = null;
    this.service.redeliverEvent(this.event.publicId || this.event.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: ev => {
        this.busy = false;
        this.confirming = false;
        this.done = true;
        this.event = { ...this.event, ...(ev ?? {}), canRedeliver: ev?.canRedeliver ?? false };
        this.redelivered.emit(this.event);
        this.focusAfterRender('[data-ev-close]');
      },
      error: err => {
        this.busy = false;
        if (isUncertainWrite(err)) {
          this.error = this.translate.instant('d3.lfeenPayments.events.redeliverUncertain');
        } else {
          const key = lpErrorKey(err, 'event');
          this.error = key ? this.translate.instant(key)
            : transportErrorMessage(err, this.translate) ?? this.translate.instant('d3.lfeenPayments.errors.generic');
        }
        this.focusAfterRender('[data-ev-confirm]');
      },
    });
  }

  /**
   * Leaves the confirmation step («رجوع» or Esc). Its buttons leave the DOM, so focus goes to the
   * drawer's «إعادة الإرسال» (or «إغلاق» when redelivery isn't offered) — BUG-4112.
   */
  cancelConfirm(): void {
    if (this.busy) return;
    this.confirming = false;
    this.focusAfterRender('[data-ev-redeliver]', '[data-ev-close]');
  }

  /** Focus the first of `selectors` found after rendering. */
  private focusAfterRender(...selectors: string[]): void {
    const root = this.host.nativeElement;
    lpFocusAfterRender({
      cdr: this.cdr,
      alive: () => !this.destroyed,
      target: () => selectors.map(s => root.querySelector<HTMLElement>(s)).find(el => !!el),
      within: () => root,
    });
  }

  copyPayload(): void {
    if (this.payload) this.copier.copy(this.payload);
  }

  tone(s: string | null | undefined): string {
    return lpTone(s);
  }

  statusKey(s: string): string | null {
    return lpValueKey('deliveryStatus', s, EVENT_DISPLAY_STATUSES);
  }

  /**
   * The pill's value: `pending` that will never be sent shows as «لن يُرسل», with no
   * «المحاولة التالية» (BUG-4162).
   */
  get shown(): string {
    return lpEventStatus(this.event);
  }

  date(v: string | null | undefined): string {
    return lpDate(v, this.lang, true);
  }

  relative(v: string | null | undefined): string {
    return lpRelative(v, this.lang);
  }

  @HostListener('document:keydown.escape')
  close(): void {
    if (this.busy) return;
    if (this.confirming) {
      this.cancelConfirm();
      return;
    }
    this.closed.emit();
  }
}

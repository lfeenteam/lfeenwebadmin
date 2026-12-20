import { Component, DestroyRef, OnDestroy, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { ReviewEmptyStateComponent } from 'src/app/components/dashboard3/review-empty-state/review-empty-state.component';
import { LfeenPaymentsService } from '../../../services/lfeen-payments.service';
import { CopyService } from '../../../services/copy.service';
import { PageTitleOverrideService } from '../../../services/page-title-override.service';
import { isForbiddenError } from '../../../utils/transport-error.util';
import { LpRiyalComponent } from '../lp-riyal/lp-riyal.component';
import { LpEventDialogComponent } from '../event-dialog/event-dialog.component';
import {
  EVENT_DISPLAY_STATUSES, INTENT_CHANNELS, INTENT_FAILURE_CODES, INTENT_STATUSES, PayAttempt, PayEvent, PayIntentDetail, REFUND_REASONS,
  REFUND_STATUSES, isModuleOff, ledgerGroups, lpDate, lpEventStatus, lpIntentMethod, lpMethodList, lpMethodName, lpRiyals, lpTone, lpValueKey,
} from '../lfeen-payments.model';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';

/** Ledger accounts the contract names; others show under their own name. */
const KNOWN_LEDGERS = ['GatewayClearing', 'MerchantPayable', 'GatewayFees'];
const ATTEMPT_STATUSES = ['open', 'succeeded', 'failed', 'abandoned'] as const;
const LATE_REFUND = ['pending', 'refunded', 'failed', 'manual'] as const;

/**
 * TAS-3055 / contract v2 §7.2 — one payment intent: amounts, the attempts with HyperPay's own
 * result code (what support asks for first), its ledger entries (each group sums to zero),
 * refunds and events (opening the event dialog, with redelivery for Operations).
 */
@Component({
  selector: 'app-lp-payment-details',
  standalone: true,
  imports: [CommonModule, RouterLink, TablerIconsModule, TranslateModule, DashboardLoadingComponent, ReviewEmptyStateComponent,
    LpRiyalComponent, LpEventDialogComponent, AppPluralPipe],
  templateUrl: './payment-details.component.html',
  styleUrl: './payment-details.component.scss',
})
export class LpPaymentDetailsComponent implements OnInit, OnDestroy {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private service = inject(LfeenPaymentsService);
  private translate = inject(TranslateService);
  private copier = inject(CopyService);
  private pageTitle = inject(PageTitleOverrideService);
  private destroyRef = inject(DestroyRef);

  private id: string | null = null;
  private loadSub?: Subscription;

  detail: PayIntentDetail | null = null;
  loading = true;
  /** 'unavailable' = the module works but this route isn't in the Admin API yet. */
  loadState: 'loaded' | 'notFound' | 'error' | 'forbidden' | 'off' | 'unavailable' = 'loaded';
  openedEvent: PayEvent | null = null;

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
      this.id = p.get('intentId');
      this.detail = null;
      this.load();
    });
  }

  ngOnDestroy(): void {
    this.loadSub?.unsubscribe();
    this.pageTitle.clear();
  }

  get lang(): string {
    return this.translate.currentLang || 'ar';
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  load(): void {
    if (!this.id) return;
    this.loadSub?.unsubscribe();
    this.loading = true;
    this.loadSub = this.service.paymentIntent(this.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: d => {
        this.loading = false;
        this.loadState = 'loaded';
        this.detail = d;
        this.pageTitle.set(d?.intent?.publicId ?? null);
      },
      error: err => {
        this.loading = false;
        if (this.detail) return;
        // A bare 404 (no PAY_INTENT_NOT_FOUND): module off, or this route not in the Admin API yet.
        if (isModuleOff(err)) {
          this.loading = true;
          this.loadSub = this.service.notFoundReason().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(r => {
            this.loading = false;
            this.loadState = r;
          });
          return;
        }
        this.loadState = isForbiddenError(err) ? 'forbidden'
          : err?.status === 404 || err?.status === 400 ? 'notFound'
          : 'error';
      },
    });
  }

  backToList(): void {
    this.router.navigate([this.lang, 'd3', 'lfeen-payments', 'payments']);
  }

  copy(v: string | null | undefined): void {
    if (v) this.copier.copy(v);
  }

  onRedelivered(e: PayEvent): void {
    if (!this.detail?.events) return;
    this.detail = { ...this.detail, events: this.detail.events.map(x => (x.id === e.id ? { ...x, ...e } : x)) };
  }

  // ===== Display =====

  get attempts(): PayAttempt[] {
    return this.detail?.attempts ?? [];
  }

  get groups() {
    return ledgerGroups(this.detail?.ledger);
  }

  tone(s: string | null | undefined): string {
    return lpTone(s);
  }

  key(group: string, v: string | null | undefined): string | null {
    const known: Record<string, readonly string[]> = {
      intentStatus: INTENT_STATUSES, channel: INTENT_CHANNELS, failureCode: INTENT_FAILURE_CODES,
      attemptStatus: ATTEMPT_STATUSES, lateRefund: LATE_REFUND, refundStatus: REFUND_STATUSES, refundReason: REFUND_REASONS,
      deliveryStatus: EVENT_DISPLAY_STATUSES,
    };
    return lpValueKey(group, v, known[group] ?? []);
  }

  /** An event's delivery pill value: `pending` that will never be sent shows as «لن يُرسل» (BUG-4162). */
  eventStatus(e: PayEvent): string {
    return lpEventStatus(e);
  }

  label(group: string, v: string | null | undefined): string {
    const k = this.key(group, v);
    return k ? this.translate.instant(k) : (v || '—');
  }

  ledgerLabel(account: string): string {
    return KNOWN_LEDGERS.includes(account) ? this.translate.instant(`d3.lfeenPayments.recon.ledger.${account}`) : account;
  }

  private t = (key: string): string => this.translate.instant(key);

  /** "VISA •• 0010", "Apple Pay", or the method type's name. */
  get method(): string {
    return lpIntentMethod(this.detail?.intent, this.t);
  }

  /** "card" → «بطاقة» / "Card"; an unknown value shows as sent. */
  methodName(v: string | null | undefined): string {
    return lpMethodName(v, this.t);
  }

  /** "card, apple_pay" → «بطاقة، Apple Pay». */
  get methodsOffered(): string {
    return lpMethodList(this.detail?.paymentMethods, this.t, this.lang);
  }

  riyals(h: number | null | undefined): string {
    return lpRiyals(h, this.lang);
  }

  date(v: string | null | undefined): string {
    return v ? lpDate(v, this.lang, true) : '—';
  }

  /** The HyperPay result of an attempt reads as success when it starts with 000.000 / 000.100.1. */
  resultOk(code: string | null | undefined): boolean {
    return !!code && /^(000\.000\.|000\.100\.1|000\.[36])/.test(code);
  }
}

import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription } from 'rxjs';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { RideRiyalComponent } from '../../../components/ride-riyal.component';
import {
  RIDE_RECONCILIATION_PERIODS, RidePaymentIssue, RidePaymentReconciliation, RideReconciliationPeriod,
} from '../../../interfaces/ride-payments.model';
import { RidePaymentsApi } from '../../../services/ride-payments.service';
import { RideMoneyPageStatus, pageStatusOf, parseRideMoneyError } from '../../../utils/ride-money-errors';
import { halalasToRiyals } from '../../../utils/ride-money-normalize';
import { shortRef } from '../../../utils/ride-safety-normalize';
import { riyadhToday } from '../../../utils/ride-trips-normalize';
import { gatewayTone, paymentText, paymentTone, reconciliationRange, rideRoot } from '../ride-payments-format';

/** The three checks, in the order the page shows them. Both mismatch kinds share the first. */
export type RideReconciliationGroup = 'mismatch' | 'pending' | 'excess';
export const RIDE_RECONCILIATION_GROUPS: RideReconciliationGroup[] = ['mismatch', 'pending', 'excess'];

export function reconciliationGroupOf(kind: string): RideReconciliationGroup | null {
  if (kind === 'amount_mismatch' || kind === 'status_mismatch') return 'mismatch';
  if (kind === 'pending_too_long') return 'pending';
  if (kind === 'excess_not_refunded') return 'excess';
  return null;
}

/**
 * TAS-3725 (Figma A-035): the daily check of Ride's payments against Lfeen Payments (GET
 * api/admin/ride/payments/reconciliation, RideFinance.View): every paid payment has a succeeded intent of the
 * same amount (and the other way round), nothing pending for more than an hour, no excess left unrefunded. A
 * pure read: the result is "healthy" or the payments that need someone to look. ?period= in the URL; a row
 * opens the payment (A-026).
 */
@Component({
  selector: 'app-ride-payments-reconciliation',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, RideRiyalComponent, AppPluralPipe],
  templateUrl: './ride-payments-reconciliation.component.html',
  styleUrls: ['../../safety/ride-safety.component.scss', '../../money/ride-money.component.scss', '../ride-payments.component.scss'],
})
export class RidePaymentsReconciliationComponent implements OnInit {
  private api = inject(RidePaymentsApi);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  readonly periods = RIDE_RECONCILIATION_PERIODS;
  readonly groups = RIDE_RECONCILIATION_GROUPS;
  readonly status = signal<RideMoneyPageStatus>('loading');
  readonly period = signal<RideReconciliationPeriod>('today');
  readonly data = signal<RidePaymentReconciliation | null>(null);
  readonly checkedAt = signal<Date | null>(null);
  private sub: Subscription | null = null;

  /** Issues by check; an unknown kind (added later by the API) joins the mismatches so it is never hidden. */
  readonly byGroup = computed(() => {
    const out: Record<RideReconciliationGroup, RidePaymentIssue[]> = { mismatch: [], pending: [], excess: [] };
    for (const i of this.data()?.issues ?? []) out[reconciliationGroupOf(i.kind) ?? 'mismatch'].push(i);
    return out;
  });
  readonly issueCount = computed(() => this.data()?.issues.length ?? 0);

  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((p) => {
      const v = p.get('period') as RideReconciliationPeriod;
      this.period.set(RIDE_RECONCILIATION_PERIODS.includes(v) ? v : 'today');
      this.load();
    });
  }

  load(): void {
    const { from, to } = reconciliationRange(this.period(), riyadhToday());
    this.status.set('loading');
    this.sub?.unsubscribe();
    this.sub = this.api
      .reconciliation(from, to)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          this.data.set(d);
          this.checkedAt.set(new Date());
          this.status.set('ready');
        },
        error: (err) => this.status.set(pageStatusOf(parseRideMoneyError(err))),
      });
  }

  setPeriod(p: RideReconciliationPeriod): void {
    if (p !== this.period()) {
      this.router.navigate([], { relativeTo: this.route, queryParams: { period: p === 'today' ? null : p }, queryParamsHandling: 'merge' });
    }
  }

  open(i: RidePaymentIssue): void {
    this.router.navigateByUrl(`${rideRoot(this.router.url)}/payments/${encodeURIComponent(i.paymentId)}`);
  }

  onRowKey(event: KeyboardEvent, i: RidePaymentIssue): void {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.open(i);
    }
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  /** The admin's own sentence for a kind; the server's text for a kind this page doesn't know yet. */
  issueText(i: RidePaymentIssue): string {
    return paymentText(this.translate, 'issue', i.kind, i.text);
  }

  statusText(key: string): string {
    return paymentText(this.translate, 'status', key);
  }

  gatewayText(status: string | null): string {
    return paymentText(this.translate, 'gatewayStatus', status);
  }

  tone(key: string): string {
    return paymentTone(key);
  }

  gwTone(status: string | null): string {
    return gatewayTone(status);
  }

  ref(id: string): string {
    return shortRef(id);
  }

  checkedTime(): string {
    const d = this.checkedAt();
    if (!d) return '—';
    const lang = this.translate.currentLang === 'en' ? 'en-GB' : 'ar-SA-u-nu-latn';
    return new Intl.DateTimeFormat(lang, { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Riyadh' }).format(d);
  }

  sar(h: number | null | undefined): string {
    return halalasToRiyals(h);
  }
}

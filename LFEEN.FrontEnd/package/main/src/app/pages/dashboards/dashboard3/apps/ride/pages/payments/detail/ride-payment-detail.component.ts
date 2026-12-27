import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subscription } from 'rxjs';
import { hasPermission } from 'src/app/guards/page-access';
import { LoginService } from '../../../../../services/login/login.service';
import { RideRiyalComponent } from '../../../components/ride-riyal.component';
import { RidePayment } from '../../../interfaces/ride-payments.model';
import { RidePaymentsApi } from '../../../services/ride-payments.service';
import { RideMoneyPageStatus, pageStatusOf, parseRideMoneyError } from '../../../utils/ride-money-errors';
import { halalasToRiyals } from '../../../utils/ride-money-normalize';
import { gatewayMatches } from '../../../utils/ride-payments-normalize';
import { shortRef } from '../../../utils/ride-safety-normalize';
import { riyadhToday } from '../../../utils/ride-trips-normalize';
import { rideTripTime } from '../../trips/ride-trips-format';
import { d3Root, gatewayTone, paymentText, paymentTone, rideRoot } from '../ride-payments-format';

type Tone = 'is-ok' | 'is-warn' | 'is-bad' | 'is-wait' | '';

interface TimelineStep {
  icon: string;
  tone: Tone;
  titleKey: string;
  at: string | null;
  noteKey?: string;
  noteParams?: Record<string, unknown>;
}

/**
 * TAS-3725 (Figma A-026): one payment (GET api/admin/ride/payments/{id}, RideFinance.View): its figures, what it
 * paid toward (the captain's ledger / the rider debt), what it produced in Ride (a ledger entry or a rider-debt
 * payment), and Lfeen Payments' own answer, asked live on every read (so «تحديث الحالة» is a read again). Read
 * only; a refund of an excess happens outside this page. "Open in Lfeen Payments" needs LfeenPayments.View.
 */
@Component({
  selector: 'app-ride-payment-detail',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, RideRiyalComponent],
  templateUrl: './ride-payment-detail.component.html',
  styleUrls: ['../../safety/ride-safety.component.scss', '../../money/ride-money.component.scss', '../ride-payments.component.scss'],
})
export class RidePaymentDetailComponent implements OnInit {
  private api = inject(RidePaymentsApi);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  readonly status = signal<RideMoneyPageStatus>('loading');
  readonly payment = signal<RidePayment | null>(null);
  readonly refreshing = signal(false);
  readonly today = signal(riyadhToday());
  private paymentId = '';
  private sub: Subscription | null = null;

  readonly canOpenLfeen = computed(() => hasPermission(this.login.permissions(), 'LfeenPayments.View') && !!this.payment()?.intentId);
  readonly isDriverDebt = computed(() => this.payment()?.purposeKey === 'driver_debt');
  /** true / false against Lfeen Payments' live answer; null when there is none to compare with. */
  readonly matches = computed(() => {
    const p = this.payment();
    return p ? gatewayMatches(p) : null;
  });

  /** The summary's match cell: yes / no / unknown (Lfeen Payments couldn't be asked). */
  readonly matchKey = computed(() => (this.matches() === true ? 'yes' : this.matches() === false ? 'no' : 'unknown'));

  /** How much of the requested amount Lfeen Payments received: none / part / full / over. */
  readonly receivedState = computed(() => {
    const p = this.payment();
    const got = p?.gateway?.amountReceivedHalalas ?? 0;
    if (!p || got <= 0) return 'none';
    return got < p.amountHalalas ? 'part' : got === p.amountHalalas ? 'full' : 'over';
  });

  /** The status row disagrees: paid in Ride ⇔ succeeded at Lfeen. */
  readonly statusDiffers = computed(() => {
    const p = this.payment();
    const g = p?.gateway;
    return !!p && !!g && (p.statusKey === 'paid') !== (g.status === 'succeeded');
  });

  readonly timeline = computed<TimelineStep[]>(() => {
    const p = this.payment();
    if (!p) return [];
    const steps: TimelineStep[] = [{ icon: 'link', tone: '', titleKey: 'created', at: p.createdAtUtc }];
    switch (p.statusKey) {
      case 'paid':
        steps.push({ icon: 'check', tone: 'is-ok', titleKey: 'paid', at: p.paidAtUtc });
        if (p.excessHalalas > 0) {
          steps.push({ icon: 'coin', tone: 'is-wait', titleKey: 'refund', at: null, noteKey: 'refundNote', noteParams: { amount: this.sar(p.excessHalalas) } });
        } else if (p.driverLedgerEntryId || p.riderDebtPaymentId) {
          steps.push({ icon: 'book', tone: 'is-ok', titleKey: p.riderDebtPaymentId ? 'debtPaid' : 'ledger', at: p.paidAtUtc });
        }
        break;
      case 'pending':
        steps.push({ icon: 'clock', tone: 'is-wait', titleKey: 'waiting', at: null, noteKey: p.expiresAtUtc ? 'expiresAt' : undefined, noteParams: { at: this.when(p.expiresAtUtc) } });
        break;
      case 'failed':
        steps.push({ icon: 'x', tone: 'is-bad', titleKey: 'failed', at: p.lastCheckedAtUtc, noteKey: p.failureCode ? 'failureCode' : undefined, noteParams: { code: p.failureCode } });
        break;
      case 'canceled':
        steps.push({ icon: 'x', tone: '', titleKey: 'canceled', at: p.lastCheckedAtUtc });
        break;
      case 'expired':
        steps.push({ icon: 'clock', tone: '', titleKey: 'expired', at: p.expiresAtUtc ?? p.lastCheckedAtUtc });
        break;
    }
    return steps;
  });

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((p) => {
      this.paymentId = p.get('paymentId') ?? '';
      this.payment.set(null);
      this.load();
    });
  }

  load(): void {
    if (!this.paymentId) return this.status.set('notFound');
    this.status.set('loading');
    this.fetch(false);
  }

  /** Reads the payment again: Lfeen Payments is asked live on every read. */
  refresh(): void {
    if (this.refreshing() || !this.payment()) return;
    this.refreshing.set(true);
    this.fetch(true);
  }

  private fetch(isRefresh: boolean): void {
    this.sub?.unsubscribe();
    this.sub = this.api
      .get(this.paymentId)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (p) => {
          this.refreshing.set(false);
          this.today.set(riyadhToday());
          if (!p) return this.status.set('notFound');
          this.payment.set(p);
          this.status.set('ready');
          if (isRefresh) this.toastr.success(this.t('d3.ride.payments.detail.refreshed'));
        },
        error: (err) => {
          this.refreshing.set(false);
          const e = parseRideMoneyError(err);
          // A failed refresh keeps the page as it was.
          if (isRefresh && this.payment()) this.toastr.error(this.t(e.messageKey));
          else this.status.set(pageStatusOf(e));
        },
      });
  }

  back(): void {
    this.router.navigateByUrl(`${rideRoot(this.router.url)}/payments`);
  }

  openLedger(): void {
    const p = this.payment();
    if (p?.driverId) this.router.navigateByUrl(`${rideRoot(this.router.url)}/money/captains/${encodeURIComponent(p.driverId)}`);
  }

  openDebt(): void {
    const p = this.payment();
    if (p?.riderDebtId) {
      this.router.navigate([`${rideRoot(this.router.url)}/money`], { queryParams: { tab: 'debts', status: 'all', debt: p.riderDebtId } });
    }
  }

  openLfeen(): void {
    const p = this.payment();
    if (p?.intentId && this.canOpenLfeen()) this.router.navigateByUrl(`${d3Root(this.router.url)}/lfeen-payments/payments/${encodeURIComponent(p.intentId)}`);
  }

  copy(value: string | null): void {
    if (!value) return;
    const done = () => this.toastr.success(this.t('d3.ride.payments.detail.copied'));
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(value).then(done, () => undefined);
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  statusText(p: RidePayment): string {
    return paymentText(this.translate, 'status', p.statusKey, p.statusText);
  }

  purposeText(key: string): string {
    return paymentText(this.translate, 'purpose', key);
  }

  gatewayText(status: string | null | undefined): string {
    return paymentText(this.translate, 'gatewayStatus', status);
  }

  tone(key: string): string {
    return paymentTone(key);
  }

  gwTone(status: string | null | undefined): string {
    return gatewayTone(status);
  }

  ref(id: string | null): string {
    return shortRef(id);
  }

  when(utc: string | null): string {
    if (!utc) return '—';
    const t = rideTripTime(this.translate, utc, this.today());
    return [t.day, t.time].filter(Boolean).join(' ');
  }

  sar(h: number | null | undefined): string {
    return halalasToRiyals(h);
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}

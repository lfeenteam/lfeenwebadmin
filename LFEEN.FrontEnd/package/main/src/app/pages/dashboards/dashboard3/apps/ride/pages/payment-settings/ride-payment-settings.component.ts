import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { A11yModule } from '@angular/cdk/a11y';
import { RouterLink } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { map } from 'rxjs/operators';
import { hasPermission } from 'src/app/guards/page-access';
import { LoginService } from '../../../../services/login/login.service';
import { RidePaymentSettings, RidePlatformPaymentKey } from '../../interfaces/ride-admin-screens.model';
import { RIDE_ADMIN_SCREENS_LOCAL_DATA, RideAdminScreensApi, RideScreenError } from '../../services/ride-admin-screens.service';
import { fmtDateTime } from '../../utils/ride-admin-screens-format';

type Status = 'loading' | 'ready' | 'error';

const METHODS: { key: RidePlatformPaymentKey; icon: string }[] = [
  { key: 'cash', icon: 'cash' },
  { key: 'transfer', icon: 'arrows-exchange' },
  { key: 'card', icon: 'credit-card' },
];

/**
 * TAS-3674 (A-021) «إعدادات الدفع»: the payment methods open on the whole platform and the card
 * gateway's state (HyperPay: linked or not, live or test, masked entity id; the keys are never
 * shown). Stopping a method stops new requests only; trips and refunds under way finish. Turning
 * one off asks first, and the last method can't be turned off. A city's own methods stay on
 * «إدارة الإطلاق والميزات» (launch-flags). RideFinance.Manage changes them (local data: everyone);
 * check the relay's own permission name when the page is wired to it.
 */
@Component({
  selector: 'app-ride-payment-settings',
  standalone: true,
  imports: [A11yModule, RouterLink, TranslateModule, TablerIconsModule],
  templateUrl: './ride-payment-settings.component.html',
  styleUrls: ['../safety/ride-safety.component.scss', './ride-payment-settings.component.scss'],
})
export class RidePaymentSettingsComponent implements OnInit {
  private api = inject(RideAdminScreensApi);
  private login = inject(LoginService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  private readonly lang = toSignal(this.translate.onLangChange.pipe(map((e) => e.lang)), { initialValue: this.translate.currentLang });

  readonly localData = RIDE_ADMIN_SCREENS_LOCAL_DATA;
  readonly methods = METHODS;
  readonly status = signal<Status>('loading');
  readonly data = signal<RidePaymentSettings | null>(null);
  readonly saving = signal<RidePlatformPaymentKey | null>(null);
  readonly confirm = signal<RidePlatformPaymentKey | null>(null);

  readonly canManage = computed(() => RIDE_ADMIN_SCREENS_LOCAL_DATA || hasPermission(this.login.permissions(), 'RideFinance.Manage'));
  readonly onCount = computed(() => {
    const m = this.data()?.methods;
    return m ? Object.values(m).filter(Boolean).length : 0;
  });
  readonly lastChange = computed(() => fmtDateTime(this.lang(), this.data()?.updatedAtUtc ?? null));
  readonly lastCheck = computed(() => fmtDateTime(this.lang(), this.data()?.gateway.lastCheckedAtUtc ?? null));

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.status.set('loading');
    this.api.paymentSettings().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (d) => { this.data.set(d); this.status.set('ready'); },
      error: () => this.status.set('error'),
    });
  }

  /** The card can't be on while the gateway isn't linked. */
  unavailable(key: RidePlatformPaymentKey): boolean {
    return key === 'card' && !this.data()?.gateway.connected;
  }

  /** The only method still on can't be turned off. */
  isLast(key: RidePlatformPaymentKey): boolean {
    return !!this.data()?.methods[key] && this.onCount() === 1;
  }

  toggle(key: RidePlatformPaymentKey): void {
    const d = this.data();
    if (!d || !this.canManage() || this.saving()) return;
    if (d.methods[key]) {
      if (this.isLast(key)) { this.toastr.warning(this.t('d3.ride.screens.pay.errors.last_method')); return; }
      this.confirm.set(key);
    } else {
      this.save(key, true);
    }
  }

  confirmOff(): void {
    const key = this.confirm();
    this.confirm.set(null);
    if (key) this.save(key, false);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.confirm.set(null);
  }

  private save(key: RidePlatformPaymentKey, enabled: boolean): void {
    this.saving.set(key);
    this.api.setPaymentMethod(key, enabled).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (fresh) => {
        this.saving.set(null);
        this.data.set(fresh);
        const name = this.t('d3.ride.screens.pay.method.' + key + '.name');
        this.toastr.success(this.t(enabled ? 'd3.ride.screens.pay.toast.on' : 'd3.ride.screens.pay.toast.off', { name }));
      },
      error: (err) => {
        this.saving.set(null);
        const code = err instanceof RideScreenError ? err.code : 'failed';
        this.toastr.error(this.t('d3.ride.screens.pay.errors.' + code));
      },
    });
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}

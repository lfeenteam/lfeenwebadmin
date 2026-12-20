import { ChangeDetectorRef, Component, DestroyRef, ElementRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { LfeenPaymentsService } from '../../../services/lfeen-payments.service';
import { LoginService } from '../../../services/login/login.service';
import { isForbiddenError, transportErrorMessage } from '../../../utils/transport-error.util';
import { LpNavComponent } from '../lp-nav/lp-nav.component';
import { LpConfirmDialogComponent } from '../lp-confirm-dialog/lp-confirm-dialog.component';
import {
  PayClient, ReturnDomain, ReturnDomainStatus, isModuleOff, isUncertainWrite, lfeenAbilities, lpDate, lpErrorKey, shortKey,
} from '../lfeen-payments.model';
import { lpFocusAfterRender } from '../lp-focus';
import { RovingFocusDirective } from '../../../directives/roving-focus.directive';

/**
 * TAS-3055 — return domains (contract §5): where the customer goes back after paying. A
 * merchant's own domain turns on by itself; a system (platform) domain waits for an admin.
 * Approving needs LfeenPayments.Merchants.Manage.
 */
@Component({
  selector: 'app-lp-return-domains',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, LpNavComponent,
    LpConfirmDialogComponent, RovingFocusDirective],
  templateUrl: './return-domains.component.html',
  styleUrl: './return-domains.component.scss',
})
export class LpReturnDomainsComponent implements OnInit {
  private service = inject(LfeenPaymentsService);
  private translate = inject(TranslateService);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private cdr = inject(ChangeDetectorRef);
  private destroyed = false;

  status: ReturnDomainStatus = 'pending_review';
  rows: ReturnDomain[] = [];
  clients = new Map<string, PayClient>();
  loading = false;
  loadError: 'error' | 'forbidden' | 'off' | null = null;
  private loadSub?: Subscription;

  approving: ReturnDomain | null = null;
  busy = false;
  error: string | null = null;
  notice: string | null = null;

  ngOnInit(): void {
    this.destroyRef.onDestroy(() => (this.destroyed = true));
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const s: ReturnDomainStatus = q.get('status') === 'active' ? 'active' : 'pending_review';
      if (s === this.status && (this.rows.length || this.loading)) return;
      this.status = s;
      this.load();
    });
    this.service.clients().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => (this.clients = new Map(list.map(c => [c.id, c]))),
      error: () => { /* keep the short ids */ },
    });
  }

  get lang(): string {
    return this.translate.currentLang || 'ar';
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  get canApprove(): boolean {
    return lfeenAbilities(this.login.permissions()).manageMerchants;
  }

  setStatus(s: ReturnDomainStatus): void {
    if (s === this.status) return;
    this.status = s;
    this.notice = null;
    this.router.navigate([], { relativeTo: this.route, queryParams: { status: s === 'active' ? 'active' : null }, replaceUrl: true });
    this.load();
  }

  load(): void {
    this.loadSub?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.loadSub = this.service.returnDomains(this.status).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => {
        // The API ignores an unknown status and answers everything — keep only what was asked for.
        this.rows = (list ?? []).filter(d => !d.status || d.status === this.status);
        this.loading = false;
      },
      error: err => {
        this.loading = false;
        this.rows = [];
        this.loadError = isModuleOff(err) ? 'off' : isForbiddenError(err) ? 'forbidden' : 'error';
      },
    });
  }

  systemName(id: string | null | undefined): string {
    if (!id) return '—';
    return this.clients.get(id)?.name?.trim() || shortKey(id);
  }

  date(v: string | null | undefined): string {
    return lpDate(v, this.lang, true);
  }

  ask(d: ReturnDomain): void {
    this.approving = d;
    this.error = null;
  }

  close(): void {
    if (this.busy) return;
    this.approving = null;
  }

  approve(): void {
    const d = this.approving;
    if (!d || this.busy) return;
    this.busy = true;
    this.error = null;
    this.service.approveReturnDomain(d.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.busy = false;
        this.approving = null;
        this.rows = this.rows.filter(r => r.id !== d.id);
        this.notice = this.translate.instant('d3.lfeenPayments.domains.approved', { domain: d.domain });
        // The dialog and the row that opened it are gone: focus the success notice (BUG-4112).
        lpFocusAfterRender({
          cdr: this.cdr,
          alive: () => !this.destroyed,
          target: () => this.host.nativeElement.querySelector<HTMLElement>('[data-notice]'),
        });
      },
      error: err => {
        this.busy = false;
        if (isUncertainWrite(err)) {
          this.error = this.translate.instant('d3.lfeenPayments.errors.uncertain');
          return;
        }
        const key = lpErrorKey(err, 'domain');
        this.error = key ? this.translate.instant(key)
          : transportErrorMessage(err, this.translate) ?? this.translate.instant('d3.lfeenPayments.errors.generic');
      },
    });
  }
}

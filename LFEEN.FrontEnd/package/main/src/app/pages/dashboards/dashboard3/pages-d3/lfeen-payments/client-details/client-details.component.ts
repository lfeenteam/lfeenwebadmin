import { ChangeDetectorRef, Component, DestroyRef, ElementRef, OnDestroy, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { ReviewEmptyStateComponent } from 'src/app/components/dashboard3/review-empty-state/review-empty-state.component';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';
import { formatAppNumber } from 'src/app/utils/locale-format.util';
import { LfeenPaymentsService } from '../../../services/lfeen-payments.service';
import { LoginService } from '../../../services/login/login.service';
import { PageTitleOverrideService } from '../../../services/page-title-override.service';
import { isForbiddenError, transportErrorMessage } from '../../../utils/transport-error.util';
import { isGuid } from '../../../utils/guid-param.util';
import { LpConfirmDialogComponent } from '../lp-confirm-dialog/lp-confirm-dialog.component';
import { LpClientFormDialogComponent } from '../client-form-dialog/client-form-dialog.component';
import { LpSecretOnceDialogComponent } from '../secret-once-dialog/secret-once-dialog.component';
import {
  CLIENT_SCOPES, PayClient, PayClientSecret, PayMerchant, SCOPE_AREAS, ScopeArea, clientLastUsed, clientMerchantsSummary,
  grantedScopes, isModuleOff, isUncertainWrite, lfeenAbilities, looksLikeClient, lpDate, lpErrorKey, lpRelative,
  merchantDocsSummary, merchantName, secretState, usableSecrets,
} from '../lfeen-payments.model';
import { CopyService } from '../../../services/copy.service';
import { lpFocusAfterRender } from '../lp-focus';

type Pending =
  | { kind: 'suspend' }
  | { kind: 'reactivate' }
  | { kind: 'issue' }
  | { kind: 'revoke'; secret: PayClientSecret };

/**
 * TAS-3055 — one connected system (contract §3.2–3.6). A grey header with its client id, then
 * two rows of a wide card and a narrow one: keys + overview, merchants + permissions. Edit,
 * suspend / reactivate and key issue / revoke need LfeenPayments.Clients.Manage. A new key is
 * shown once; older ones keep working 24 hours so the system can switch without downtime.
 */
@Component({
  selector: 'app-lp-client-details',
  standalone: true,
  imports: [CommonModule, RouterLink, MatTooltipModule, TablerIconsModule, TranslateModule, DashboardLoadingComponent,
    ReviewEmptyStateComponent, LpConfirmDialogComponent, LpClientFormDialogComponent, LpSecretOnceDialogComponent],
  templateUrl: './client-details.component.html',
  styleUrl: './client-details.component.scss',
})
export class LpClientDetailsComponent implements OnInit, OnDestroy {
  private readonly copier = inject(CopyService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private service = inject(LfeenPaymentsService);
  private translate = inject(TranslateService);
  private login = inject(LoginService);
  private pageTitle = inject(PageTitleOverrideService);
  private destroyRef = inject(DestroyRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private cdr = inject(ChangeDetectorRef);
  private destroyed = false;

  readonly areas = SCOPE_AREAS;
  readonly scopeTotal = CLIENT_SCOPES.length;

  private id: string | null = null;
  private loadSub?: Subscription;
  private merchantsSub?: Subscription;

  client: PayClient | null = null;
  merchants: PayMerchant[] = [];
  merchantsLoaded = false;
  loading = true;
  loadState: 'loaded' | 'notFound' | 'error' | 'forbidden' | 'off' = 'loaded';

  editOpen = false;
  pending: Pending | null = null;
  busy = false;
  error: string | null = null;
  /** A new key, shown once and dropped when its dialog closes. */
  newSecret: string | null = null;
  notice: string | null = null;

  copied = false;
  private copiedTimer?: ReturnType<typeof setTimeout>;
  private noticeTimer?: ReturnType<typeof setTimeout>;

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
      this.id = p.get('clientId');
      this.client = null;
      this.load();
      this.loadMerchants();
    });
  }

  ngOnDestroy(): void {
    this.destroyed = true;
    this.loadSub?.unsubscribe();
    this.merchantsSub?.unsubscribe();
    clearTimeout(this.copiedTimer);
    clearTimeout(this.noticeTimer);
    this.newSecret = null;
    this.pageTitle.clear();
  }

  get lang(): string {
    return this.translate.currentLang || 'ar';
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  get canManage(): boolean {
    return lfeenAbilities(this.login.permissions()).manageClients;
  }

  load(): void {
    if (!this.id) return;
    this.loadSub?.unsubscribe();
    // BUG-5323: the Admin API route only takes a GUID, so any other id (abc…) gets a bare 404
    // that reads as "module off". No such system can exist — say so, send nothing.
    if (!isGuid(this.id)) {
      this.loading = false;
      this.loadState = 'notFound';
      return;
    }
    this.loading = true;
    this.loadSub = this.service.client(this.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: c => {
        this.loading = false;
        this.loadState = 'loaded';
        this.setClient(c);
      },
      error: err => {
        this.loading = false;
        if (this.client) return;
        this.loadState = isModuleOff(err) ? 'off'
          : isForbiddenError(err) ? 'forbidden'
          : err?.status === 404 || err?.status === 400 ? 'notFound'
          : 'error';
      },
    });
  }

  private loadMerchants(): void {
    if (!isGuid(this.id)) return;
    this.merchantsSub?.unsubscribe();
    const id = this.id;
    this.merchantsSub = this.service.allMerchants(id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => {
        this.merchants = (list ?? []).filter(m => m.clientKey === id);
        this.merchantsLoaded = true;
      },
      error: () => (this.merchantsLoaded = false),
    });
  }

  private setClient(c: PayClient): void {
    this.client = c;
    this.pageTitle.set(c?.name ?? null);
  }

  private afterWrite(reply: unknown): void {
    if (looksLikeClient(reply)) this.setClient(reply);
    else this.load();
  }

  backToList(): void {
    this.router.navigate([this.lang, 'd3', 'lfeen-payments', 'clients']);
  }

  // ===== Display =====

  get initial(): string {
    const words = (this.client?.name ?? '').trim().split(/\s+/).filter(w => !['نظام', 'system'].includes(w.toLowerCase()));
    const w = (words[0] ?? '').replace(/^ال(?=\S{2,})/, '');
    return w ? w.charAt(0).toUpperCase() : '؟';
  }

  get lastUsed(): string | null {
    return clientLastUsed(this.client);
  }

  get recent(): boolean {
    const t = this.lastUsed;
    return !!t && Date.now() - Date.parse(t) < 86400000;
  }

  /** Working keys first (newest first), then expired / revoked ones. */
  get keys(): PayClientSecret[] {
    const all = [...(this.client?.secrets ?? [])];
    const rank = (s: PayClientSecret) => (['active', 'expiring'].includes(secretState(s)) ? 0 : 1);
    return all.sort((a, b) => rank(a) - rank(b) || Date.parse(b.createdAtUtc ?? '') - Date.parse(a.createdAtUtc ?? ''));
  }

  get usableCount(): number {
    return usableSecrets(this.client).length;
  }

  state(s: PayClientSecret): string {
    return secretState(s);
  }

  isUsable(s: PayClientSecret): boolean {
    return ['active', 'expiring'].includes(secretState(s));
  }

  get granted(): Set<string> {
    return new Set(grantedScopes(this.client));
  }

  get grantedCount(): number {
    return CLIENT_SCOPES.filter(s => this.granted.has(s)).length;
  }

  areaScopes(a: ScopeArea): { label: string; on: boolean }[] {
    const g = this.granted;
    return a.scopes.map(s => ({ label: s.label, on: g.has(s.scope) }));
  }

  areaOn(a: ScopeArea): boolean {
    return a.scopes.some(s => this.granted.has(s.scope));
  }

  get merchantsLine(): string {
    const s = clientMerchantsSummary(this.client?.id ?? '', this.merchants);
    if (!s.total) return this.translate.instant('d3.lfeenPayments.systems.noMerchants');
    if (s.forced) return translatePlural(this.translate, 'd3.lfeenPayments.systems.forced', s.forced);
    if (s.pending) return translatePlural(this.translate, 'd3.lfeenPayments.systems.pending', s.pending);
    if (s.active === s.total) return this.translate.instant('d3.lfeenPayments.systems.allActive');
    return '';
  }

  merchantName(m: PayMerchant): string {
    return merchantName(m, this.lang) || '—';
  }

  merchantInitial(m: PayMerchant): string {
    const generic = new Set(['متجر', 'مطعم', 'مقهى', 'مخبز', 'شركة', 'مؤسسة', 'store', 'restaurant', 'cafe']);
    const words = this.merchantName(m).split(/\s+/).filter(Boolean);
    const w = (words.find(x => !generic.has(x.toLowerCase())) ?? words[0] ?? '').replace(/^ال(?=\S{2,})/, '');
    return w ? w.charAt(0).toUpperCase() : '؟';
  }

  merchantDocs(m: PayMerchant): string {
    const kind = merchantDocsSummary(m).kind;
    return kind === 'complete' ? 'complete' : kind === 'forced' ? 'forced' : kind === 'unknown' ? '' : 'pending';
  }

  statusTone(s: string): string {
    return s === 'active' ? 'is-ok' : s === 'pending_review' ? 'is-warn' : s === 'restricted' ? 'is-info' : s === 'suspended' ? 'is-bad' : '';
  }

  relative(v: string | null | undefined): string {
    return lpRelative(v, this.lang);
  }

  date(v: string | null | undefined, withTime = true): string {
    return lpDate(v, this.lang, withTime);
  }

  num(n: number): string {
    return formatAppNumber(n, this.lang);
  }

  copyClientId(): void {
    const v = this.client?.clientId;
    if (!this.copier.copy(v)) return;
    this.copied = true;
    clearTimeout(this.copiedTimer);
    this.copiedTimer = setTimeout(() => (this.copied = false), 1500);
  }

  private flash(key: string): void {
    this.notice = this.translate.instant(key);
    clearTimeout(this.noticeTimer);
    this.noticeTimer = setTimeout(() => (this.notice = null), 4000);
  }

  // ===== Actions =====

  ask(p: Pending): void {
    this.pending = p;
    this.error = null;
  }

  closePending(): void {
    if (this.busy) return;
    this.pending = null;
  }

  onEdited(reply: unknown): void {
    this.editOpen = false;
    this.afterWrite(reply);
    this.flash('d3.lfeenPayments.saved');
  }

  confirm(reason: string | null): void {
    const p = this.pending;
    const c = this.client;
    if (!p || !c || this.busy) return;
    this.busy = true;
    this.error = null;

    if (p.kind === 'issue') {
      this.service.issueSecret(c.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: reply => {
          this.busy = false;
          this.pending = null;
          this.newSecret = reply?.secret ?? null;
          if (reply?.client && looksLikeClient(reply.client)) this.setClient(reply.client);
          else this.load();
        },
        error: err => this.fail(err, 'd3.lfeenPayments.keys.issueUncertain'),
      });
      return;
    }

    const call = p.kind === 'revoke'
      ? this.service.revokeSecret(c.id, p.secret.id)
      : p.kind === 'suspend'
        ? this.service.updateClient(c.id, { status: 'Suspended', suspendedReason: reason })
        : this.service.updateClient(c.id, { status: 'Active', suspendedReason: null });
    const done = p.kind === 'revoke' ? 'd3.lfeenPayments.keys.revoked'
      : p.kind === 'suspend' ? 'd3.lfeenPayments.clients.suspended' : 'd3.lfeenPayments.clients.reactivated';

    call.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: reply => {
        this.busy = false;
        this.pending = null;
        this.afterWrite(reply);
        this.flash(done);
        // Suspend ↔ reactivate swaps the button that opened the dialog, so the dialog can't give focus
        // back to it: when focus was lost, put it on the success notice (BUG-4112).
        lpFocusAfterRender({
          cdr: this.cdr,
          alive: () => !this.destroyed,
          target: () => this.host.nativeElement.querySelector<HTMLElement>('[data-notice]'),
        });
      },
      error: err => this.fail(err),
    });
  }

  private fail(err: unknown, uncertainKey = 'd3.lfeenPayments.errors.uncertain'): void {
    this.busy = false;
    if (isUncertainWrite(err)) {
      this.error = this.translate.instant(uncertainKey);
      return;
    }
    const key = lpErrorKey(err, 'client');
    this.error = key ? this.translate.instant(key)
      : transportErrorMessage(err, this.translate) ?? this.translate.instant('d3.lfeenPayments.errors.generic');
  }

  closeSecret(): void {
    this.newSecret = null;
    this.flash('d3.lfeenPayments.keys.issued');
  }
}

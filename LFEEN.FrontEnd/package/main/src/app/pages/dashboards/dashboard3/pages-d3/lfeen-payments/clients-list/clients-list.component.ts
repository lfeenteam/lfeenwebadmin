import { ChangeDetectorRef, Component, DestroyRef, ElementRef, HostListener, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { Subject, debounceTime, distinctUntilChanged } from 'rxjs';
import { RowLinkService } from 'src/app/services/row-link.service';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { AppPluralPipe, translatePlural } from 'src/app/pipes/app-plural.pipe';
import { formatAppNumber } from 'src/app/utils/locale-format.util';
import { LfeenPaymentsService } from '../../../services/lfeen-payments.service';
import { LoginService } from '../../../services/login/login.service';
import { isForbiddenError, transportErrorMessage } from '../../../utils/transport-error.util';
import { LpNavComponent } from '../lp-nav/lp-nav.component';
import { LpClientFormDialogComponent } from '../client-form-dialog/client-form-dialog.component';
import { LpSecretOnceDialogComponent } from '../secret-once-dialog/secret-once-dialog.component';
import { LpConfirmDialogComponent } from '../lp-confirm-dialog/lp-confirm-dialog.component';
import {
  CLIENT_SCOPES, ClientMerchantsSummary, PayClient, PayClientWithSecret, PayMerchant, clientLastUsed, clientMerchantsSummary,
  grantedScopes, isModuleOff, isUncertainWrite, lfeenAbilities, looksLikeClient, lpDate, lpErrorKey, lpRelative, neverConnected,
  textMatches, usableSecrets,
} from '../lfeen-payments.model';
import { CopyService } from '../../../services/copy.service';
import { lpFocusAfterRender } from '../lp-focus';
import { RovingFocusDirective } from '../../../directives/roving-focus.directive';

type ClientFilter = '' | 'active' | 'notConnected' | 'suspended';
type RowAction = { kind: 'issue' | 'suspend' | 'reactivate'; client: PayClient };

/**
 * TAS-3055 — the connected systems (contract §3) as a table: status filters with counts, search,
 * last activity, merchants, the working key and scopes, and a ⋮ menu per row (edit, new key,
 * suspend / reactivate) for LfeenPayments.Clients.Manage. A new key is shown once.
 */
@Component({
  selector: 'app-lp-clients-list',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, LpNavComponent,
    LpClientFormDialogComponent, LpSecretOnceDialogComponent, LpConfirmDialogComponent, AppPluralPipe, RovingFocusDirective],
  templateUrl: './clients-list.component.html',
  styleUrl: './clients-list.component.scss',
})
export class LpClientsListComponent implements OnInit {
  private readonly copier = inject(CopyService);
  private service = inject(LfeenPaymentsService);
  private translate = inject(TranslateService);
  private login = inject(LoginService);
  private router = inject(Router);
  private rowLinks = inject(RowLinkService);
  private route = inject(ActivatedRoute);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private destroyRef = inject(DestroyRef);
  private cdr = inject(ChangeDetectorRef);
  private destroyed = false;

  readonly filters: ClientFilter[] = ['', 'active', 'notConnected', 'suspended'];
  readonly scopeTotal = CLIENT_SCOPES.length;

  rows: PayClient[] = [];
  merchants: PayMerchant[] = [];
  loading = false;
  loadError: 'error' | 'forbidden' | 'off' | null = null;
  /** The list answered at least once since the last failure — until then the chip counts aren't known (BUG-3835). */
  private loaded = false;

  filter: ClientFilter = '';
  search = '';
  menuFor: string | null = null;

  /** Create (null client) or edit. */
  formOpen = false;
  editing: PayClient | null = null;
  /** The one-time key just issued — dropped as soon as its dialog closes. */
  secretReply: { reply: PayClientWithSecret; mode: 'created' | 'rotated'; client: PayClient } | null = null;

  pending: RowAction | null = null;
  busy = false;
  actionError: string | null = null;
  notice: string | null = null;
  copied: string | null = null;
  /** Row whose full Client ID is shown because copying it failed. */
  revealedId: string | null = null;
  private timer?: ReturnType<typeof setTimeout>;

  /** Typed search, written to the URL after a pause (BUG-4384); the list itself filters at once. */
  private search$ = new Subject<string>();

  ngOnInit(): void {
    const q = this.route.snapshot.queryParamMap;
    const f = q.get('filter') as ClientFilter | null;
    if (f && this.filters.includes(f)) this.filter = f;
    // BUG-4384: the search lives in the URL like the other lists, so Back / reload keep it.
    this.search = q.get('search') ?? '';
    this.search$
      .pipe(debounceTime(300), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.syncUrl());
    this.load();
  }

  /** Filter and search together, so writing one never drops the other. */
  private syncUrl(): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { filter: this.filter || null, search: this.search.trim() || null },
      replaceUrl: true,
    });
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
    this.loading = true;
    this.loadError = null;
    this.service.clients().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => {
        this.rows = list ?? [];
        this.loaded = true;
        this.loading = false;
      },
      error: err => {
        this.loading = false;
        this.loaded = false;
        this.rows = [];
        this.loadError = isModuleOff(err) ? 'off' : isForbiddenError(err) ? 'forbidden' : 'error';
      },
    });
    // Merchants per system. Not a blocker: the column shows "—" without it.
    this.service.allMerchants().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => (this.merchants = list ?? []),
      error: () => (this.merchants = []),
    });
  }

  // ===== Filters =====

  private matches(c: PayClient, f: ClientFilter): boolean {
    switch (f) {
      case 'active': return c.status === 'Active';
      case 'suspended': return c.status === 'Suspended';
      case 'notConnected': return neverConnected(c);
      default: return true;
    }
  }

  private get searched(): PayClient[] {
    return this.rows.filter(c => textMatches([c.name, c.clientId], this.search));
  }

  get visible(): PayClient[] {
    return this.searched.filter(c => this.matches(c, this.filter));
  }

  /** null before the first answer and after a failed load: an empty list there isn't «0 systems» (BUG-3835). */
  count(f: ClientFilter): number | null {
    if (this.loadError || !this.loaded) return null;
    return this.searched.filter(c => this.matches(c, f)).length;
  }

  countLabel(f: ClientFilter): string {
    const n = this.count(f);
    return n == null ? '—' : this.num(n);
  }

  get notConnectedTotal(): number {
    return this.rows.filter(c => neverConnected(c)).length;
  }

  setFilter(f: ClientFilter): void {
    this.filter = f;
    this.syncUrl();
  }

  onSearch(v: string): void {
    this.search = v;
    this.search$.next(v.trim());
  }

  /** «Reset filters» on the no-results state: clears both, in the list and the URL. */
  resetFilters(): void {
    this.search = '';
    this.search$.next('');
    this.filter = '';
    this.syncUrl();
  }

  // ===== Display =====

  private clientTree(c: PayClient) {
    return this.router.createUrlTree([this.lang, 'd3', 'lfeen-payments', 'clients', c.id]);
  }

  /** The row's real address, for its link (BUG-4026). */
  clientHref(c: PayClient): string {
    return this.rowLinks.href(this.clientTree(c));
  }

  open(c: PayClient, event?: Event): void {
    this.rowLinks.open(this.clientTree(c), event);
  }

  /** BUG-4139: Enter opens the system only when it's on the row itself, not on a button inside it (copy, ⋮, menu items). */
  onRowEnter(c: PayClient, e: Event): void {
    if (e.target !== e.currentTarget) return;
    this.open(c);
  }

  initial(c: PayClient): string {
    const words = (c.name ?? '').trim().split(/\s+/).filter(w => !['نظام', 'system'].includes(w.toLowerCase()));
    const w = (words[0] ?? c.name ?? '').replace(/^ال(?=\S{2,})/, '');
    return w ? w.charAt(0).toUpperCase() : '؟';
  }

  shortId(id: string | null | undefined): string {
    const v = id ?? '';
    return v.length > 22 ? `${v.slice(0, 13)}…${v.slice(-9)}` : v || '—';
  }

  lastUsed(c: PayClient): string | null {
    return clientLastUsed(c);
  }

  /** Green when the system called within the last day. */
  recent(c: PayClient): boolean {
    const t = clientLastUsed(c);
    return !!t && Date.now() - Date.parse(t) < 86400000;
  }

  relative(v: string | null | undefined): string {
    return lpRelative(v, this.lang);
  }

  date(v: string | null | undefined, withTime = false): string {
    return lpDate(v, this.lang, withTime);
  }

  num(n: number): string {
    return formatAppNumber(n, this.lang);
  }

  merchantsOf(c: PayClient): ClientMerchantsSummary {
    return clientMerchantsSummary(c.id, this.merchants);
  }

  merchantsLine(c: PayClient): string {
    const s = this.merchantsOf(c);
    if (!s.total) return this.translate.instant('d3.lfeenPayments.systems.noMerchants');
    if (s.forced) return translatePlural(this.translate, 'd3.lfeenPayments.systems.forced', s.forced);
    if (s.pending) return translatePlural(this.translate, 'd3.lfeenPayments.systems.pending', s.pending);
    if (s.active === s.total) return this.translate.instant('d3.lfeenPayments.systems.allActive');
    return '';
  }

  merchantsTone(c: PayClient): string {
    const s = this.merchantsOf(c);
    return s.forced || s.pending ? 'is-warn' : '';
  }

  /** The newest working key. */
  activeKey(c: PayClient) {
    const keys = usableSecrets(c);
    return keys.length ? keys.reduce((a, b) => (Date.parse(a.createdAtUtc ?? '') >= Date.parse(b.createdAtUtc ?? '') ? a : b)) : null;
  }

  scopesCount(c: PayClient): number {
    return grantedScopes(c).filter(s => (CLIENT_SCOPES as readonly string[]).includes(s)).length;
  }

  scopeBars(c: PayClient): boolean[] {
    const n = this.scopesCount(c);
    return CLIENT_SCOPES.map((_, i) => i < n);
  }

  copy(value: string | null | undefined, id: string, e: Event): void {
    e.stopPropagation();
    if (!value) return;
    if (!this.copier.copy(value)) {
      // Blocked clipboard: show the full Client ID (not the short one) so it can be copied by hand.
      this.revealedId = id;
      return;
    }
    this.copied = id;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => (this.copied = null), 1500);
  }

  // ===== Row menu =====

  /**
   * The row menu is placed with position: fixed from the button's box, so the table's
   * horizontal-scroll box can't clip it; it opens upwards when there's no room below.
   */
  toggleMenu(c: PayClient, e: Event): void {
    e.stopPropagation();
    if (this.menuFor === c.id) {
      this.menuFor = null;
      return;
    }
    const btn = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const width = 210;
    const height = this.canManage ? 220 : 60;
    const below = btn.bottom + 6 + height <= window.innerHeight - 8;
    const top = below ? btn.bottom + 6 : Math.max(8, btn.top - 6 - height);
    // RTL: the menu grows away from the page edge, starting at the button's left side.
    const left = this.dir === 'rtl'
      ? Math.min(btn.left, window.innerWidth - width - 8)
      : Math.max(8, btn.right - width);
    this.menuPos = { top, left: Math.max(8, left) };
    this.menuFor = c.id;
    // BUG-4139: opened with Enter / Space (a click with no pointer) — focus goes to the first item.
    if (e instanceof MouseEvent && e.detail === 0) this.focusMenuItem('first');
  }

  menuPos: { top: number; left: number } | null = null;

  /** BUG-4139: ArrowDown / ArrowUp on ⋮ open the menu on its first / last item. */
  onMoreKeydown(c: PayClient, e: KeyboardEvent): void {
    if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
    e.preventDefault();
    e.stopPropagation();
    if (this.menuFor !== c.id) this.toggleMenu(c, e);
    this.focusMenuItem(e.key === 'ArrowDown' ? 'first' : 'last');
  }

  /** BUG-4139: arrows / Home / End move between the menu items; Tab closes the menu and leaves from ⋮. */
  onMenuKeydown(c: PayClient, e: KeyboardEvent): void {
    const menu = e.currentTarget as HTMLElement;
    const items = Array.from(menu.querySelectorAll<HTMLElement>('[role="menuitem"]'));
    if (!items.length) return;
    const at = items.indexOf(document.activeElement as HTMLElement);
    let next: number | null = null;
    switch (e.key) {
      case 'ArrowDown': next = at < 0 ? 0 : (at + 1) % items.length; break;
      case 'ArrowUp': next = at < 0 ? items.length - 1 : (at - 1 + items.length) % items.length; break;
      case 'Home': next = 0; break;
      case 'End': next = items.length - 1; break;
      case 'Tab':
        this.menuFor = null;
        this.moreButton(c.id)?.focus();
        return;
      default: return;
    }
    e.preventDefault();
    e.stopPropagation();
    items[next].focus();
  }

  private focusMenuItem(which: 'first' | 'last'): void {
    lpFocusAfterRender({
      cdr: this.cdr,
      alive: () => !this.destroyed,
      target: () => {
        const items = this.host.nativeElement.querySelectorAll<HTMLElement>('.sl-menu [role="menuitem"]');
        return which === 'first' ? items[0] : items[items.length - 1];
      },
      within: () => this.host.nativeElement.querySelector('.sl-menu-wrap.is-open'),
    });
  }

  private moreButton(id: string): HTMLElement | null {
    return this.host.nativeElement.querySelector<HTMLElement>(`.sl-more[data-menu-for="${CSS.escape(id)}"]`);
  }

  /** BUG-4139: after a dialog opened from the ⋮ menu closes, focus goes back to that ⋮ (only when it was lost). */
  private focusMoreButton(id: string | null | undefined): void {
    if (!id) return;
    lpFocusAfterRender({ cdr: this.cdr, alive: () => !this.destroyed, target: () => this.moreButton(id) });
  }

  @HostListener('document:click', ['$event'])
  onDocClick(e: MouseEvent): void {
    if (!this.menuFor) return;
    const menu = this.host.nativeElement.querySelector('.sl-menu');
    const btn = this.host.nativeElement.querySelector('.sl-menu-wrap.is-open');
    if (!menu?.contains(e.target as Node) && !btn?.contains(e.target as Node)) this.menuFor = null;
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    const id = this.menuFor;
    if (!id) return;
    const menu = this.host.nativeElement.querySelector('.sl-menu');
    const inMenu = !!menu && menu.contains(document.activeElement);
    this.menuFor = null;
    // BUG-4139: Escape from inside the menu puts focus back on its ⋮.
    if (inMenu) this.moreButton(id)?.focus();
  }

  /** A fixed menu would drift from its row on scroll / resize — close it instead. */
  @HostListener('window:resize')
  onViewportChange(): void {
    if (this.menuFor) this.menuFor = null;
  }

  constructor() {
    this.destroyRef.onDestroy(() => (this.destroyed = true));
    // Capture phase: the dashboard scrolls inside its own container, not the window.
    const onScroll = (e: Event) => {
      if (this.menuFor && !(e.target instanceof Node && this.host.nativeElement.querySelector('.sl-menu')?.contains(e.target))) {
        this.menuFor = null;
      }
    };
    document.addEventListener('scroll', onScroll, true);
    this.destroyRef.onDestroy(() => document.removeEventListener('scroll', onScroll, true));
  }

  openCreate(): void {
    this.editing = null;
    this.formOpen = true;
  }

  edit(c: PayClient, e?: Event): void {
    e?.stopPropagation();
    this.menuFor = null;
    this.editing = c;
    this.formOpen = true;
  }

  ask(kind: RowAction['kind'], c: PayClient, e?: Event): void {
    e?.stopPropagation();
    this.menuFor = null;
    this.pending = { kind, client: c };
    this.actionError = null;
  }

  closePending(): void {
    if (this.busy) return;
    const id = this.pending?.client?.id;
    this.pending = null;
    this.focusMoreButton(id);
  }

  closeForm(): void {
    const id = this.editing?.id;
    this.formOpen = false;
    this.focusMoreButton(id);
  }

  onCreated(reply: PayClientWithSecret): void {
    this.formOpen = false;
    if (reply?.secret) this.secretReply = { reply, mode: 'created', client: reply.client ?? ({} as PayClient) };
    this.load();
  }

  onEdited(reply: unknown): void {
    this.formOpen = false;
    this.replace(reply);
    this.flash('d3.lfeenPayments.saved');
  }

  confirm(reason: string | null): void {
    const p = this.pending;
    if (!p || this.busy) return;
    this.busy = true;
    this.actionError = null;
    if (p.kind === 'issue') {
      this.service.issueSecret(p.client.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: reply => {
          this.busy = false;
          this.pending = null;
          if (reply?.secret) this.secretReply = { reply, mode: 'rotated', client: reply.client ?? p.client };
          this.replace(reply?.client);
        },
        error: err => this.fail(err, 'd3.lfeenPayments.keys.issueUncertain'),
      });
      return;
    }
    const body = p.kind === 'suspend'
      ? { status: 'Suspended' as const, suspendedReason: reason }
      : { status: 'Active' as const, suspendedReason: null };
    this.service.updateClient(p.client.id, body).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: reply => {
        this.busy = false;
        this.pending = null;
        this.replace(reply);
        this.flash(p.kind === 'suspend' ? 'd3.lfeenPayments.clients.suspended' : 'd3.lfeenPayments.clients.reactivated');
        // The dialog was opened from the row's ⋮ menu, which is closed now: when focus was lost,
        // put it on the success notice (BUG-4112).
        lpFocusAfterRender({
          cdr: this.cdr,
          alive: () => !this.destroyed,
          target: () => this.host.nativeElement.querySelector<HTMLElement>('[data-notice]'),
        });
      },
      error: err => this.fail(err),
    });
  }

  closeSecret(): void {
    this.secretReply = null;
  }

  /** Swaps in a client the API answered with, or reloads. */
  private replace(reply: unknown): void {
    if (looksLikeClient(reply)) this.rows = this.rows.map(c => (c.id === reply.id ? reply : c));
    else this.load();
  }

  private fail(err: unknown, uncertainKey = 'd3.lfeenPayments.errors.uncertain'): void {
    this.busy = false;
    if (isUncertainWrite(err)) {
      this.actionError = this.translate.instant(uncertainKey);
      return;
    }
    const key = lpErrorKey(err, 'client');
    this.actionError = key ? this.translate.instant(key)
      : transportErrorMessage(err, this.translate) ?? this.translate.instant('d3.lfeenPayments.errors.generic');
  }

  private flash(key: string): void {
    this.notice = this.translate.instant(key);
    setTimeout(() => (this.notice = null), 4000);
  }
}

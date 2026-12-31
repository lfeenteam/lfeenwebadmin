import { Component, DestroyRef, OnInit, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { Clipboard } from '@angular/cdk/clipboard';
import { MatSlideToggleChange } from '@angular/material/slide-toggle';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subject, Subscription, debounceTime, distinctUntilChanged } from 'rxjs';
import { MaterialModule } from 'src/app/material.module';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { canManageDemoLeads } from 'src/app/guards/page-access';
import { formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { LoginService } from '../../../../services/login/login.service';
import { DemoCampaignsService } from '../../../../services/demo-campaigns.service';
import { DEMO_CAMPAIGN_PLATFORMS, DEMO_LEAD_LIMITS, DemoCampaign } from '../../../../interfaces/demo-lead.model';
import { formatRiyadhDate, readDemoError } from '../../demo-accounts.util';
import { DemoTabsComponent } from '../../components/demo-tabs/demo-tabs.component';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { CampaignState, campaignState, demoLeadErrorMessage, formatSar } from '../demo-leads.util';

export type CampaignActiveFilter = 'active' | 'stopped';

// /demo-accounts/campaigns — ad campaigns, each with its own link for the ads team.
// Stop / start never erases anything. The filter and search live in the URL.
@Component({
  selector: 'app-demo-campaigns-list',
  standalone: true,
  imports: [CommonModule, RouterLink, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, DemoTabsComponent, AppPluralPipe],
  templateUrl: './demo-campaigns-list.component.html',
  styleUrls: ['../../demo-accounts.component.scss', './demo-campaigns-list.component.scss']
})
export class DemoCampaignsListComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);
  private readonly toastr = inject(ToastrService);
  private readonly clipboard = inject(Clipboard);
  private readonly service = inject(DemoCampaignsService);
  private readonly login = inject(LoginService);

  readonly canManage = computed(() => canManageDemoLeads(this.login.permissions()));
  readonly searchMax = DEMO_LEAD_LIMITS.search;
  readonly all = 'all';

  currentLang = this.translate.currentLang || 'ar';

  active: CampaignActiveFilter | null = null;
  search = '';
  searchText = '';
  private readonly searchInput = new Subject<string>();

  items: DemoCampaign[] = [];
  loading = false;
  loadError: string | null = null;
  /** Campaign being stopped / started (its switch is disabled meanwhile). */
  busyId: string | null = null;
  /** Campaign whose link was just copied (its button shows a check for a moment). */
  copiedId: string | null = null;
  private copiedTimer?: ReturnType<typeof setTimeout>;
  private listRequest?: Subscription;

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => { this.currentLang = event.lang; });
    this.destroyRef.onDestroy(() => clearTimeout(this.copiedTimer));
  }

  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const active = params.get('active');
      this.active = active === 'active' || active === 'stopped' ? active : null;
      this.search = (params.get('search') ?? '').slice(0, this.searchMax);
      this.searchText = this.search;
      this.load();
    });
    this.searchInput
      .pipe(debounceTime(400), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(text => this.updateQuery({ search: text.trim() || null }));
  }

  get dir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  load(): void {
    this.listRequest?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.listRequest = this.service.list({
      active: this.active === null ? null : this.active === 'active',
      search: this.search || null,
    }).subscribe({
      next: list => {
        this.items = list;
        this.loading = false;
      },
      error: err => {
        this.items = [];
        this.loading = false;
        this.loadError = demoLeadErrorMessage(readDemoError(err), this.translate);
      },
    });
  }

  onActiveChange(value: string): void {
    this.updateQuery({ active: value === this.all ? null : value });
  }

  onSearchInput(value: string): void {
    this.searchText = value.slice(0, this.searchMax);
    this.searchInput.next(this.searchText);
  }

  clearFilters(): void {
    this.searchText = '';
    this.updateQuery({ active: null, search: null });
  }

  // ── Actions ───────────────────────────────────────────────

  copyLink(c: DemoCampaign): void {
    if (!c.link) return;
    if (this.clipboard.copy(c.link)) {
      this.copiedId = c.id;
      clearTimeout(this.copiedTimer);
      this.copiedTimer = setTimeout(() => { this.copiedId = null; }, 1500);
      this.toastr.success(this.translate.instant('d3.demoLeads.campaigns.linkCopied'));
    } else {
      this.toastr.error(this.translate.instant('d3.demoLeads.campaigns.copyFailed'));
    }
  }

  toggle(c: DemoCampaign, event?: MatSlideToggleChange): void {
    const stopping = this.state(c) === 'active';
    // The switch moves on click before the server answers. When nothing changes
    // (ignored click or failed request) [checked] keeps the same value, so Angular
    // never writes it back: put the switch back on the real state by hand (BUG-5325).
    const revert = () => { if (event) event.source.checked = stopping; };
    if (this.busyId || !this.canManage()) { revert(); return; }
    this.busyId = c.id;
    (stopping ? this.service.stop(c.id) : this.service.start(c.id)).subscribe({
      next: updated => {
        this.busyId = null;
        // The answer is the campaign after the change; if it isn't, flip it here.
        const next = updated && updated.id ? updated : { ...c, active: !stopping, isActive: !stopping };
        this.items = this.items.map(i => (i.id === c.id ? { ...i, ...next } : i));
        this.toastr.success(this.translate.instant(stopping ? 'd3.demoLeads.campaigns.stopped' : 'd3.demoLeads.campaigns.started'));
      },
      error: err => {
        this.busyId = null;
        revert();
        this.toastr.error(demoLeadErrorMessage(readDemoError(err), this.translate));
      },
    });
  }

  edit(c: DemoCampaign): void {
    this.router.navigate(['/', this.currentLang, 'd3', 'demo-accounts', 'campaigns', c.id, 'edit']);
  }

  // ── Display helpers ───────────────────────────────────────

  state(c: DemoCampaign): CampaignState {
    return campaignState(c);
  }

  platformLabel(platform: string | null | undefined): string {
    if (!platform) return '';
    return DEMO_CAMPAIGN_PLATFORMS.includes(platform as any)
      ? this.translate.instant(`d3.demoLeads.platforms.${platform}`)
      : platform;
  }

  kindLabel(kind: string | null | undefined): string {
    return kind === 'Client' ? this.translate.instant('d3.demoLeads.kinds.Client') : this.translate.instant('d3.demoLeads.kinds.Merchant');
  }

  period(c: DemoCampaign): string {
    const from = formatRiyadhDate(c.startsAt, this.currentLang);
    const to = formatRiyadhDate(c.endsAt, this.currentLang);
    if (from && to) return `${from} – ${to}`;
    if (from) return this.translate.instant('d3.demoLeads.campaigns.from', { date: from });
    if (to) return this.translate.instant('d3.demoLeads.campaigns.until', { date: to });
    return this.translate.instant('d3.demoLeads.campaigns.noDates');
  }

  money(value: number | null | undefined): string | null {
    return formatSar(value, this.currentLang);
  }

  fmt(value: number | null | undefined): string {
    return formatLocalizedNumber(value ?? 0, this.currentLang);
  }

  private updateQuery(changes: Record<string, string | null>): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: changes, queryParamsHandling: 'merge' });
  }
}

import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription, catchError, of } from 'rxjs';
import { MaterialModule } from 'src/app/material.module';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { formatLocalizedNumber } from 'src/app/utils/pagination.util';
import { DemoCampaignsService } from '../../../../services/demo-campaigns.service';
import {
  DEMO_CAMPAIGN_PLATFORMS,
  DemoCampaign,
  DemoCampaignResultRow
} from '../../../../interfaces/demo-lead.model';
import { readDemoError } from '../../demo-accounts.util';
import { DemoTabsComponent } from '../../components/demo-tabs/demo-tabs.component';
import {
  DEMO_LEADS_DATE_RANGES,
  DemoLeadsDateRange,
  dateRangeDays,
  demoLeadErrorMessage,
  formatPercent,
  formatSar
} from '../demo-leads.util';

/** A result row as drawn: campaign rows, each followed by its ads (utm_content), then «without campaign». */
export interface ResultLine {
  kind: 'campaign' | 'ad' | 'none';
  row: DemoCampaignResultRow;
}

/**
 * Orders the rows for the table: each campaign row, then its ads; the «without campaign» row last.
 * Ads whose campaign row is missing still show, under their campaign's name.
 */
export function orderResultRows(rows: DemoCampaignResultRow[]): ResultLine[] {
  const lines: ResultLine[] = [];
  const campaignRows = rows.filter(r => r.campaign && !r.utmContent);
  const ads = rows.filter(r => r.campaign && r.utmContent);
  const seen = new Set<string>();
  for (const c of campaignRows) {
    const id = c.campaign!.id;
    seen.add(id);
    lines.push({ kind: 'campaign', row: c });
    ads.filter(a => a.campaign!.id === id).forEach(a => lines.push({ kind: 'ad', row: a }));
  }
  ads.filter(a => !seen.has(a.campaign!.id)).forEach(a => lines.push({ kind: 'ad', row: a }));
  rows.filter(r => !r.campaign).forEach(r => lines.push({ kind: 'none', row: r }));
  return lines;
}

// /demo-accounts/campaign-results — for each campaign and each utm_content: visits, requests,
// approvals, sign-ins and conversion. Costs show only for a campaign with a budget.
// Visits add up from the campaign's start and ignore the period, so they show on campaign rows only.
@Component({
  selector: 'app-demo-campaign-results',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, DemoTabsComponent],
  templateUrl: './demo-campaign-results.component.html',
  styleUrls: ['../../demo-accounts.component.scss', './demo-campaign-results.component.scss']
})
export class DemoCampaignResultsComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);
  private readonly service = inject(DemoCampaignsService);

  readonly dateRanges = DEMO_LEADS_DATE_RANGES;
  readonly all = 'all';

  currentLang = this.translate.currentLang || 'ar';

  range: DemoLeadsDateRange | null = null;
  campaign: string | null = null;

  lines: ResultLine[] = [];
  total: DemoCampaignResultRow | null = null;
  campaigns: DemoCampaign[] = [];
  loading = false;
  loadError: string | null = null;
  private request?: Subscription;

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => { this.currentLang = event.lang; });
  }

  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const range = params.get('range') as DemoLeadsDateRange | null;
      this.range = range && DEMO_LEADS_DATE_RANGES.includes(range) ? range : null;
      this.campaign = params.get('campaign');
      this.load();
    });
    this.service.list().pipe(catchError(() => of([] as DemoCampaign[])))
      .subscribe(list => { this.campaigns = list; });
  }

  get dir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  load(): void {
    this.request?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    const { from, to } = dateRangeDays(this.range);
    this.request = this.service.results({ from, to, campaignId: this.campaign }).subscribe({
      next: res => {
        this.lines = orderResultRows(res.rows);
        this.total = res.total ?? null;
        this.loading = false;
      },
      error: err => {
        this.lines = [];
        this.total = null;
        this.loading = false;
        this.loadError = demoLeadErrorMessage(readDemoError(err), this.translate);
      },
    });
  }

  onRangeChange(value: string): void {
    this.updateQuery({ range: value === this.all ? null : value });
  }

  onCampaignChange(value: string): void {
    this.updateQuery({ campaign: value === this.all ? null : value });
  }

  campaignLabel(id: string | null): string {
    if (!id) return this.translate.instant('d3.demoLeads.filters.allCampaigns');
    return this.campaigns.find(c => c.id === id)?.name ?? this.translate.instant('d3.demoLeads.filters.oneCampaign');
  }

  platformLabel(platform: string | null | undefined): string {
    if (!platform) return '';
    return DEMO_CAMPAIGN_PLATFORMS.includes(platform as any)
      ? this.translate.instant(`d3.demoLeads.platforms.${platform}`)
      : platform;
  }

  /** Visits and conversion belong to the campaign row only (cumulative, not per period). */
  showsVisits(line: ResultLine): boolean {
    return line.kind === 'campaign';
  }

  num(value: number | null | undefined): string {
    return value === null || value === undefined ? '—' : formatLocalizedNumber(value, this.currentLang);
  }

  pct(value: number | null | undefined): string {
    return formatPercent(value, this.currentLang) ?? '—';
  }

  money(value: number | null | undefined): string {
    return formatSar(value, this.currentLang) ?? '—';
  }

  private updateQuery(changes: Record<string, string | null>): void {
    this.router.navigate([], { relativeTo: this.route, queryParams: changes, queryParamsHandling: 'merge' });
  }
}

import { Component, DestroyRef, OnInit, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { LoginService } from '../../../services/login/login.service';
import { ConnectivityService } from '../../../services/connectivity.service';
import { ConnectivityPartner } from '../../../interfaces/connectivity.model';
import { canManageConnect, connectDate, connectErrorMessage, partnerName, readConnectError } from '../connectivity.util';
import { PARTNER_STATUS_TONES } from '../connectivity.labels';
import { PartnerStatusTabComponent } from './tabs/partner-status-tab.component';
import { PartnerCredentialsTabComponent } from './tabs/partner-credentials-tab.component';
import { PartnerCertificationTabComponent } from './tabs/partner-certification-tab.component';
import { PartnerUnitsTabComponent } from './tabs/partner-units-tab.component';
import { RovingFocusDirective } from '../../../directives/roving-focus.directive';

export type PartnerTab = 'status' | 'credentials' | 'certification' | 'units';
const TABS: { key: PartnerTab; icon: string }[] = [
  { key: 'status', icon: 'toggle-right' },
  { key: 'credentials', icon: 'key' },
  { key: 'certification', icon: 'certificate' },
  { key: 'units', icon: 'home-link' },
];

@Component({
  selector: 'app-partner-details',
  standalone: true,
  imports: [
    CommonModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent,
    PartnerStatusTabComponent, PartnerCredentialsTabComponent, PartnerCertificationTabComponent, PartnerUnitsTabComponent, RovingFocusDirective,
  ],
  templateUrl: './partner-details.component.html',
  styleUrl: './partner-details.component.scss'
})
export class PartnerDetailsComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly route = inject(ActivatedRoute);
  private readonly router = inject(Router);
  private readonly translate = inject(TranslateService);
  private readonly service = inject(ConnectivityService);
  private readonly login = inject(LoginService);

  readonly canManage = computed(() => canManageConnect(this.login.permissions()));
  readonly tabs = TABS;
  readonly tones = PARTNER_STATUS_TONES;

  lang = this.translate.currentLang || 'ar';
  partnerId = '';
  partner: ConnectivityPartner | null = null;
  tab: PartnerTab = 'status';
  loading = false;
  loadError: string | null = null;
  /** The partner doesn't exist (404 / PARTNER_NOT_FOUND) — shown with "back", not "retry". */
  notFound = false;
  logoBroken = false;

  constructor() {
    this.translate.onLangChange.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(e => { this.lang = e.lang; });
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  ngOnInit(): void {
    this.partnerId = this.route.snapshot.paramMap.get('id') ?? '';
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const tab = params.get('tab') as PartnerTab | null;
      this.tab = tab && TABS.some(t => t.key === tab) ? tab : 'status';
    });
    this.load();
  }

  /** Reloads the partner (after a change made in one of the tabs). */
  load(silent = false): void {
    if (!silent) this.loading = true;
    this.loadError = null;
    this.notFound = false;
    this.service.getPartner(this.partnerId).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: p => {
        this.loading = false;
        this.partner = p;
        if (!p) this.notFound = true;
      },
      error: err => {
        this.loading = false;
        if (silent && this.partner) return;
        const e = readConnectError(err);
        // BUG-4182: a missing partner gets the "not found" state like every other details page,
        // not the retryable load error — retrying can't bring it back.
        if (e.code === 'PARTNER_NOT_FOUND' || e.status === 404) this.notFound = true;
        else this.loadError = connectErrorMessage(e, this.translate);
      },
    });
  }

  backToList(): void {
    this.router.navigate(['/', this.lang, 'd3', 'connectivity-partners']);
  }

  onPartnerChanged(p: ConnectivityPartner | null): void {
    if (p && p.id === this.partnerId) this.partner = { ...this.partner!, ...p };
    this.load(true);
  }

  selectTab(tab: PartnerTab): void {
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: tab === 'status' ? null : tab },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  edit(): void {
    this.router.navigate(['/', this.lang, 'd3', 'connectivity-partners', this.partnerId, 'edit']);
  }

  name(p: ConnectivityPartner): string {
    return partnerName(p, this.lang);
  }

  description(p: ConnectivityPartner): string | null {
    return (this.lang === 'en' ? p.description || p.descriptionAr : p.descriptionAr || p.description) || null;
  }

  date(v: string | null): string {
    return connectDate(v, this.lang);
  }

  scopeLabel(scope: string): string {
    const key = `d3.connect.scopes.${scope.replace('.', '_')}`;
    const label = this.translate.instant(key);
    return label === key ? scope : label;
  }
}

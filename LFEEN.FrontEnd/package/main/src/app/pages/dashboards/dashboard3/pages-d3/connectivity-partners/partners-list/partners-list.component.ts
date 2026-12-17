import { Component, DestroyRef, OnInit, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { RowLinkService } from 'src/app/services/row-link.service';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { MaterialModule } from 'src/app/material.module';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { LoginService } from '../../../services/login/login.service';
import { ConnectivityService } from '../../../services/connectivity.service';
import { ConnectivityPartner, PartnerStatus } from '../../../interfaces/connectivity.model';
import { ConnectTabsComponent } from '../components/connect-tabs.component';
import { normalizeSearchText } from '../../../utils/search-text.util';
import {
  canManageConnect,
  connectDate,
  connectErrorMessage,
  connectNumber,
  lastCredentialUse,
  partnerName,
  readConnectError,
} from '../connectivity.util';
import { PARTNER_STATUS_TONES } from '../connectivity.labels';

@Component({
  selector: 'app-partners-list',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, ConnectTabsComponent],
  templateUrl: './partners-list.component.html',
  styleUrl: './partners-list.component.scss'
})
export class PartnersListComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private readonly router = inject(Router);
  private readonly rowLinks = inject(RowLinkService);
  private readonly translate = inject(TranslateService);
  private readonly service = inject(ConnectivityService);
  private readonly login = inject(LoginService);

  readonly canManage = computed(() => canManageConnect(this.login.permissions()));
  readonly tones = PARTNER_STATUS_TONES;

  lang = this.translate.currentLang || 'ar';
  items: ConnectivityPartner[] = [];
  search = '';
  loading = false;
  loadError: string | null = null;
  /** Logos that failed to load fall back to the plug icon. */
  brokenLogos = new Set<string>();

  constructor() {
    this.translate.onLangChange.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(e => { this.lang = e.lang; });
  }

  ngOnInit(): void {
    this.load();
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  get filtered(): ConnectivityPartner[] {
    // Folded like the other admin lists — hamza / taa marbuta / case don't matter (BUG-4363).
    const q = normalizeSearchText(this.search);
    if (!q) return this.items;
    return this.items.filter(p =>
      [p.code, p.name, p.nameAr, p.contactEmail].some(v => normalizeSearchText(v).includes(q))
    );
  }

  load(): void {
    this.loading = true;
    this.loadError = null;
    this.service.listPartners().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: list => {
        this.items = list;
        this.loading = false;
      },
      error: err => {
        this.items = [];
        this.loading = false;
        this.loadError = connectErrorMessage(readConnectError(err), this.translate);
      },
    });
  }

  private partnerTree(p: ConnectivityPartner) {
    return this.router.createUrlTree(['/', this.lang, 'd3', 'connectivity-partners', p.id]);
  }

  /** The row's real address, for its link (BUG-4026). */
  partnerHref(p: ConnectivityPartner): string {
    return this.rowLinks.href(this.partnerTree(p));
  }

  open(p: ConnectivityPartner, event?: Event): void {
    this.rowLinks.open(this.partnerTree(p), event);
  }

  openCreate(): void {
    if (!this.canManage()) return;
    this.router.navigate(['/', this.lang, 'd3', 'connectivity-partners', 'new']);
  }

  edit(p: ConnectivityPartner): void {
    this.router.navigate(['/', this.lang, 'd3', 'connectivity-partners', p.id, 'edit']);
  }

  name(p: ConnectivityPartner): string {
    return partnerName(p, this.lang);
  }

  statusLabel(status: PartnerStatus): string {
    return this.translate.instant(`d3.connect.partnerStatus.${status}`);
  }

  lastUsed(p: ConnectivityPartner): string {
    return connectDate(lastCredentialUse(p), this.lang);
  }

  num(v: number): string {
    return connectNumber(v, this.lang);
  }
}

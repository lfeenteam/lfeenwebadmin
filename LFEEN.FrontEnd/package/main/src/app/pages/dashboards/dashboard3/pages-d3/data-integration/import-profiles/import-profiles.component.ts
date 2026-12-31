import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { MatSelectModule } from '@angular/material/select';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { DataImportProfilesService } from '../../../services/data-import-profiles.service';
import { transportErrorMessage } from '../../../utils/transport-error.util';
import { CoreService } from 'src/app/services/core.service';
import { languageSwitches } from '../../../utils/language-switch.util';
import {
  ImportProfile, ImportProfilePage, PROFILE_KINDS, PROFILE_SCOPE_FILTERS, ProfileAccountLabel, ProfileScopeFilter,
  lastPageIfBeyond, pageFromQuery, profileAccountLabel,
} from '../data-integration.model';
import { diDate, diNumber } from '../data-integration-format';

const PAGE_SIZE = 20;

/**
 * «ربط الأعمدة المحفوظ» (TAS-3900): the column mappings hosts' imports remembered, most used first, with how many
 * accounts mapped the same columns. Filters by scope (account / general) and sheet kind; both live in the URL.
 */
@Component({
  selector: 'app-import-profiles',
  standalone: true,
  imports: [CommonModule, MatSelectModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent],
  templateUrl: './import-profiles.component.html',
  styleUrls: ['../data-integration.scss'],
})
export class ImportProfilesComponent implements OnInit {
  private destroyRef = inject(DestroyRef);
  private service = inject(DataImportProfilesService);
  private translate = inject(TranslateService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private core = inject(CoreService);

  readonly scopes = PROFILE_SCOPE_FILTERS;
  readonly kinds = PROFILE_KINDS;
  scope: ProfileScopeFilter = 'all';
  kind: string | null = null;
  pageNumber = 1;

  page: ImportProfilePage | null = null;
  loading = false;
  loadError: 'forbidden' | 'generic' | null = null;
  errorDetail: string | null = null;
  lang = this.translate.currentLang || 'ar';
  private sub?: Subscription;

  constructor() {
    this.translate.onLangChange.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(e => (this.lang = e.lang));
  }

  ngOnInit(): void {
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(q => {
      const s = q.get('scope') as ProfileScopeFilter | null;
      this.scope = s && this.scopes.includes(s) ? s : 'all';
      const k = q.get('kind');
      this.kind = k && (this.kinds as readonly string[]).includes(k) ? k : null;
      this.pageNumber = pageFromQuery(q.get('page'));
      this.load();
    });
    // TAS-4095: accountName and the field names come in the request's language — read them again on a switch.
    languageSwitches(this.translate, this.core.getLanguage() || this.lang)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.load());
  }

  account(p: ImportProfile): ProfileAccountLabel {
    return profileAccountLabel(p);
  }

  load(): void {
    this.sub?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.errorDetail = null;
    this.sub = this.service.list({ scope: this.scope, kind: this.kind, pageNumber: this.pageNumber, pageSize: PAGE_SIZE })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: page => {
          // An address past the last page (BUG-5322): step back to it instead of «no saved mapping»; loading stays on.
          const last = lastPageIfBeyond(page, this.pageNumber);
          if (last !== null) {
            this.navigate({ page: last > 1 ? last : null }, true);
            return;
          }
          this.page = page;
          this.loading = false;
        },
        error: (err: HttpErrorResponse) => {
          this.loading = false;
          this.page = null;
          this.loadError = err?.status === 403 ? 'forbidden' : 'generic';
          if (this.loadError === 'generic') this.errorDetail = transportErrorMessage(err, this.translate);
        },
      });
  }

  setScope(s: ProfileScopeFilter): void {
    this.navigate({ scope: s === 'all' ? null : s, page: null });
  }

  setKind(k: string | null): void {
    this.navigate({ kind: k, page: null });
  }

  goToPage(n: number): void {
    if (!this.page || n < 1 || n > this.page.totalPages) return;
    this.navigate({ page: n > 1 ? n : null });
  }

  private navigate(queryParams: Record<string, string | number | null>, replaceUrl = false): void {
    this.router.navigate([], { relativeTo: this.route, queryParams, queryParamsHandling: 'merge', replaceUrl });
  }

  open(p: ImportProfile): void {
    this.router.navigate(['/', this.lang, 'd3', 'data-import-profiles', p.id]);
  }

  kindLabel(kind: string): string {
    return kind ? this.translate.instant(`d3.dataIntegration.kinds.${kind}`) : '—';
  }

  date(iso: string | null): string {
    return diDate(iso, this.lang);
  }

  fmt(n: number): string {
    return diNumber(n, this.lang);
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }
}

import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { DataMigrationRequestsService } from '../../../services/data-migration-requests.service';
import { transportErrorMessage } from '../../../utils/transport-error.util';
import {
  MIGRATION_FILTERS, MigrationFilter, MigrationPage, MigrationRequest, lastPageIfBeyond, pageFromQuery,
} from '../data-integration.model';
import { diDateTime, diFileSize, diNumber, diStatusText } from '../data-integration-format';

const PAGE_SIZE = 20;

/**
 * «طلبات نقل البيانات» (TAS-3900): hosts' «انقلولي بياناتي» requests. Open ones by default, oldest first (the queue);
 * a filter per status. The filter and page live in the URL, so Back returns to the same list.
 */
@Component({
  selector: 'app-migration-requests',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent],
  templateUrl: './migration-requests.component.html',
  styleUrls: ['../data-integration.scss'],
})
export class MigrationRequestsComponent implements OnInit {
  private destroyRef = inject(DestroyRef);
  private service = inject(DataMigrationRequestsService);
  private translate = inject(TranslateService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);

  readonly filters = MIGRATION_FILTERS;
  filter: MigrationFilter = 'open';
  pageNumber = 1;

  page: MigrationPage | null = null;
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
      const f = q.get('status') as MigrationFilter | null;
      this.filter = f && this.filters.includes(f) ? f : 'open';
      this.pageNumber = pageFromQuery(q.get('page'));
      this.load();
    });
  }

  load(): void {
    this.sub?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.errorDetail = null;
    this.sub = this.service.list({ filter: this.filter, pageNumber: this.pageNumber, pageSize: PAGE_SIZE })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: page => {
          // An address past the last page (BUG-5322): step back to it instead of «no requests»; loading stays on.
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

  setFilter(f: MigrationFilter): void {
    if (f === this.filter) return;
    this.navigate({ status: f === 'open' ? null : f, page: null });
  }

  goToPage(n: number): void {
    if (!this.page || n < 1 || n > this.page.totalPages) return;
    this.navigate({ status: this.filter === 'open' ? null : this.filter, page: n > 1 ? n : null });
  }

  private navigate(queryParams: Record<string, string | number | null>, replaceUrl = false): void {
    this.router.navigate([], { relativeTo: this.route, queryParams, queryParamsHandling: 'merge', replaceUrl });
  }

  open(r: MigrationRequest): void {
    this.router.navigate(['/', this.lang, 'd3', 'data-migration-requests', r.id]);
  }

  statusText(r: MigrationRequest): string {
    return diStatusText(r, this.translate);
  }

  when(iso: string | null): string {
    return diDateTime(iso, this.lang);
  }

  size(r: MigrationRequest): string {
    return diFileSize(r.fileSizeBytes, this.lang);
  }

  fmt(n: number): string {
    return diNumber(n, this.lang);
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }
}

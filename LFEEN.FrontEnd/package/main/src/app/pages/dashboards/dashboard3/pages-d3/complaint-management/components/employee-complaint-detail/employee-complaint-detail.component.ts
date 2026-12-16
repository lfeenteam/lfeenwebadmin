import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { Observable, Subject, catchError, combineLatest, map, of, startWith, switchMap, tap } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ComplaintService } from '../../services/complaint.service';
import { AR_DATE_LOCALE, EmployeeComplaintDetail, normalizeComplaintReason } from '../../interfaces/complaint.model';
import { DashboardEmptyComponent } from '../../../../../../../components/dashboard3/dashboard-empty/dashboard-empty.component';
import { TextDirPipe } from '../../../../../../../pipes/text-dir.pipe';
import { nameInitials } from 'src/app/pages/dashboards/dashboard3/utils/user-initials.util';
import { isForbiddenError } from 'src/app/pages/dashboards/dashboard3/utils/transport-error.util';

/** 'forbidden': the read was refused with a 403 — "no permission", not a connection error (BUG-3836). */
type LoadState = 'loading' | 'ready' | 'notFound' | 'forbidden' | 'error';

type LoadResult =
  | { kind: 'ok'; detail: EmployeeComplaintDetail }
  | { kind: 'notFound' | 'forbidden' | 'error' };

/**
 * Read-only detail of a complaint filed against an employee (GET /api/complaints/{id}).
 * Opened from the "new complaint against an employee" notification (BUG-2813) — these
 * are not tickets, so the ticket detail page (complaints/:id) can't show them.
 */
@Component({
  selector: 'app-employee-complaint-detail',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, TextDirPipe],
  templateUrl: './employee-complaint-detail.component.html',
  // Same look as the ticket detail page (summary strip, profile row, message card, badges).
  styleUrls: [
    '../host-complaint-detail/host-complaint-detail.component.scss',
    './employee-complaint-detail.component.scss',
  ],
})
export class EmployeeComplaintDetailComponent implements OnInit {
  private translate  = inject(TranslateService);
  private route      = inject(ActivatedRoute);
  private router     = inject(Router);
  private service    = inject(ComplaintService);
  private destroyRef = inject(DestroyRef);

  complaint = signal<EmployeeComplaintDetail | null>(null);
  loadState = signal<LoadState>('loading');
  loading   = computed(() => this.loadState() === 'loading');

  private reload$ = new Subject<void>();

  ngOnInit(): void {
    // Follow :id (reused component when only the id changes, e.g. from notifications).
    combineLatest([this.route.paramMap, this.reload$.pipe(startWith(undefined))]).pipe(
      map(([params]) => params.get('id') ?? ''),
      tap(() => {
        this.complaint.set(null);
        this.loadState.set('loading');
      }),
      switchMap((id): Observable<LoadResult> => !id
        ? of({ kind: 'notFound' })
        : this.service.getEmployeeComplaintById(id).pipe(
            map((detail): LoadResult => ({ kind: 'ok', detail })),
            catchError(err => of<LoadResult>({
              kind: err?.status === 404 || err?.status === 400 ? 'notFound'
                : isForbiddenError(err) ? 'forbidden'
                : 'error',
            })),
          )),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(result => {
      if (result.kind === 'ok') {
        this.complaint.set(result.detail);
        this.loadState.set('ready');
      } else {
        this.loadState.set(result.kind);
      }
    });
  }

  retryLoad(): void {
    this.reload$.next();
  }

  backToList(): void {
    // Back to the complaints-against-employees tab (and its page) when opened from it.
    const q = this.route.snapshot.queryParamMap;
    const tab = q.get('tab') ?? 'employees';
    const page = q.get('page');
    this.router.navigate(['../../'], {
      relativeTo: this.route,
      queryParams: { tab, ...(page ? { page } : {}) },
    });
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  getInitials(name: string | null | undefined): string {
    return nameInitials(name, { fallback: '', singleWord: 1 });
  }

  createdAt(c: EmployeeComplaintDetail): string {
    if (!c.createdAt) return '-';
    const date = new Date(c.createdAt);
    if (isNaN(date.getTime())) return '-';
    return date.toLocaleDateString(
      this.currentDir === 'rtl' ? AR_DATE_LOCALE : 'en-US',
      { year: 'numeric', month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' },
    );
  }

  /** Lower-cased status for the shared badge colours (new / pending / resolved / closed). */
  statusAttr(status: string | null | undefined): string {
    return (status ?? '').trim().toLowerCase();
  }

  /**
   * Localized label for a backend enum value. An unknown reason falls back to a generic
   * "unspecified reason" label; other unknown values are shown as the API sent them.
   */
  enumLabel(group: 'status' | 'complainantType' | 'reason' | 'priority', value: string | null | undefined): string {
    // The reason can come as its number or the client app's old "Behavior" name.
    const v = group === 'reason' ? normalizeComplaintReason(value) : value?.trim();
    if (!v) return '-';
    const key = `d3.complaints.employeeDetail.${group}.${v}`;
    const label = this.translate.instant(key);
    if (label !== key) return label;
    return group === 'reason' ? this.translate.instant('d3.complaints.employeeDetail.reason.Unknown') : v;
  }
}

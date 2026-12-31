import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Observable, Subject, catchError, debounceTime, distinctUntilChanged, forkJoin, map, of, switchMap, tap } from 'rxjs';
import { MaterialModule } from 'src/app/material.module';
import { CoreService } from 'src/app/services/core.service';
import { AR_LOCALE } from 'src/app/utils/locale-format.util';
import { getVisiblePages } from 'src/app/utils/pagination.util';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DELETE_CONFIRM_A11Y, DeleteConfirmDialogComponent } from '../team-management/components/delete-confirm-dialog/delete-confirm-dialog.component';
import { saveBlob } from '../demo-accounts/demo-accounts.util';
import { HostFaqDialogComponent, HostFaqDialogData } from './components/host-faq-dialog/host-faq-dialog.component';
import { HostFaqBulkDialogComponent, HostFaqBulkDialogData, HostFaqBulkDialogResult } from './components/host-faq-bulk-dialog/host-faq-bulk-dialog.component';
import { HOST_FAQ_ORDER_MAX, HOST_FAQ_ORDER_MIN, HOST_FAQ_PAGE_SIZE, HOST_FAQ_PERMISSIONS, HostFaqDto } from './interfaces/host-faq.model';
import { parseHostFaqError } from './interfaces/host-faq-error.util';
import { exportFileName, exportVersion } from './interfaces/host-faq-bulk.util';
import { HostFaqService } from './services/host-faq.service';
import { PermissionService } from '../../services/permission.service';
import { ModuleActions, canToggleActive } from 'src/app/guards/page-access';
import { CountUpDirective } from '../../directives/count-up.directive';
import { transportErrorMessage } from '../../utils/transport-error.util';

/**
 * Host (merchant) app FAQ — TAS-4121 (the tab) + TAS-4096 (export / bulk upload).
 * What the admin writes here shows in the host app and site (GET api/merchant/faqs, visible only).
 */
@Component({
  selector: 'app-host-faq-management',
  standalone: true,
  imports: [CommonModule, FormsModule, TranslateModule, TablerIconsModule, MaterialModule, DashboardLoadingComponent, DashboardEmptyComponent, CountUpDirective],
  templateUrl: './host-faq-management.component.html',
  styleUrls: [
    '../faq-management/faq-management.component.scss',
    '../service-faq-management/service-faq-management.component.scss',
    './host-faq-management.component.scss',
  ],
})
export class HostFaqManagementComponent implements OnInit {
  private api = inject(HostFaqService);
  private dialog = inject(MatDialog);
  private toastr = inject(ToastrService);
  private translate = inject(TranslateService);
  private coreService = inject(CoreService);
  private destroyRef = inject(DestroyRef);
  private perms = inject(PermissionService);

  /**
   * The relay checks MerchantFaqs.Manage on every write (add, edit, show/hide, delete, bulk) and
   * MerchantFaqs.View on the list and the export (TAS-4121 stage 1). ClientFaq.* doesn't count here.
   */
  readonly can = computed<ModuleActions>(() => {
    const manage = this.perms.has(HOST_FAQ_PERMISSIONS.manage);
    return { create: manage, update: manage, delete: manage, activate: manage, deactivate: manage };
  });
  readonly canBulk = computed(() => this.perms.has(HOST_FAQ_PERMISSIONS.manage));
  readonly canExport = computed(() => this.perms.hasAny(HOST_FAQ_PERMISSIONS.view, HOST_FAQ_PERMISSIONS.manage));

  canToggle(faq: HostFaqDto): boolean {
    return canToggleActive(this.can(), faq.isActive);
  }

  readonly dirSignal = computed(() => this.coreService.getOptionsSignal()().dir);
  private readonly isEn = computed(() => this.coreService.getOptionsSignal()().language === 'en');

  readonly includeInactive = signal(true);
  /** Bound to the search box. */
  searchTerm = '';
  /** The debounced term actually sent to the server. */
  private readonly appliedSearch = signal('');

  readonly loading = signal(false);
  readonly loadError = signal(false);
  readonly faqs = signal<HostFaqDto[]>([]);
  /** The whole section (visible + hidden, no search) — the stat cards summarise this. */
  private readonly summaryFaqs = signal<HostFaqDto[]>([]);
  private readonly summaryLoaded = signal(false);
  readonly statsReady = computed(() => this.summaryLoaded());
  readonly busyIds = signal<ReadonlySet<string>>(new Set());

  readonly totalCount = computed(() => this.summaryFaqs().length);
  readonly activeCount = computed(() => this.summaryFaqs().filter(f => f.isActive).length);
  readonly inactiveCount = computed(() => this.summaryFaqs().filter(f => !f.isActive).length);
  readonly activePercent = computed(() => {
    const total = this.totalCount();
    return total ? Math.round((this.activeCount() / total) * 100) : 0;
  });
  readonly hasFilters = computed(() => !!this.appliedSearch());

  // Paging in the browser: the list is read whole (bulk caps it at 200).
  readonly page = signal(1);
  readonly totalPages = computed(() => Math.max(1, Math.ceil(this.faqs().length / HOST_FAQ_PAGE_SIZE)));
  readonly pagedFaqs = computed(() => {
    const start = (Math.min(this.page(), this.totalPages()) - 1) * HOST_FAQ_PAGE_SIZE;
    return this.faqs().slice(start, start + HOST_FAQ_PAGE_SIZE);
  });
  readonly visiblePages = computed(() => getVisiblePages(Math.min(this.page(), this.totalPages()), this.totalPages()));
  readonly rtl = computed(() => this.dirSignal() === 'rtl');

  /** version of the last export taken on this page — the bulk upload falls back to it. */
  private readonly lastExportVersion = signal<string | null>(null);
  readonly exporting = signal(false);

  private readonly load$ = new Subject<void>();
  private readonly search$ = new Subject<string>();

  ngOnInit(): void {
    this.load$.pipe(
      tap(() => { this.loading.set(true); this.loadError.set(false); }),
      switchMap(() => {
        const list$: Observable<HostFaqDto[] | null> = this.api.getAll({
          includeInactive: this.includeInactive(),
          search: this.appliedSearch() || undefined,
        }).pipe(catchError(() => of(null)));
        // Unfiltered view: one request serves both the table and the counts.
        if (!this.isServerFiltered()) return list$.pipe(map(list => ({ list, summary: list })));
        const summary$: Observable<HostFaqDto[] | null> = this.api.getAll({ includeInactive: true })
          .pipe(catchError(() => of(null)));
        return forkJoin({ list: list$, summary: summary$ });
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(res => {
      this.loading.set(false);
      if (res.list === null) {
        this.loadError.set(true);
        this.faqs.set([]);
      } else {
        this.faqs.set(this.sorted(res.list));
      }
      // Stay on the same page after an edit, unless the list got shorter than it.
      if (this.page() > this.totalPages()) this.page.set(this.totalPages());
      if (res.summary === null) {
        this.summaryLoaded.set(false);
        this.summaryFaqs.set([]);
      } else {
        this.summaryFaqs.set(res.summary);
        this.summaryLoaded.set(true);
      }
    });

    this.search$.pipe(
      debounceTime(350),
      map(term => term.trim()),
      distinctUntilChanged(),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(term => {
      this.appliedSearch.set(term);
      this.page.set(1);
      this.reload();
    });

    this.reload();
  }

  reload(): void {
    this.load$.next();
  }

  private isServerFiltered(): boolean {
    return !!this.appliedSearch() || !this.includeInactive();
  }

  onSearchInput(term: string): void {
    this.search$.next(term);
  }

  onIncludeInactiveChange(value: boolean): void {
    this.includeInactive.set(value);
    this.page.set(1);
    this.reload();
  }

  clearFilters(): void {
    this.searchTerm = '';
    this.appliedSearch.set('');
    this.search$.next('');
    this.page.set(1);
    this.reload();
  }

  goToPage(page: number): void {
    if (page < 1 || page > this.totalPages() || page === this.page()) return;
    this.page.set(page);
  }

  question(f: HostFaqDto): string {
    return (this.isEn() ? f.questionEn || f.questionAr : f.questionAr || f.questionEn) ?? '';
  }

  /**
   * The last-edit date and time as two parts, shown on two lines so the cell stays inside its
   * 110px column on tablets (BUG-5328). No valid date → a dash and no time.
   */
  lastUpdatedParts(f: HostFaqDto): { date: string; time: string } {
    const value = f.updatedAtUtc || f.createdAtUtc;
    const date = value ? new Date(value) : null;
    if (!date || isNaN(date.getTime())) return { date: '—', time: '' };
    const locale = this.isEn() ? 'en-US' : AR_LOCALE;
    return {
      date: date.toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' }),
      time: date.toLocaleTimeString(locale, { hour: '2-digit', minute: '2-digit' }),
    };
  }

  /** The answer in the UI language (the other one when it's empty), line breaks kept by the template. */
  answer(f: HostFaqDto): string {
    return (this.isEn() ? f.answerEn || f.answerAr : f.answerAr || f.answerEn) ?? '';
  }

  /** Rows whose answer is open under the question. */
  readonly expanded = signal<ReadonlySet<string>>(new Set());

  isExpanded(id: string): boolean {
    return this.expanded().has(id);
  }

  toggleAnswer(id: string): void {
    this.expanded.update(set => {
      const next = new Set(set);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  isBusy(id: string): boolean {
    return this.busyIds().has(id);
  }

  // ── Add / edit / show-hide / delete ──────────────────────────────────────

  openAddDialog(): void {
    const source = this.summaryLoaded() ? this.summaryFaqs() : this.faqs();
    const max = source.reduce((m, f) => Math.max(m, f.displayOrder), 0);
    const nextOrder = Math.min(HOST_FAQ_ORDER_MAX, Math.max(HOST_FAQ_ORDER_MIN, max + 1));
    this.openDialog({ nextOrder });
  }

  openEditDialog(faq: HostFaqDto): void {
    this.openDialog({ faq, nextOrder: faq.displayOrder });
  }

  private openDialog(data: HostFaqDialogData): void {
    if (!(data.faq ? this.can().update : this.can().create)) return;
    const ref = this.dialog.open(HostFaqDialogComponent, { width: '720px', maxWidth: '95vw', data });
    ref.afterClosed().subscribe(result => {
      if (!result) return;
      if (result === 'notFound') {
        this.toastr.error(this.translate.instant('d3.hostFaq.toast.notFound'));
        this.reload();
        return;
      }
      this.toastr.success(this.translate.instant(data.faq ? 'd3.hostFaq.toast.updateSuccess' : 'd3.hostFaq.toast.addSuccess'));
      this.reload();
    });
  }

  toggleActive(faq: HostFaqDto): void {
    if (!this.canToggle(faq) || this.isBusy(faq.id)) return;
    this.setBusy(faq.id, true);
    this.api.setActive(faq.id, !faq.isActive).subscribe({
      next: dto => {
        this.setBusy(faq.id, false);
        const updated = dto && dto.id ? dto : { ...faq, isActive: !faq.isActive };
        if (!updated.isActive && !this.includeInactive()) {
          this.faqs.update(list => list.filter(f => f.id !== faq.id));
        } else {
          this.faqs.update(list => list.map(f => (f.id === faq.id ? updated : f)));
        }
        this.summaryFaqs.update(list => list.map(f => (f.id === faq.id ? updated : f)));
        this.toastr.success(this.translate.instant(updated.isActive ? 'd3.hostFaq.toast.shown' : 'd3.hostFaq.toast.hidden'));
      },
      error: err => {
        this.setBusy(faq.id, false);
        this.showError(err);
      },
    });
  }

  deleteFaq(faq: HostFaqDto): void {
    if (!this.can().delete) return;
    const ref = this.dialog.open(DeleteConfirmDialogComponent, {
      ...DELETE_CONFIRM_A11Y,
      width: '440px',
      data: { title: 'd3.hostFaq.delete.title', message: 'd3.hostFaq.delete.message' },
      panelClass: 'custom-confirm-dialog',
    });
    ref.afterClosed().subscribe(confirmed => {
      if (!confirmed) return;
      this.setBusy(faq.id, true);
      this.api.delete(faq.id).subscribe({
        next: () => {
          this.setBusy(faq.id, false);
          this.faqs.update(list => list.filter(f => f.id !== faq.id));
          this.summaryFaqs.update(list => list.filter(f => f.id !== faq.id));
          if (this.page() > this.totalPages()) this.page.set(this.totalPages());
          this.toastr.success(this.translate.instant('d3.hostFaq.toast.deleteSuccess'));
        },
        error: err => {
          this.setBusy(faq.id, false);
          this.showError(err);
        },
      });
    });
  }

  // ── Export / bulk upload (TAS-4096) ──────────────────────────────────────

  /** Downloads the export as the server sent it — the backup to go back to (upload it with replace). */
  exportFaqs(): void {
    if (this.exporting() || !this.canExport()) return;
    this.exporting.set(true);
    this.downloadExport().subscribe({
      next: version => {
        this.exporting.set(false);
        this.toastr.success(this.translate.instant(version ? 'd3.hostFaq.toast.exported' : 'd3.hostFaq.toast.exportedNoVersion'));
      },
      error: err => {
        this.exporting.set(false);
        this.toastr.error(transportErrorMessage(err, this.translate) ?? this.translate.instant('d3.hostFaq.bulk.exportFailed'));
      },
    });
  }

  openBulkDialog(): void {
    if (!this.canBulk()) return;
    const data: HostFaqBulkDialogData = {
      lastExportVersion: this.lastExportVersion(),
      exportNow: () => this.downloadExport(),
    };
    const ref = this.dialog.open<HostFaqBulkDialogComponent, HostFaqBulkDialogData, HostFaqBulkDialogResult>(
      // autoFocus 'dialog': focus the dialog itself, not its first button — no focus ring flashing
      // on a control the admin didn't touch.
      HostFaqBulkDialogComponent, { width: '760px', maxWidth: '95vw', data, autoFocus: 'dialog' });
    ref.afterClosed().subscribe(result => {
      if (!result) return;
      // The questions changed: an older export no longer matches, take a new one before the next upload.
      this.lastExportVersion.set(null);
      this.toastr.success(this.translate.instant('d3.hostFaq.toast.bulkApplied'));
      this.reload();
    });
  }

  /** GET export → file download; emits the export's version (also kept for the next upload). */
  private downloadExport(): Observable<string | null> {
    return this.api.exportRaw().pipe(
      map(text => {
        saveBlob(new Blob([text], { type: 'application/json' }), exportFileName());
        const version = exportVersion(text);
        this.lastExportVersion.set(version);
        return version;
      }),
    );
  }

  private showError(err: unknown): void {
    const parsed = parseHostFaqError(err, this.translate);
    const fieldText = Object.values(parsed.fieldErrors).filter(Boolean).join(' - ');
    this.toastr.error(parsed.message || fieldText || this.translate.instant('d3.toast.errorOp'));
    if (parsed.notFound) this.reload();
  }

  private setBusy(id: string, busy: boolean): void {
    this.busyIds.update(set => {
      const next = new Set(set);
      if (busy) next.add(id);
      else next.delete(id);
      return next;
    });
  }

  private sorted(list: HostFaqDto[]): HostFaqDto[] {
    return [...list].sort((a, b) => a.displayOrder - b.displayOrder);
  }
}

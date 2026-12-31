import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { ActivatedRoute, Router } from '@angular/router';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { isForbiddenError } from '../../utils/transport-error.util';
import { PAGE_FLAGS } from 'src/app/config/page-flags';
import { ServiceFaqManagementComponent } from '../service-faq-management/service-faq-management.component';
import { HostFaqManagementComponent } from '../host-faq-management/host-faq-management.component';
import { HOST_FAQ_PERMISSIONS } from '../host-faq-management/interfaces/host-faq.model';
import { CommonModule } from '@angular/common';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MaterialModule } from 'src/app/material.module';
import { MatDialog } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { AddFaqDialogComponent } from './components/add-faq-dialog/add-faq-dialog.component';
import { DELETE_CONFIRM_A11Y, DeleteConfirmDialogComponent } from '../team-management/components/delete-confirm-dialog/delete-confirm-dialog.component';
import { refocusMenuTrigger } from 'src/app/utils/dialog-trigger-focus.util';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { FAQ_DEPARTMENT_OPTIONS, FaqArticle, FaqArticleDto, FaqDepartment, FaqDepartmentOption } from './interfaces/faq.model';
import { FaqService } from './services/faq.service';
import { CoreService } from 'src/app/services/core.service';
import { extractApiErrorMessage, isRecordGoneError } from '../../utils/api-error.util';
import { normalizeSearchText } from '../../utils/search-text.util';
import { PermissionService } from '../../services/permission.service';
import { canToggleActive } from 'src/app/guards/page-access';
import { CountUpDirective } from '../../directives/count-up.directive';
import { RovingFocusDirective } from '../../directives/roving-focus.directive';

type FaqTab = 'client' | 'service' | 'host';

@Component({
  selector: 'app-faq-management',
  standalone: true,
  imports: [CommonModule, TranslateModule, TablerIconsModule, MaterialModule, DashboardLoadingComponent, DashboardEmptyComponent, ServiceFaqManagementComponent, HostFaqManagementComponent, CountUpDirective, RovingFocusDirective],
  templateUrl: './faq-management.component.html',
  styleUrl: './faq-management.component.scss'
})
export class FaqManagementComponent implements OnInit {
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);
  private perms = inject(PermissionService);
  /**
   * BUG-2739 / BUG-4090: each action shows only with its own permission — the API checks
   * ClientFaq.Create / Update / Delete / Activate / Deactivate separately.
   */
  readonly can = computed(() => this.perms.actions('clientfaq'));
  /** The activate/deactivate item for an article in its current state. */
  canToggle(article: FaqArticle): boolean {
    return canToggleActive(this.can(), article.status === 'active');
  }
  /** Whether the row menu has any item (otherwise the ⋮ button is not shown). */
  hasRowActions(article: FaqArticle): boolean {
    return this.can().update || this.can().delete || this.canToggle(article);
  }

  /** Client app FAQ / service (worker) app FAQ — kept in the URL as ?tab=service (TAS-2317). */
  readonly showServiceTab = PAGE_FLAGS['service-faq'] !== false;
  /**
   * Host app FAQ — ?tab=host (TAS-4121 / TAS-4096): where its page flag is on, and only to an admin
   * the relay lets read it (MerchantFaqs.View or .Manage), so nobody lands on a 403 tab.
   */
  readonly showHostTab = PAGE_FLAGS['host-faq'] === true
    && this.perms.hasAny(HOST_FAQ_PERMISSIONS.view, HOST_FAQ_PERMISSIONS.manage);
  /** The tabs shown, in order; with "client" alone the switch is not shown. */
  readonly tabs: readonly FaqTab[] = [
    'client',
    ...(this.showServiceTab ? ['service' as const] : []),
    ...(this.showHostTab ? ['host' as const] : []),
  ];
  readonly activeTab = signal<FaqTab>('client');
  /** Position of the active tab — moves the sliding indicator. */
  readonly activeTabIndex = computed(() => Math.max(0, this.tabs.indexOf(this.activeTab())));
  /** The client list loads the first time its tab is shown, not on every page open. */
  private clientLoaded = false;

  readonly departmentOptions = FAQ_DEPARTMENT_OPTIONS;
  departmentFilter = signal<FaqDepartment | 'all'>('all');
  loading = signal(false);
  /** The article list failed to load — the page shows an error + retry, not "no articles". */
  loadError = signal(false);
  /** The failed load was a 403 — the inline error says "no permission" (BUG-2496). */
  loadForbidden = signal(false);

  private articles = signal<FaqArticle[]>([]);
  /** The list has arrived at least once — until then the counts are unknown, not 0 (BUG-3959). */
  private loaded = signal(false);
  /** Stat cards and chip counts show real figures; otherwise "—". */
  readonly statsReady = computed(() => this.loaded() && !this.loadError());

  /** Client-side search over both languages' titles and answers. */
  searchTerm = signal('');
  /** Rows whose answer preview is open. */
  readonly expanded = signal<ReadonlySet<string>>(new Set());

  filteredArticles = computed(() => {
    const filter = this.departmentFilter();
    // «الغاء الحجز» also finds «إلغاء الحجز» (BUG-4363).
    const term = normalizeSearchText(this.searchTerm());
    let list = filter === 'all' ? this.articles() : this.articles().filter(a => a.department === filter);
    if (term) {
      list = list.filter(a =>
        [a.titleAr, a.titleEn, a.contentAr, a.contentEn].some(v => normalizeSearchText(v).includes(term)));
    }
    // displayOrder is per department (BUG-3222), so "all" keeps each department's articles
    // together, in the chips' order, instead of interleaving every department's 1, 2, 3…
    const rank = (a: FaqArticle) => {
      const i = this.departmentOptions.findIndex(d => d.value === a.department);
      return i === -1 ? this.departmentOptions.length : i;
    };
    return [...list].sort((a, b) =>
      filter === 'all' ? rank(a) - rank(b) || a.order - b.order : a.order - b.order);
  });

  /** The order number only means something inside one department, so "all" hides the column. */
  showOrderColumn = computed(() => this.departmentFilter() !== 'all');

  totalCount = computed(() => this.articles().length);
  activeCount = computed(() => this.articles().filter(a => a.status === 'active').length);
  inactiveCount = computed(() => this.articles().filter(a => a.status === 'inactive').length);
  /** Share of articles that are active, 0–100. */
  activePercent = computed(() => {
    const total = this.totalCount();
    return total ? Math.round((this.activeCount() / total) * 100) : 0;
  });
  /** Article count per department, for the filter chips. */
  deptCounts = computed(() => {
    const counts: Record<string, number> = {};
    for (const a of this.articles()) {
      if (a.department) counts[a.department] = (counts[a.department] || 0) + 1;
    }
    return counts;
  });
  hasFilters = computed(() => this.departmentFilter() !== 'all' || !!this.searchTerm().trim());

  selectedDeptLabel(): string {
    const filter = this.departmentFilter();
    if (filter === 'all') return this.translate.instant('d3.faq.filter.all');
    const opt = this.departmentOptions.find(d => d.value === filter);
    return opt ? this.deptOptionLabel(opt) : this.translate.instant('d3.faq.filter.all');
  }

  constructor(
    private translate: TranslateService,
    private dialog: MatDialog,
    private toastr: ToastrService,
    private faqService: FaqService,
    private coreService: CoreService
  ) {}

  // Sourced from CoreService's signal (not translate.currentLang) so [dir] updates
  // the instant the language changes, instead of waiting on the next zone.js change
  // detection tick that happens to run after ngx-translate resolves its language.
  readonly dirSignal = computed(() => this.coreService.getOptionsSignal()().dir);

  // The row's bold title follows the UI language; the other language is shown as the subtitle.
  readonly isEn = computed(() => this.coreService.getOptionsSignal()().language === 'en');

  ngOnInit(): void {
    // Follows the URL, so refresh, back/forward and a direct ?tab=service / ?tab=host link all open
    // the right tab. A tab that is off (or unknown) opens the client tab, as before.
    this.route.queryParamMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(params => {
      const requested = params.get('tab') as FaqTab | null;
      const tab: FaqTab = requested && requested !== 'client' && this.tabs.includes(requested) ? requested : 'client';
      this.activeTab.set(tab);
      if (tab === 'client' && !this.clientLoaded) {
        this.clientLoaded = true;
        this.loadArticles();
      }
    });
  }

  setTab(tab: FaqTab): void {
    if (tab === this.activeTab()) return;
    this.router.navigate([], {
      relativeTo: this.route,
      queryParams: { tab: tab === 'client' ? null : tab },
      queryParamsHandling: 'merge',
      replaceUrl: true,
    });
  }

  private mapDtoToArticle(dto: FaqArticleDto): FaqArticle {
    return {
      externalId: dto.externalId,
      order: dto.displayOrder,
      titleEn: dto.titleEn,
      titleAr: dto.titleAr,
      contentEn: dto.bodyEn,
      contentAr: dto.bodyAr,
      department: dto.department,
      status: dto.isActive ? 'active' : 'inactive',
    };
  }

  loadArticles(): void {
    this.loading.set(true);
    this.loadError.set(false);
    this.loadForbidden.set(false);
    this.faqService.getArticles({ activeOnly: false }).subscribe({
      next: (response) => {
        this.articles.set(response.data.map(dto => this.mapDtoToArticle(dto)));
        this.loaded.set(true);
        this.loading.set(false);
      },
      error: (err) => {
        // Inline error state + retry instead of a toast over an empty table.
        this.articles.set([]);
        this.loaded.set(false);
        this.loadForbidden.set(isForbiddenError(err));
        this.loadError.set(true);
        this.loading.set(false);
      }
    });
  }

  setDeptFilter(value: FaqDepartment | 'all'): void {
    this.departmentFilter.set(value);
  }

  clearFilters(): void {
    this.departmentFilter.set('all');
    this.searchTerm.set('');
  }

  isExpanded(id: string): boolean {
    return this.expanded().has(id);
  }

  toggleExpand(id: string): void {
    this.expanded.update(set => {
      const next = new Set(set);
      next.has(id) ? next.delete(id) : next.add(id);
      return next;
    });
  }

  /** The answer in the UI language, falling back to the other one. */
  answer(article: FaqArticle): string {
    return this.isEn() ? (article.contentEn || article.contentAr) : (article.contentAr || article.contentEn);
  }

  departmentLabel(dept: FaqDepartment): string {
    const opt = this.departmentOptions.find(d => d.value === dept);
    return opt ? this.deptOptionLabel(opt) : '';
  }

  deptOptionLabel(opt: FaqDepartmentOption): string {
    return this.translate.currentLang === 'en' ? opt.labelEn : opt.labelAr;
  }

  openAddDialog(): void {
    if (!this.can().create) return;
    const nextOrder = this.articles().reduce((max, a) => Math.max(max, a.order), 0) + 1;
    // The order is per department, so the dialog suggests the next one of the department picked.
    const nextOrderByDept: Record<string, number> = {};
    for (const a of this.articles()) {
      if (a.department) nextOrderByDept[a.department] = Math.max(nextOrderByDept[a.department] ?? 1, a.order + 1);
    }
    const dialogRef = this.dialog.open(AddFaqDialogComponent, {
      width: '560px',
      maxWidth: '95vw',
      ariaLabelledBy: 'faq-dialog-title',
      data: { nextOrder, nextOrderByDept }
    });

    // The dialog saves the article itself and closes only with the saved result.
    dialogRef.afterClosed().subscribe((dto?: FaqArticleDto) => {
      if (!dto) return;
      this.articles.update(list => [...list, this.mapDtoToArticle(dto)]);
      this.toastr.success(this.translate.instant('d3.faq.toast.addSuccess'));
    });
  }

  openEditDialog(article: FaqArticle): void {
    if (!this.can().update) return;
    this.faqService.getArticleById(article.externalId).subscribe({
      next: (dto) => {
        const fresh = this.mapDtoToArticle(dto);
        const dialogRef = this.dialog.open(AddFaqDialogComponent, {
          width: '560px',
          maxWidth: '95vw',
          ariaLabelledBy: 'faq-dialog-title',
          data: { article: fresh, nextOrder: fresh.order }
        });

        dialogRef.afterClosed().subscribe((updatedDto?: FaqArticleDto) => {
          if (!updatedDto) return;
          this.articles.update(list => list.map(a => a.externalId === fresh.externalId ? this.mapDtoToArticle(updatedDto) : a));
          this.toastr.success(this.translate.instant('d3.faq.toast.updateSuccess'));
        });
      },
      error: err => this.showError(err)
    });
  }

  private showError(err: unknown): void {
    // BUG-4375: the article was deleted from another tab — refresh so it leaves the list
    // (same as the service-app tab does).
    if (isRecordGoneError(err)) {
      this.toastr.error(this.translate.instant('d3.faq.toast.notFound'));
      this.loadArticles();
      return;
    }
    this.toastr.error(extractApiErrorMessage(err, this.translate.instant('d3.toast.errorOp')));
  }

  /** `trigger`: the row's ⋮ button — the menu item that opened the dialog is gone when it closes (BUG-4237). */
  toggleStatus(article: FaqArticle, trigger?: HTMLElement): void {
    if (!this.canToggle(article)) return;
    const isActivating = article.status === 'inactive';
    const titleKey = isActivating ? 'd3.faq.toggle.activateTitle' : 'd3.faq.toggle.deactivateTitle';
    const messageKey = isActivating ? 'd3.faq.toggle.activateMessage' : 'd3.faq.toggle.deactivateMessage';

    const dialogRef = this.dialog.open(DeleteConfirmDialogComponent, {
      width: '440px',
      data: { title: titleKey, message: messageKey, tone: isActivating ? 'success' : 'warning' },
      panelClass: 'custom-confirm-dialog',
      ...DELETE_CONFIRM_A11Y
    });

    dialogRef.afterClosed().subscribe(confirmed => {
      refocusMenuTrigger(trigger);
      if (!confirmed) return;

      const request$ = isActivating
        ? this.faqService.activateArticle(article.externalId)
        : this.faqService.deactivateArticle(article.externalId);

      request$.subscribe({
        next: (updatedDto) => {
          this.articles.update(list => list.map(a => a.externalId === article.externalId ? this.mapDtoToArticle(updatedDto) : a));
          this.toastr.success(this.translate.instant('d3.faq.toast.statusUpdateSuccess'));
        },
        error: err => this.showError(err)
      });
    });
  }

  deleteArticle(article: FaqArticle, trigger?: HTMLElement): void {
    if (!this.can().delete) return;
    const dialogRef = this.dialog.open(DeleteConfirmDialogComponent, {
      width: '440px',
      data: { title: 'd3.faq.delete.title', message: 'd3.faq.delete.message' },
      panelClass: 'custom-confirm-dialog',
      ...DELETE_CONFIRM_A11Y
    });

    dialogRef.afterClosed().subscribe(confirmed => {
      refocusMenuTrigger(trigger);
      if (!confirmed) return;

      this.faqService.deleteArticle(article.externalId).subscribe({
        next: () => {
          this.articles.update(list => list.filter(a => a.externalId !== article.externalId));
          this.toastr.success(this.translate.instant('d3.faq.toast.deleteSuccess'));
        },
        error: err => this.showError(err)
      });
    });
  }
}

import { ChangeDetectorRef, Component, ElementRef, HostListener, OnDestroy, OnInit, ViewChild, computed, effect, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { ActivatedRoute, NavigationEnd, Router, RouterModule } from '@angular/router';
import { SidebarComponent } from '../../../components/dashboard3/sidebar/sidebar.component';
import { HeaderComponent } from '../../../components/dashboard3/header/header.component';
import { PageHeaderComponent } from '../../../components/dashboard3/page-header/page-header.component';
import { ClientChatFabComponent } from '../../../components/dashboard3/client-chat-fab/client-chat-fab.component';
import { CommonModule, DOCUMENT } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MaterialModule } from 'src/app/material.module';
import { filter, Subscription } from 'rxjs';
import { CoreService } from '../../../services/core.service';
import { D3HeaderType, D3RouteHeaderData } from './interfaces/dashboard3-header.model';
import { ComplaintService } from './pages-d3/complaint-management/services/complaint.service';
import { PageBackOverrideService } from './services/page-back-override.service';
import { PageTitleOverrideService } from './services/page-title-override.service';
import { PageBreadcrumbTrailService } from './services/page-breadcrumb-trail.service';
import { ClientSupportHubService } from './services/client-support-hub.service';
import { AdminNotificationsStore } from './services/admin-notifications-store.service';
import { ShellScrollRestorationService } from './services/shell-scroll-restoration.service';
import { ShellMainFocusService } from './services/shell-main-focus.service';
import { PermissionService } from './services/permission.service';
import { recallListQuery } from './utils/list-query-memory';
import { Title } from '@angular/platform-browser';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { environment } from 'src/environments/environment';

const SIDEBAR_COLLAPSED_KEY = 'd3.sidebarCollapsed';

function readSidebarCollapsed(): boolean {
  try {
    return localStorage.getItem(SIDEBAR_COLLAPSED_KEY) === '1';
  } catch {
    return false;
  }
}

@Component({
  selector: 'app-dashboard3',
  standalone: true,
  imports: [
    SidebarComponent,
    HeaderComponent,
    PageHeaderComponent,
    ClientChatFabComponent,
    RouterModule,
    CommonModule,
    FormsModule,
    MaterialModule,
    TranslateModule,
  ],
  templateUrl: './dashboard3.component.html',
  styleUrl: './dashboard3.component.scss',
  providers: [ShellScrollRestorationService, ShellMainFocusService],
})
export class AppDashboard3Component implements OnInit, OnDestroy {
  private settings = inject(CoreService);

  // main.page-content is the shell's only scroller, so back/forward restore its scroll here
  // (the router's withInMemoryScrolling only handles the window) — BUG-3973.
  @ViewChild('pageContent', { static: true }) private pageContent?: ElementRef<HTMLElement>;
  private readonly scrollRestoration = inject(ShellScrollRestorationService);
  // BUG-4215: skip link target, and focus back to the content after opening a page from inside it.
  private readonly mainFocus = inject(ShellMainFocusService);

  // Sourced from CoreService's signal (not translate.currentLang) so the dir
  // attribute — which the sidebar/header/every routed page inherit from —
  // updates the instant the language changes, instead of waiting on a getter
  // to be re-checked by change detection (which a lang switch doesn't reliably trigger).
  readonly currentDir = computed(() => this.settings.getOptionsSignal()().dir);

  // Toasts render in a container appended to <body>, outside the [dir] wrapper
  // above, so they never inherit RTL. This body class lets _toast.scss mirror them.
  private readonly document = inject(DOCUMENT);
  private readonly syncBodyDir = effect(() => {
    this.document.body.classList.toggle('d3-rtl', this.currentDir() === 'rtl');
    // Test builds: the Flow report button is also appended to <body>. Its script fixes it
    // to the right once at load, so this class lets styles.scss move it to the left (the
    // sidebar side) in English, mirroring Arabic — leaving the content corner to the chat FAB.
    this.document.body.classList.toggle('d3-flow-start', this.flowReportOn && this.currentDir() !== 'rtl');
  });

  // Remembered per browser: an admin who prefers the icon rail keeps it across reloads.
  sidebarCollapsed = readSidebarCollapsed();
  // Test builds show the Flow "report an issue" button, kept on the sidebar side (see syncBodyDir).
  readonly flowReportOn = !!environment.flowReport;
  sidebarMobileOpen = false;
  private drawerReturnFocus: HTMLElement | null = null;
  private readonly dialog = inject(MatDialog);
  private readonly cdr = inject(ChangeDetectorRef);

  // The sidebar is an overlay drawer only up to this width (same breakpoint as dashboard3.component.scss).
  private readonly drawerQuery = this.document.defaultView?.matchMedia('(max-width: 992px)') ?? null;
  private readonly onDrawerQueryChange = (e: MediaQueryListEvent) => {
    // Widened past the breakpoint with the drawer open: the sidebar is back in the layout,
    // so drop the drawer state instead of leaving the page inert behind a drawer that isn't one.
    if (!e.matches && this.sidebarMobileOpen) {
      this.sidebarMobileOpen = false;
      this.drawerReturnFocus = null;
    }
  };

  /** The drawer is open as a modal: the page behind the backdrop is inert and focus stays in the drawer. */
  get drawerModal(): boolean {
    return this.sidebarMobileOpen && (this.drawerQuery?.matches ?? true);
  }

  headerType: D3HeaderType = 'ceo';
  pageTitleKey = '';
  pageBreadcrumbKey = 'd3.header.platform';
  pageBreadcrumbRoute: string[] | null = null;
  pageBreadcrumbQueryParams: Record<string, string> | null = null;
  pageShowLive = true;
  pageShowDate = true;
  pageShowBack = false;
  pageStatusBadge: { text: string; color: string } | null = null;
  pageActionButton: { text: string; icon?: string; color?: string; action: string } | null = null;

  isLoginRoute = false;
  isComplaintsRoute = false;

  // BUG-4171: the floating chat button lists customer tickets (GET client-tickets needs
  // ClientTickets.View). Without it the server answers 403, so the button isn't shown at
  // all — no request, and no "no active conversations" that hides the missing permission.
  private readonly perms = inject(PermissionService);
  readonly canSeeChatFab = computed(() => this.perms.has('ClientTickets.View'));

  private routeSub?: Subscription;
  private languageSub?: Subscription;

  constructor(
    private router: Router,
    private route: ActivatedRoute,
    private complaintService: ComplaintService,
    private pageBackOverride: PageBackOverrideService,
    private pageTitleOverride: PageTitleOverrideService,
    private pageBreadcrumbTrail: PageBreadcrumbTrailService,
    private clientSupportHub: ClientSupportHubService,
    private notificationsStore: AdminNotificationsStore,
    private titleService: Title,
    private translate: TranslateService
  ) {}

  get pageTitleOverrideText(): string | null {
    return this.pageTitleOverride.title();
  }

  get pageExtraCrumbs() {
    return this.pageBreadcrumbTrail.crumbs();
  }

  ngOnInit(): void {
    this.updateIsLoginRoute();
    this.applyRouteHeaderData();
    this.updateBrowserTitle();
    this.connectHubIfAuthenticated();
    if (this.pageContent) {
      this.scrollRestoration.attach(this.pageContent.nativeElement);
      this.mainFocus.attach(this.pageContent.nativeElement);
    }
    this.routeSub = this.router.events
      .pipe(filter((event) => event instanceof NavigationEnd))
      .subscribe(() => {
        this.updateIsLoginRoute();
        this.applyRouteHeaderData();
        this.updateBrowserTitle();
        this.connectHubIfAuthenticated();
      });
    this.languageSub = this.translate.onLangChange.subscribe(() => this.updateBrowserTitle());
    this.drawerQuery?.addEventListener('change', this.onDrawerQueryChange);
  }

  private connectHubIfAuthenticated(): void {
    if (!this.isLoginRoute) {
      this.clientSupportHub.connect();
      this.notificationsStore.connect();
    }
  }

  ngOnDestroy(): void {
    this.routeSub?.unsubscribe();
    this.languageSub?.unsubscribe();
    this.drawerQuery?.removeEventListener('change', this.onDrawerQueryChange);
    this.clientSupportHub.disconnect();
    this.notificationsStore.disconnect();
    this.document.body.classList.remove('d3-rtl', 'd3-flow-start');
  }

  private updateBrowserTitle(): void {
    const titleKey = this.pageTitleKey || (this.isLoginRoute ? 'd3.loginPage.form.title' : 'd3.sidebar.dashboard');
    const translatedTitle = this.translate.instant(titleKey);
    const supervisorTitle = this.translate.instant('d3.header.supervisorTitle');
    this.titleService.setTitle(`${supervisorTitle} | ${translatedTitle}`);
  }

  private updateIsLoginRoute(): void {
    // Signed-out pages: no sidebar/header and no realtime hubs.
    const path = this.router.url.split('?')[0];
    this.isLoginRoute = ['/login', '/forgot-password', '/reset-password'].some(p => path.includes(p));
    // The complaints pages already list and open the client chats themselves, so the floating
    // chat button there is a duplicate that only ends up covering the chat panel.
    this.isComplaintsRoute = /\/d3\/complaints(\/|$)/.test(path);
  }

  private applyRouteHeaderData(): void {
    this.pageTitleOverride.clear();
    this.pageBreadcrumbTrail.clear();
    let child = this.route.firstChild;
    while (child?.firstChild) {
      child = child.firstChild;
    }
    const data = (child?.snapshot.data ?? {}) as D3RouteHeaderData;
    const isViewOnly = child?.snapshot.queryParamMap.get('mode') === 'view';

    this.headerType = data.header ?? 'page';
    this.pageTitleKey = data.titleKey ?? '';
    this.pageBreadcrumbKey = data.breadcrumbKey ?? 'd3.header.platform';
    this.pageShowLive = data.showLive ?? true;
    this.pageShowDate = data.showDate ?? true;
    this.pageShowBack = data.showBack ?? false;
    this.pageStatusBadge = isViewOnly ? null : (data.statusBadge ?? null);
    this.pageActionButton = isViewOnly ? null : (data.actionButton ?? null);

    if (data.breadcrumbRoute) {
      const lang = this.route.snapshot.parent?.params['lang'] ?? 'ar';
      const params = child?.snapshot.paramMap;
      const resolved = data.breadcrumbRoute.replace(/:(\w+)/g, (_, key) => params?.get(key) ?? key);
      this.pageBreadcrumbRoute = ['/', lang, 'd3', ...resolved.split('/')];

      // Carry the current page's own `tab` query param (e.g. complaints/:id?tab=hosts)
      // into the breadcrumb link — otherwise clicking it always lands back on the
      // complaints list's default 'customers' tab, regardless of which tab you came from.
      // BUG-2602: the list page travels with it, so the breadcrumb returns to that page too.
      const tab = child?.snapshot.queryParamMap.get('tab');
      const page = child?.snapshot.queryParamMap.get('page');
      // BUG-4392: lists whose filters aren't in the details URL (demo accounts, platform offers)
      // remember them instead — the breadcrumb goes back to the same tab, like the back arrow.
      this.pageBreadcrumbQueryParams = tab
        ? { tab, ...(page ? { page } : {}) }
        : data.breadcrumbKeepListQuery
          ? recallListQuery(data.breadcrumbRoute)
          : null;
    } else {
      this.pageBreadcrumbRoute = null;
      this.pageBreadcrumbQueryParams = null;
    }
  }

  onSidebarCollapsedChange(collapsed: boolean): void {
    this.sidebarCollapsed = collapsed;
    try {
      localStorage.setItem(SIDEBAR_COLLAPSED_KEY, collapsed ? '1' : '0');
    } catch {
      // Storage blocked (private mode / policy) — the choice just isn't remembered.
    }
  }

  toggleMobileSidebar(): void {
    if (this.sidebarMobileOpen) {
      this.closeMobileSidebar();
      return;
    }
    // Remember the ☰ button so focus can go back to it when the drawer closes.
    const active = this.document.activeElement;
    this.drawerReturnFocus = active instanceof HTMLElement ? active : null;
    this.sidebarMobileOpen = true;
    // The drawer is display:none until this change renders — move focus into it on the next tick.
    setTimeout(() => {
      const drawer = this.document.getElementById('d3-main-sidebar');
      const target = drawer?.querySelector<HTMLElement>('.d3-mobile-close')
        ?? drawer?.querySelector<HTMLElement>('a[href], button:not([disabled])');
      target?.focus();
    });
  }

  closeMobileSidebar(): void {
    if (!this.sidebarMobileOpen) return;
    this.sidebarMobileOpen = false;
    // The header may have been swapped by a navigation (dashboard ↔ page header) — fall back to the live ☰.
    const back = this.drawerReturnFocus?.isConnected
      ? this.drawerReturnFocus
      : this.document.querySelector<HTMLElement>('.d3-page-sidebar-toggle, .d3-sidebar-toggle');
    this.drawerReturnFocus = null;
    // The page behind the drawer is inert while it's open, and an inert ☰ can't take focus —
    // render the closed state (inert removed) before moving focus back.
    this.cdr.detectChanges();
    back?.focus();
  }

  /** Esc closes the mobile drawer — unless a dialog is open, which owns Esc itself. */
  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (!this.sidebarMobileOpen || this.dialog.openDialogs.length) return;
    this.closeMobileSidebar();
  }

  /**
   * «تخطَّ إلى المحتوى الرئيسي». Always handled here: with hash routing a bare "#d3-main-content"
   * would go through the router instead of to <main>.
   */
  skipToMain(event: Event): void {
    event.preventDefault();
    this.mainFocus.focusMain();
  }

  onPageBack(): void {
    if (this.pageBackOverride.consume()) return;
    window.history.back();
  }

  /** The route's action button, minus "Close & resolve" while the open ticket can't be closed
   * (still loading, not found, failed, already finished, or a view-only admin). */
  get headerActionButton() {
    const btn = this.pageActionButton;
    if (btn?.action === 'resolveComplaint' && this.complaintService.detailReadOnly()) return null;
    return btn;
  }

  onPageAction(action: string): void {
    if (action !== 'resolveComplaint') return;
    this.complaintService.emitCloseDialog();
  }
}

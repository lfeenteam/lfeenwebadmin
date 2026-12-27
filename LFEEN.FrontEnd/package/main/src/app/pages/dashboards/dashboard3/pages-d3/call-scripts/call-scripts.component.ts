import { Component, DestroyRef, ElementRef, HostListener, NgZone, OnInit, QueryList, ViewChildren, afterNextRender, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { A11yModule } from '@angular/cdk/a11y';
import { CommonModule } from '@angular/common';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { MaterialModule } from 'src/app/material.module';
import { MatDialog } from '@angular/material/dialog';
import { ToastrService } from 'ngx-toastr';
import { CoreService } from 'src/app/services/core.service';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DELETE_CONFIRM_A11Y, DeleteConfirmDialogComponent } from '../team-management/components/delete-confirm-dialog/delete-confirm-dialog.component';
import { LoginService } from '../../services/login/login.service';
import { CALL_SCRIPT_SCENARIOS, CallScript, callScriptVersionField, scenarioDisplayName, scenarioHint } from './interfaces/call-script.model';
import { isStaleError } from 'src/app/guards/stale-state.util';
import { isCallScriptNotFound, resolveCallScriptError } from './interfaces/call-script-error.util';
import { CallScriptsService } from './services/call-scripts.service';
import { CallScriptDialogComponent, CallScriptDialogResult, CallScriptFileState } from './components/call-script-dialog/call-script-dialog.component';
import { activateConfirmContent } from './interfaces/call-script-activate.util';
import { appLocale } from 'src/app/utils/locale-format.util';
import { normalizeSearchText } from '../../utils/search-text.util';
import { CopyService } from '../../services/copy.service';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';

@Component({
  selector: 'app-call-scripts',
  standalone: true,
  imports: [CommonModule, TranslateModule, TablerIconsModule, MaterialModule, DashboardLoadingComponent, DashboardEmptyComponent, A11yModule, AppPluralPipe],
  templateUrl: './call-scripts.component.html',
  styleUrls: ['./call-scripts.component.scss', './call-scripts-layout.scss']
})
export class CallScriptsComponent implements OnInit {
  private readonly copier = inject(CopyService);
  private dialog = inject(MatDialog);
  private toastr = inject(ToastrService);
  private translate = inject(TranslateService);
  private service = inject(CallScriptsService);
  private coreService = inject(CoreService);
  private login = inject(LoginService);
  private readonly destroyRef = inject(DestroyRef);

  readonly canManage = computed(() => this.hasPermission('callscripts.manage'));
  readonly dirSignal = computed(() => this.coreService.getOptionsSignal()().dir);

  loading = signal(false);
  loadError = signal(false);
  forbidden = signal(false);

  private scripts = signal<CallScript[]>([]);

  // Sorted for display only — never used to invent a row that isn't in the API response.
  sortedScripts = computed(() =>
    [...this.scripts()].sort((a, b) => {
      if (a.scenarioType !== b.scenarioType) return a.scenarioType.localeCompare(b.scenarioType);
      if (a.isActive !== b.isActive) return a.isActive ? -1 : 1;
      return +new Date(b.updatedAt) - +new Date(a.updatedAt);
    })
  );

  totalCount = computed(() => this.scripts().length);
  activeCount = computed(() => this.scripts().filter(s => s.isActive).length);
  /** Scenarios that actually hold at least one version (not every defined scenario). */
  usedScenarioCount = computed(() => new Set(this.scripts().map(s => s.scenarioType)).size);

  // ── Filters & grouping (display only) ──

  readonly statusOptions = ['all', 'active', 'inactive'] as const;
  scenarioFilter = signal<string>('all');
  statusFilter = signal<'all' | 'active' | 'inactive'>('all');
  search = signal('');
  collapsed = signal(new Set<string>());
  private expanded = signal(new Set<string>());
  selected = signal<CallScript | null>(null);
  private static readonly GROUP_PAGE = 8;

  /** The known scenarios plus any other type the API returns, in a stable order. */
  scenarioTabs = computed(() => {
    const extra = this.scripts().map(s => s.scenarioType).filter(t => !CALL_SCRIPT_SCENARIOS.includes(t));
    return [...CALL_SCRIPT_SCENARIOS, ...new Set(extra)];
  });

  missingScenarios = computed(() => CALL_SCRIPT_SCENARIOS.filter(t => !this.scripts().some(s => s.scenarioType === t && s.isActive)));

  lastUpdated = computed(() => [...this.scripts()].sort((a, b) => +new Date(b.updatedAt) - +new Date(a.updatedAt))[0] ?? null);

  private matches(s: CallScript): boolean {
    if (this.statusFilter() === 'active' && !s.isActive) return false;
    if (this.statusFilter() === 'inactive' && s.isActive) return false;
    // Folded like the other admin lists — hamza / taa marbuta / case don't matter (BUG-4363).
    const q = normalizeSearchText(this.search());
    if (!q) return true;
    const hay = normalizeSearchText(`#${s.id} ${s.id} ${s.audioFileUrl} ${s.options.map(o => `${o.digit} ${o.description}`).join(' ')}`);
    return hay.includes(q);
  }

  /** One group per scenario: active version first, then the most recently updated. */
  groups = computed(() => {
    const types = this.scenarioFilter() === 'all' ? this.scenarioTabs() : [this.scenarioFilter()];
    return types
      .map(type => {
        const items = this.sortedScripts().filter(s => s.scenarioType === type && this.matches(s));
        return { type, items, hasActive: items.some(s => s.isActive), scenarioHasActive: this.scenarioHasActive(type) };
      })
      .filter(g => g.items.length);
  });

  /**
   * Whether the scenario has an active script, ignoring the filters. The API's
   * scenarioHasActiveScript wins; the list itself is the fallback for an API that doesn't send it.
   */
  scenarioHasActive(type: string): boolean {
    const rows = this.scripts().filter(s => s.scenarioType === type);
    const fromApi = rows.find(s => typeof s.scenarioHasActiveScript === 'boolean')?.scenarioHasActiveScript;
    return fromApi ?? rows.some(s => s.isActive);
  }

  filteredCount = computed(() => this.groups().reduce((n, g) => n + g.items.length, 0));

  countFor(type: string): number {
    return this.scripts().filter(s => s.scenarioType === type).length;
  }

  visibleItems(g: { type: string; items: CallScript[] }): CallScript[] {
    return this.expanded().has(g.type) ? g.items : g.items.slice(0, CallScriptsComponent.GROUP_PAGE);
  }

  showAll(type: string): void {
    this.expanded.update(set => new Set(set).add(type));
  }

  toggleGroup(type: string): void {
    this.collapsed.update(set => { const n = new Set(set); n.has(type) ? n.delete(type) : n.add(type); return n; });
  }

  setScenario(type: string): void {
    this.scenarioFilter.set(type);
    this.thumbReady = true;
    setTimeout(() => this.moveThumb());
  }

  clearFilters(): void {
    this.statusFilter.set('all');
    this.search.set('');
    this.setScenario('all');
  }

  scenarioLabel(type: string, apiLabel?: string | null): string {
    const fromData = apiLabel ?? this.scripts().find(s => s.scenarioType === type)?.scenarioLabel;
    return scenarioDisplayName(this.translate, type, fromData);
  }

  scenarioHintFor(type: string): string {
    return scenarioHint(this.translate, type);
  }

  scenarioIcon(type: string): string {
    return type === 'ExtensionOfferAvailable' ? 'gift' : type === 'ExtensionNotAvailable' ? 'calendar-x' : 'phone-call';
  }

  fileName(url: string): string {
    try { return decodeURIComponent(new URL(url).pathname.split('/').pop() || url); } catch { return url; }
  }

  relative(value: string): string {
    const t = new Date(value).getTime();
    if (isNaN(t)) return '';
    const days = Math.round((t - Date.now()) / 86_400_000);
    const rtf = new Intl.RelativeTimeFormat(appLocale(this.translate.currentLang), { numeric: 'auto' });
    if (Math.abs(days) < 30) return rtf.format(days, 'day');
    if (Math.abs(days) < 365) return rtf.format(Math.round(days / 30), 'month');
    return rtf.format(Math.round(days / 365), 'year');
  }

  openPanel(s: CallScript): void {
    this.selected.set(s);
  }

  closePanel(): void {
    if (this.playingKey() === 'panel' || this.playingKey()?.startsWith('opt')) this.stopAudio();
    this.selected.set(null);
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    if (this.selected() && !this.dialog.openDialogs.length) this.closePanel();
  }

  // ── Audio: one shared player; plays the real files from their URLs ──

  private readonly zone = inject(NgZone);
  private readonly audio = typeof Audio !== 'undefined' ? new Audio() : null;
  playingKey = signal<string | null>(null);
  progress = signal(0);
  currentTime = signal(0);
  audioError = signal<string | null>(null);
  private durations = signal(new Map<string, number>());
  /** Result of the in-browser check of each file URL (BUG-4147); a URL not in the map wasn't checked yet. */
  private fileStates = signal(new Map<string, CallScriptFileState>());
  /** URL last given to the shared player, as written in the data (a.src may be normalised). */
  private playerUrl = '';
  /** Keeps the metadata probes referenced until they answer. */
  private readonly probes = new Set<HTMLAudioElement>();

  private setFileState(url: string, state: CallScriptFileState): void {
    if (!url || this.fileStates().get(url) === state) return;
    this.fileStates.update(m => new Map(m).set(url, state));
  }

  /** 'loading' until the check answers — also for a URL past the probe cap, so activation still asks. */
  fileStateOf(url: string): CallScriptFileState {
    if (!url) return 'idle';
    if (typeof Audio === 'undefined') return 'idle';
    return this.fileStates().get(url) ?? 'loading';
  }

  fileFailed(url: string): boolean {
    return this.fileStates().get(url) === 'error';
  }

  private initAudio(): void {
    const a = this.audio;
    if (!a) return;
    a.preload = 'metadata';
    const run = (fn: () => void) => this.zone.run(fn);
    a.addEventListener('timeupdate', () => run(() => {
      this.currentTime.set(a.currentTime);
      this.progress.set(a.duration ? a.currentTime / a.duration : 0);
    }));
    a.addEventListener('loadedmetadata', () => run(() => {
      if (isFinite(a.duration)) this.durations.update(m => new Map(m).set(a.currentSrc || a.src, a.duration));
      // A retry that now loads clears the error shown in the drawer and the list.
      this.setFileState(this.playerUrl, 'ok');
    }));
    a.addEventListener('ended', () => run(() => this.stopAudio()));
    a.addEventListener('error', () => run(() => {
      if (!this.playingKey()) return;
      this.setFileState(this.playerUrl, 'error');
      this.audioError.set(this.playingKey());
      this.playingKey.set(null);
      this.toastr.error(this.translate.instant('d3.callScripts.layout.playError'));
    }));
    inject(DestroyRef).onDestroy(() => { a.pause(); a.removeAttribute('src'); a.load(); });
  }

  isPlaying(key: string): boolean {
    return this.playingKey() === key;
  }

  togglePlay(key: string, url: string): void {
    const a = this.audio;
    if (!a || !url) return;
    if (this.playingKey() === key) { a.pause(); this.playingKey.set(null); return; }
    this.audioError.set(null);
    if (a.src !== url || a.error) { a.src = url; this.progress.set(0); this.currentTime.set(0); }
    this.playerUrl = url;
    this.playingKey.set(key);
    a.play().catch(() => {
      // Autoplay refusal or a missing file: the 'error' handler covers the latter.
      if (this.playingKey() === key && a.error) this.audioError.set(key);
      if (this.playingKey() === key) this.playingKey.set(null);
    });
  }

  /** Moves playback to a point (0–1) of the file; starts it when it isn't playing yet. */
  seek(key: string, url: string, ratio: number): void {
    const a = this.audio;
    if (!a) return;
    if (this.playingKey() !== key) this.togglePlay(key, url);
    const go = () => { if (a.duration) a.currentTime = ratio * a.duration; };
    a.readyState >= 1 ? go() : a.addEventListener('loadedmetadata', go, { once: true });
  }

  private stopAudio(): void {
    this.audio?.pause();
    this.playingKey.set(null);
    this.progress.set(0);
    this.currentTime.set(0);
  }

  /**
   * Reads each file's length from its metadata only (no full download), for the list — and records
   * whether it loaded at all, so the drawer and activation can tell a broken file (BUG-4147).
   */
  private probeDurations(scripts: CallScript[]): void {
    if (typeof Audio === 'undefined') return;
    // Main files first: they are the ones activation checks, and the cap must not crowd them out.
    const urls = [...new Set([
      ...scripts.map(s => s.audioFileUrl),
      ...scripts.flatMap(s => s.options.map(o => o.responseMessageFileUrl ?? '')),
    ].filter(Boolean))]
      // A failed file is checked again on reload (it may have been uploaded since).
      .filter(u => !this.durations().has(u) && this.fileStates().get(u) !== 'ok' && this.fileStates().get(u) !== 'loading')
      .slice(0, 80);
    for (const url of urls) {
      const probe = new Audio();
      probe.preload = 'metadata';
      this.probes.add(probe);
      this.setFileState(url, 'loading');
      const done = () => { probe.removeAttribute('src'); this.probes.delete(probe); };
      probe.addEventListener('loadedmetadata', () => this.zone.run(() => {
        if (isFinite(probe.duration)) this.durations.update(m => new Map(m).set(url, probe.duration));
        this.setFileState(url, 'ok');
        done();
      }), { once: true });
      probe.addEventListener('error', () => this.zone.run(() => {
        // Only while still unanswered: removeAttribute('src') above can itself fire 'error'.
        if (!this.probes.has(probe)) return;
        this.setFileState(url, 'error');
        done();
      }), { once: true });
      probe.src = url;
    }
  }

  // ── Panel keypad ──

  readonly keypad = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];
  /** Digit hovered in the flow or on the keypad; both sides highlight it. */
  hlDigit = signal<string | null>(null);

  hasDigit(s: CallScript, key: string): boolean {
    return s.options.some(o => `${o.digit}`.trim() === key);
  }

  copyUrl(url: string): void {
    this.copier.copy(url, { successKey: 'd3.callScripts.layout.copied' });
  }

  durationOf(url: string): string {
    const d = this.durations().get(url);
    return d ? this.fmtTime(d) : '—';
  }

  fmtTime(sec: number): string {
    const s = Math.max(0, Math.floor(sec));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  private waveCache = new Map<number, number[]>();
  /** Decorative bars (stable per version); the played part is coloured from the real progress. */
  waveBars(id: number): number[] {
    let bars = this.waveCache.get(id);
    if (!bars) {
      bars = Array.from({ length: 48 }, (_, i) => Math.round((0.25 + Math.abs(Math.sin(id * 3.1 + i * 0.7) * Math.cos(i * 0.23)) * 0.75) * 100));
      this.waveCache.set(id, bars);
    }
    return bars;
  }

  // ── Sliding scenario thumb ──

  @ViewChildren('tabBtn') private tabBtns!: QueryList<ElementRef<HTMLButtonElement>>;
  thumb: { width: number; height: number; x: number; y: number } | null = null;
  /** False for the first placement, so the thumb appears in place instead of sliding in. */
  thumbReady = false;
  private tabsObserver?: ResizeObserver;

  constructor() {
    this.initAudio();
    afterNextRender(() => {
      this.tabBtns?.changes.subscribe(() => { this.observeTabs(); this.moveThumb(); });
      this.observeTabs();
      this.moveThumb();
    });
    inject(DestroyRef).onDestroy(() => this.tabsObserver?.disconnect());
  }

  private observeTabs(): void {
    this.tabsObserver?.disconnect();
    if (typeof ResizeObserver === 'undefined') return;
    this.tabsObserver = new ResizeObserver(() => this.zone.run(() => this.moveThumb()));
    this.tabBtns?.forEach(b => this.tabsObserver!.observe(b.nativeElement));
    // The bar too: a tab can move (another one grew) without its own size changing.
    const bar = this.tabBtns?.first?.nativeElement.parentElement;
    if (bar) this.tabsObserver.observe(bar);
  }

  @HostListener('window:resize')
  moveThumb(): void {
    const btn = this.tabBtns?.find(b => b.nativeElement.dataset['tab'] === this.scenarioFilter())?.nativeElement;
    if (!btn) return;
    this.thumb = { width: btn.offsetWidth, height: btn.offsetHeight, x: btn.offsetLeft, y: btn.offsetTop };
  }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loading.set(true);
    this.loadError.set(false);
    this.forbidden.set(false);

    // Cancelled on leave: a late failure must not toast on the next page (BUG-4036).
    this.service.list().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: scripts => {
        this.scripts.set(scripts);
        this.loading.set(false);
        const open = this.selected();
        if (open) this.selected.set(scripts.find(s => s.id === open.id) ?? null);
        this.probeDurations(scripts);
      },
      error: err => {
        this.scripts.set([]);
        this.loading.set(false);
        this.loadError.set(true);
        this.forbidden.set((err as { status?: number })?.status === 403);
        this.toastr.error(resolveCallScriptError(err, this.translate));
      },
    });
  }

  scenarioName(script: CallScript): string {
    return scenarioDisplayName(this.translate, script.scenarioType, script.scenarioLabel);
  }

  optionDigits(script: CallScript): string {
    return script.options.map(o => o.digit).join(' / ');
  }

  formatDate(value: string): string {
    const date = new Date(value);
    if (isNaN(date.getTime())) return '-';
    return date.toLocaleDateString(appLocale(this.translate.currentLang), {
      year: 'numeric', month: 'short', day: 'numeric',
    });
  }

  openCreateDialog(): void {
    if (!this.canManage()) return;

    const dialogRef = this.dialog.open(CallScriptDialogComponent, {
      width: '960px',
      maxWidth: '95vw',
      ariaLabelledBy: 'call-script-dialog-title',
      data: { scenarios: CALL_SCRIPT_SCENARIOS },
    });

    // The dialog saves itself and closes only on success; failures stay inside it with the form intact.
    dialogRef.afterClosed().subscribe((saved?: CallScriptDialogResult) => {
      if (!saved) return;
      this.toastr.success(this.translate.instant('d3.callScripts.toast.createSuccess'));
      this.load();
    });
  }

  openEditDialog(script: CallScript): void {
    if (!this.canManage()) return;

    const dialogRef = this.dialog.open(CallScriptDialogComponent, {
      width: '960px',
      maxWidth: '95vw',
      ariaLabelledBy: 'call-script-dialog-title',
      data: { scenarios: CALL_SCRIPT_SCENARIOS, script },
    });

    dialogRef.afterClosed().subscribe((saved?: CallScriptDialogResult) => {
      if (!saved) return;
      if (saved === 'notFound') { this.onScriptGone(); return; }
      // TAS-3308: refused as stale — the shared message was shown, just bring the list up to date.
      if (saved === 'stale') { this.load(); return; }
      this.toastr.success(this.translate.instant('d3.callScripts.toast.updateSuccess'));
      this.load();
    });
  }

  activateScript(script: CallScript): void {
    if (!this.canManage() || script.isActive) return;

    // BUG-4147: same file check as the form (BUG-4127), and the message only mentions stopping
    // an active version when the scenario has one. The request below is unchanged.
    const c = activateConfirmContent(this.fileStateOf(script.audioFileUrl), this.scenarioHasActive(script.scenarioType));
    const dialogRef = this.dialog.open(DeleteConfirmDialogComponent, {
      ...DELETE_CONFIRM_A11Y,
      width: c.tone === 'warning' ? '460px' : '440px',
      data: {
        title: c.title,
        message: this.translate.instant(c.messageKey, { scenario: this.scenarioName(script) }),
        tone: c.tone,
        ...(c.confirmLabel ? { confirmLabel: c.confirmLabel } : {}),
      },
      panelClass: c.tone === 'warning' ? ['custom-confirm-dialog', 'd3c-ink-btn'] : 'custom-confirm-dialog',
    });

    dialogRef.afterClosed().subscribe(confirmed => {
      if (!confirmed) return;

      this.service.update(script.id, {
        audioFileUrl: script.audioFileUrl,
        options: script.options,
        isActive: true,
        ...callScriptVersionField(script),
      }).subscribe({
        next: () => {
          this.toastr.success(this.translate.instant('d3.callScripts.toast.activateSuccess'));
          this.load();
        },
        error: err => this.onActionError(err),
      });
    });
  }

  // Only inactive versions can be deleted — the API refuses the active one, so the option isn't offered for it.
  deleteScript(script: CallScript): void {
    if (!this.canManage() || script.isActive) return;

    const dialogRef = this.dialog.open(DeleteConfirmDialogComponent, {
      ...DELETE_CONFIRM_A11Y,
      width: '440px',
      data: { title: 'd3.callScripts.deleteConfirm.title', message: 'd3.callScripts.deleteConfirm.message' },
      panelClass: 'custom-confirm-dialog',
    });

    dialogRef.afterClosed().subscribe(confirmed => {
      if (!confirmed) return;

      this.service.delete(script.id).subscribe({
        next: () => {
          this.toastr.success(this.translate.instant('d3.callScripts.toast.deleteSuccess'));
          this.load();
        },
        error: err => this.onActionError(err),
      });
    });
  }

  /** A version deleted elsewhere (BUG-4359) refreshes the list; any other failure keeps its message only. */
  private onActionError(err: unknown): void {
    if (isCallScriptNotFound(err)) { this.onScriptGone(); return; }
    // TAS-3308: changed elsewhere — the shared message was shown; reload instead of a second toast.
    if (isStaleError(err)) { this.load(); return; }
    this.toastr.error(resolveCallScriptError(err, this.translate));
  }

  /** The list drops the deleted version, and load() closes its side panel if it was open. */
  private onScriptGone(): void {
    this.toastr.error(this.translate.instant('d3.callScripts.toast.notFound'));
    this.load();
  }

  private hasPermission(permission: string): boolean {
    return this.login.permissions().some(p => p.toLowerCase() === permission);
  }
}

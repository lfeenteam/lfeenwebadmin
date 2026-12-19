import { Component, DestroyRef, OnInit, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subscription } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { formatLocalizedDateTime } from 'src/app/utils/date-format.util';
import { formatAppNumber } from 'src/app/utils/locale-format.util';
import { AppPluralPipe, translatePlural } from 'src/app/pipes/app-plural.pipe';
import { hasPermission } from 'src/app/guards/page-access';
import { FeatureSwitchesService } from '../../services/feature-switches.service';
import { LoginService } from '../../services/login/login.service';
import { transportErrorMessage } from '../../utils/transport-error.util';
import {
  FEATURE_SWITCH_ERRORS, FEATURE_SWITCH_PERMISSIONS, FEATURE_SWITCH_PROPAGATION_MS, FeatureGroup, FeatureSwitch,
  FeatureSwitchStatusKey, canUnlock, featureErrorCode, featureIcon, featureStatus, groupFeatures, latestChange, pickText,
} from './feature-switches.model';
import { featureErrorMessage } from './feature-switches-errors';
import { FeatureSwitchConfirmComponent } from './feature-switch-confirm/feature-switch-confirm.component';
import { FeatureSwitchDrawerComponent } from './feature-switch-drawer/feature-switch-drawer.component';

type LoadError = 'forbidden' | 'generic';
type StatusFilter = 'all' | FeatureSwitchStatusKey;

interface UndoToast {
  message: string;
  /** Re-applies the previous state; null when there is nothing to undo. */
  undo: (() => void) | null;
}

const UNDO_MS = 6000;
const TOAST_MS = 3500;

/**
 * Feature switches (TAS-2929): a health line of every feature, then a table grouped by
 * area with a switch per feature. Switching off asks for confirmation (what stops, what
 * carries on, what runs on it now); switching on is one click. After a change the row
 * shows "applying" for the ~30 s the servers take to pick it up, and the toast offers undo.
 */
@Component({
  selector: 'app-feature-switches',
  standalone: true,
  imports: [
    CommonModule, FormsModule, TablerIconsModule, TranslateModule, AppPluralPipe, MatTooltipModule,
    DashboardEmptyComponent, DashboardLoadingComponent,
    FeatureSwitchConfirmComponent, FeatureSwitchDrawerComponent,
  ],
  templateUrl: './feature-switches.component.html',
  styleUrls: ['./feature-switches.component.scss'],
})
export class FeatureSwitchesComponent implements OnInit {
  private destroyRef = inject(DestroyRef);
  private service = inject(FeatureSwitchesService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private login = inject(LoginService);

  readonly canManage = computed(() => hasPermission(this.login.permissions(), FEATURE_SWITCH_PERMISSIONS.manage));
  readonly filters: StatusFilter[] = ['all', 'Open', 'Closed', 'ServerNotReady'];
  readonly statuses: FeatureSwitchStatusKey[] = ['Open', 'Closed', 'ServerNotReady'];

  items: FeatureSwitch[] | null = null;
  loading = false;
  loadError: LoadError | null = null;
  errorDetail: string | null = null;
  loadedAt: number | null = null;

  filter: StatusFilter = 'all';
  query = '';

  /** Feature whose drawer is open. */
  openKey: string | null = null;
  /** Bumped after a change so the drawer reloads its impact and history. */
  drawerRefresh = 0;
  /** Feature whose switch-off confirmation is open. */
  lockTarget: FeatureSwitch | null = null;
  /** Keys with a request in flight. */
  busy = new Set<string>();
  /** Key → when its last change was saved, while servers are still picking it up. */
  private applyingSince = new Map<string, number>();

  toast: UndoToast | null = null;
  private toastTimer?: ReturnType<typeof setTimeout>;

  /** Ticks every second: drives "applying · 12 s left" and "updated 40 s ago". */
  now = Date.now();

  lang = this.translate.currentLang || 'ar';
  private loadSub?: Subscription;

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(e => (this.lang = e.lang));
    const tick = setInterval(() => this.onTick(), 1000);
    this.destroyRef.onDestroy(() => {
      clearInterval(tick);
      clearTimeout(this.toastTimer);
    });
  }

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.loadSub?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.errorDetail = null;
    this.loadSub = this.service.list()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: items => {
          this.items = items;
          this.loading = false;
          this.loadedAt = Date.now();
          if (this.openKey && !items.some(f => f.key === this.openKey)) this.openKey = null;
        },
        error: (err: HttpErrorResponse) => {
          this.loading = false;
          // Keep the last list on a failed refresh; only an empty screen shows the error.
          if (this.items) {
            this.toastr.error(featureErrorMessage(err, this.translate));
            return;
          }
          this.loadError = err?.status === 403 ? 'forbidden' : 'generic';
          if (this.loadError === 'generic') this.errorDetail = transportErrorMessage(err, this.translate);
        },
      });
  }

  private onTick(): void {
    this.now = Date.now();
    for (const [key, since] of this.applyingSince) {
      if (this.now - since >= FEATURE_SWITCH_PROPAGATION_MS) this.applyingSince.delete(key);
    }
  }

  // ── Summary ──

  status = featureStatus;
  icon = featureIcon;
  canUnlock = canUnlock;

  count(status: FeatureSwitchStatusKey): number {
    return (this.items ?? []).filter(f => featureStatus(f) === status).length;
  }

  get total(): number {
    return this.items?.length ?? 0;
  }

  get lastChanged(): FeatureSwitch | null {
    return latestChange(this.items ?? []);
  }

  get notReady(): FeatureSwitch[] {
    return (this.items ?? []).filter(f => featureStatus(f) === 'ServerNotReady');
  }

  /** "Updated 40 seconds ago" for the refresh button; plural forms, hours past the first hour (BUG-3972). */
  get updatedAgo(): string {
    if (!this.loadedAt) return '';
    const s = Math.max(0, Math.floor((this.now - this.loadedAt) / 1000));
    if (s < 10) return this.translate.instant('d3.featureSwitches.updated.now');
    if (s < 60) return translatePlural(this.translate, 'd3.featureSwitches.updated.seconds', s);
    if (s < 3600) return translatePlural(this.translate, 'd3.featureSwitches.updated.minutes', Math.floor(s / 60));
    return translatePlural(this.translate, 'd3.featureSwitches.updated.hours', Math.floor(s / 3600));
  }

  // ── Filtering ──

  setFilter(f: StatusFilter): void {
    this.filter = this.filter === f && f !== 'all' ? 'all' : f;
  }

  resetFilters(): void {
    this.filter = 'all';
    this.query = '';
  }

  private matches(f: FeatureSwitch): boolean {
    if (this.filter !== 'all' && featureStatus(f) !== this.filter) return false;
    const q = this.query.trim().toLowerCase();
    if (!q) return true;
    return [f.key, f.nameAr, f.nameEn, f.descriptionAr, f.descriptionEn]
      .some(t => (t ?? '').toLowerCase().includes(q));
  }

  get groups(): FeatureGroup<FeatureSwitch>[] {
    return groupFeatures((this.items ?? []).filter(f => this.matches(f)));
  }

  get shownCount(): number {
    return this.groups.reduce((n, g) => n + g.items.length, 0);
  }

  /** Segments of the health line, in table order. */
  get lineItems(): FeatureSwitch[] {
    return groupFeatures(this.items ?? []).flatMap(g => g.items);
  }

  isDimmed(f: FeatureSwitch): boolean {
    return this.filter !== 'all' && featureStatus(f) !== this.filter;
  }

  // ── Rows ──

  name(f: FeatureSwitch): string {
    return pickText(this.lang, f.nameAr, f.nameEn) || f.key;
  }

  description(f: FeatureSwitch): string {
    return pickText(this.lang, f.descriptionAr, f.descriptionEn);
  }

  changedDate(f: FeatureSwitch): string | null {
    return formatLocalizedDateTime(f.changedAtUtc, this.lang)?.date ?? null;
  }

  changedDateTime(f: FeatureSwitch): string | null {
    const dt = formatLocalizedDateTime(f.changedAtUtc, this.lang);
    return dt ? `${dt.date}${this.lang === 'en' ? ', ' : '، '}${dt.time}` : null;
  }

  /** Seconds left while servers pick up the last change, else null. */
  applyingLeft(f: FeatureSwitch): number | null {
    const since = this.applyingSince.get(f.key);
    if (since == null) return null;
    const left = Math.ceil((FEATURE_SWITCH_PROPAGATION_MS - (this.now - since)) / 1000);
    return left > 0 ? left : null;
  }

  applyingProgress(f: FeatureSwitch): number {
    const since = this.applyingSince.get(f.key);
    return since == null ? 1 : Math.min(1, (this.now - since) / FEATURE_SWITCH_PROPAGATION_MS);
  }

  /** The switch shows "on" while the admin's decision is on and no switch-off is pending. */
  isChecked(f: FeatureSwitch): boolean {
    return f.isEnabled && this.lockTarget?.key !== f.key;
  }

  get openFeature(): FeatureSwitch | null {
    return this.items?.find(f => f.key === this.openKey) ?? null;
  }

  openDrawer(f: FeatureSwitch): void {
    this.openKey = f.key;
  }

  onSwitch(f: FeatureSwitch, event?: Event): void {
    event?.stopPropagation();
    if (!this.canManage() || this.busy.has(f.key)) return;
    if (f.isEnabled) this.lockTarget = f;
    else this.unlock(f);
  }

  // ── Changes ──

  onLocked(): void {
    const f = this.lockTarget;
    this.lockTarget = null;
    if (!f) return;
    this.afterChange(f, false);
  }

  unlock(f: FeatureSwitch, opts: { undo?: boolean } = {}): void {
    if (!this.canManage() || !canUnlock(f) || this.busy.has(f.key)) return;
    this.busy.add(f.key);
    const note = opts.undo ? this.translate.instant('d3.featureSwitches.undoNote') : null;
    this.service.set(f.key, note ? { enabled: true, note } : { enabled: true })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.busy.delete(f.key);
          this.afterChange(f, true, opts.undo);
        },
        error: (err: HttpErrorResponse) => {
          this.busy.delete(f.key);
          this.toastr.error(featureErrorMessage(err, this.translate));
          // The server lost what the feature needs since the list loaded: show it as it is now.
          if (featureErrorCode(err) === FEATURE_SWITCH_ERRORS.serverNotReady) this.load();
        },
      });
  }

  /** Undoing a switch-on: the admin already confirmed by acting seconds ago, so no second dialog. */
  private relock(f: FeatureSwitch): void {
    if (!this.canManage() || this.busy.has(f.key)) return;
    this.busy.add(f.key);
    const note = this.translate.instant('d3.featureSwitches.undoNote');
    this.service.set(f.key, { enabled: false, confirm: true, note })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.busy.delete(f.key);
          this.afterChange(f, false, true);
        },
        error: (err: HttpErrorResponse) => {
          this.busy.delete(f.key);
          this.toastr.error(featureErrorMessage(err, this.translate));
        },
      });
  }

  private afterChange(f: FeatureSwitch, enabled: boolean, undone = false): void {
    // Show the new state at once; the reload below brings the server's own fields.
    if (this.items) {
      this.items = this.items.map(i => i.key !== f.key ? i : {
        ...i,
        isEnabled: enabled,
        isLive: enabled && i.serverReady,
        statusKey: null,
        changedAtUtc: new Date().toISOString(),
      });
    }
    this.applyingSince.set(f.key, Date.now());
    this.drawerRefresh++;

    const name = this.name(f);
    if (undone) {
      this.showToast(this.translate.instant('d3.featureSwitches.toast.undone', { name }), null);
    } else if (enabled) {
      this.showToast(this.translate.instant('d3.featureSwitches.toast.unlocked', { name }), () => this.relock(f));
    } else {
      // Undoing a switch-off is only possible while the server is ready for the feature.
      const undo = f.serverReady ? () => this.unlock({ ...f, isEnabled: false }, { undo: true }) : null;
      this.showToast(this.translate.instant('d3.featureSwitches.toast.locked', { name }), undo);
    }
    this.load();
  }

  private showToast(message: string, undo: (() => void) | null): void {
    clearTimeout(this.toastTimer);
    this.toast = { message, undo: this.canManage() ? undo : null };
    this.toastTimer = setTimeout(() => (this.toast = null), this.toast.undo ? UNDO_MS : TOAST_MS);
  }

  runUndo(): void {
    const undo = this.toast?.undo;
    clearTimeout(this.toastTimer);
    this.toast = null;
    undo?.();
  }

  dismissToast(): void {
    clearTimeout(this.toastTimer);
    this.toast = null;
  }

  // ── Formatting ──

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  fmt(n: number | null | undefined): string {
    return formatAppNumber(n ?? 0, this.lang);
  }

  trackKey = (_: number, f: FeatureSwitch) => f.key;
}

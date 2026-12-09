import {
  Component, DestroyRef, EventEmitter, HostListener, Input, OnChanges, Output, SimpleChanges, inject,
} from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { A11yModule } from '@angular/cdk/a11y';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { formatLocalizedDateTime } from 'src/app/utils/date-format.util';
import { formatAppNumber } from 'src/app/utils/locale-format.util';
import { FeatureSwitchesService } from '../../../services/feature-switches.service';
import {
  FEATURE_SWITCH_HISTORY_LIMIT, FeatureSwitch, FeatureSwitchHistoryEntry, FeatureSwitchImpact,
  featureIcon, featureStatus, pickText,
} from '../feature-switches.model';
import { featureErrorMessage } from '../feature-switches-errors';

type Tab = 'overview' | 'history';

/**
 * One feature's details (TAS-2929), sliding in from the inline-end edge: an overview
 * (what stops, what carries on, what runs on it now) and its change history. Switching
 * is left to the page, which owns the confirmation, the "applying" state and undo.
 */
@Component({
  selector: 'app-feature-switch-drawer',
  standalone: true,
  imports: [CommonModule, A11yModule, MatTooltipModule, TablerIconsModule, TranslateModule],
  templateUrl: './feature-switch-drawer.component.html',
  styleUrl: './feature-switch-drawer.component.scss',
})
export class FeatureSwitchDrawerComponent implements OnChanges {
  private destroyRef = inject(DestroyRef);
  private service = inject(FeatureSwitchesService);
  private translate = inject(TranslateService);

  @Input({ required: true }) feature!: FeatureSwitch;
  @Input() canManage = false;
  @Input() busy = false;
  /** Seconds until every server has the last change, or null. */
  @Input() applyingLeft: number | null = null;
  /** Bumped by the page after a change: reload impact and history. */
  @Input() refresh = 0;
  /** A dialog is open over the drawer: leave Esc to it. */
  @Input() suspended = false;
  @Output() closed = new EventEmitter<void>();
  @Output() lockRequested = new EventEmitter<FeatureSwitch>();
  @Output() unlockRequested = new EventEmitter<FeatureSwitch>();

  readonly historyLimit = FEATURE_SWITCH_HISTORY_LIMIT;
  tab: Tab = 'overview';

  impact: FeatureSwitchImpact[] | null = null;
  impactLoading = false;
  impactFailed = false;

  history: FeatureSwitchHistoryEntry[] | null = null;
  historyLoading = false;
  historyError: string | null = null;

  lang = this.translate.currentLang || 'ar';
  private impactSub?: Subscription;
  private historySub?: Subscription;

  ngOnChanges(changes: SimpleChanges): void {
    const keyChanged = changes['feature'] && changes['feature'].previousValue?.key !== this.feature?.key;
    if (keyChanged) this.tab = 'overview';
    if (keyChanged || (changes['refresh'] && !changes['refresh'].firstChange)) {
      this.loadImpact();
      this.loadHistory();
    }
  }

  loadImpact(): void {
    this.impactSub?.unsubscribe();
    this.impactLoading = true;
    this.impactFailed = false;
    this.impactSub = this.service.get(this.feature.key)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: d => {
          this.impact = d.impact ?? [];
          this.impactLoading = false;
        },
        error: () => {
          this.impact = null;
          this.impactLoading = false;
          this.impactFailed = true;
        },
      });
  }

  loadHistory(): void {
    this.historySub?.unsubscribe();
    this.historyLoading = true;
    this.historyError = null;
    this.historySub = this.service.history(this.feature.key)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: entries => {
          this.history = entries;
          this.historyLoading = false;
        },
        error: (err: HttpErrorResponse) => {
          this.history = null;
          this.historyLoading = false;
          this.historyError = featureErrorMessage(err, this.translate);
        },
      });
  }

  setTab(tab: Tab): void {
    this.tab = tab;
  }

  /** Left / right arrows move between the two tabs. */
  onTabKey(event: KeyboardEvent): void {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    this.tab = this.tab === 'overview' ? 'history' : 'overview';
    setTimeout(() => (document.getElementById(`fsd-tab-${this.tab}`) as HTMLElement | null)?.focus());
  }

  @HostListener('document:keydown.escape')
  close(): void {
    if (this.suspended) return;
    this.closed.emit();
  }

  // ── View helpers ──

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  get status() {
    return featureStatus(this.feature);
  }

  get icon(): string {
    return featureIcon(this.feature.key);
  }

  get name(): string {
    return pickText(this.lang, this.feature.nameAr, this.feature.nameEn) || this.feature.key;
  }

  get description(): string {
    return pickText(this.lang, this.feature.descriptionAr, this.feature.descriptionEn);
  }

  get offEffect(): string {
    return pickText(this.lang, this.feature.offEffectAr, this.feature.offEffectEn);
  }

  get blocked(): boolean {
    return !this.feature.isEnabled && !this.feature.serverReady;
  }

  label(i: FeatureSwitchImpact): string {
    return pickText(this.lang, i.labelAr, i.labelEn);
  }

  date(utc: string | null | undefined): string {
    return formatLocalizedDateTime(utc, this.lang)?.date ?? '—';
  }

  time(utc: string | null | undefined): string {
    return formatLocalizedDateTime(utc, this.lang)?.time ?? '';
  }

  fmt(n: number | null | undefined): string {
    return formatAppNumber(n ?? 0, this.lang);
  }

  toggle(): void {
    if (!this.canManage || this.busy) return;
    if (this.feature.isEnabled) this.lockRequested.emit(this.feature);
    else if (!this.blocked) this.unlockRequested.emit(this.feature);
  }
}

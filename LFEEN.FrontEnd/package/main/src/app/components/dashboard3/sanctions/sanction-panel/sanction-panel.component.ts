import { Component, DestroyRef, EventEmitter, Input, OnChanges, Output, SimpleChanges, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { Router } from '@angular/router';
import { MatTooltipModule } from '@angular/material/tooltip';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription } from 'rxjs';
import { LoginService } from 'src/app/pages/dashboards/dashboard3/services/login/login.service';
import { SanctionsService } from 'src/app/pages/dashboards/dashboard3/services/sanctions.service';
import {
  Sanction,
  SanctionState,
  SanctionTarget,
  activeSanctionOf,
  daysLeft,
  isLiftable,
  levelKey,
  levelTone,
  statusKey,
  statusTone,
} from 'src/app/pages/dashboards/dashboard3/interfaces/sanction.model';
import { isForbiddenError } from 'src/app/pages/dashboards/dashboard3/utils/transport-error.util';
import { SanctionDialogsService } from '../sanction-dialogs.service';
import { liftLine, plural, riyadhDate, sanctionAbilities } from '../sanction-ui.util';

let nextPanelId = 0;

/**
 * The "Actions" tab of a merchant or a client: the current state (with lift / release)
 * and the full history, newest first. Reloads itself after every action and every time
 * it's shown (guide §10.3); `changed` tells the page to refresh its header badges too.
 */
@Component({
  selector: 'app-sanction-panel',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, MatTooltipModule],
  templateUrl: './sanction-panel.component.html',
  styleUrl: './sanction-panel.component.scss',
})
export class SanctionPanelComponent implements OnChanges {
  private service = inject(SanctionsService);
  private dialogs = inject(SanctionDialogsService);
  private translate = inject(TranslateService);
  private login = inject(LoginService);
  private router = inject(Router);
  private destroyRef = inject(DestroyRef);

  @Input({ required: true }) target!: SanctionTarget;
  /** Already-loaded state (the client detail response carries it) — skips the first request. */
  @Input() initialState: SanctionState | null = null;
  /** Emits after a successful action, and the new state after every load. */
  @Output() changed = new EventEmitter<void>();
  @Output() stateLoaded = new EventEmitter<SanctionState>();
  /** The target no longer exists. */
  @Output() notFound = new EventEmitter<void>();

  state: SanctionState | null = null;
  loading = false;
  loadError: 'error' | 'forbidden' | null = null;
  /** Id of the visible "lift the suspension or ban first" line, read by screen readers on the locked button. */
  readonly releaseLockedId = `sp-release-locked-${++nextPanelId}`;
  private loadSub?: Subscription;

  ngOnChanges(changes: SimpleChanges): void {
    if (changes['target'] || changes['initialState']) {
      if (this.initialState && changes['initialState']) {
        this.state = this.initialState;
        this.loadError = null;
      } else if (changes['target']) {
        this.reload();
      }
    }
  }

  get abilities() {
    return sanctionAbilities(this.target.type, this.login.permissions());
  }

  get isMerchant(): boolean {
    return this.target.type === 'Merchant';
  }

  get lang(): string {
    return this.translate.currentLang || 'ar';
  }

  get active(): Sanction | null {
    return activeSanctionOf(this.state?.history);
  }

  reload(): void {
    this.loadSub?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.loadSub = this.service.state(this.target.type, this.target.id)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: s => {
          this.state = s;
          this.loading = false;
          this.stateLoaded.emit(s);
        },
        error: err => {
          this.loading = false;
          if (err?.error?.errorCode === 'SANCTION_TARGET_NOT_FOUND' || err?.status === 404) {
            this.notFound.emit();
          }
          this.loadError = isForbiddenError(err) ? 'forbidden' : 'error';
        },
      });
  }

  // ── Actions ─────────────────────────────────────────────────────────

  openAction(): void {
    this.dialogs.openAction(this.target).subscribe(result => {
      if (result === 'notFound') { this.notFound.emit(); return; }
      if (result) this.afterChange();
    });
  }

  lift(s: Sanction): void {
    this.dialogs.openLift(this.target, s).subscribe(result => {
      if (result) this.afterChange();
    });
  }

  release(): void {
    if (!this.state?.canReleasePayouts) return;
    this.dialogs.openRelease(this.target).subscribe(result => {
      if (result) this.afterChange();
    });
  }

  private afterChange(): void {
    this.reload();
    this.changed.emit();
  }

  openRefunds(s: Sanction): void {
    this.router.navigate([this.lang, 'd3', 'ban-refunds'], {
      queryParams: { sanctionId: s.id, source: this.isMerchant ? 'MerchantSanction' : 'ClientSanction' },
    });
  }

  // ── Display rules (guide §6.1 / §7.1) ───────────────────────────────

  showLift(s: Sanction): boolean {
    return this.abilities.act && isLiftable(s);
  }

  showRefunds(s: Sanction): boolean {
    if (!this.abilities.viewRefunds || s.level === 'Warning' || s.cancelledBookingsCount <= 0) return false;
    return this.isMerchant || s.bookingsAction === 'Cancel';
  }

  get showRelease(): boolean {
    return this.isMerchant && this.abilities.release && !!this.state?.payoutsOnHold;
  }

  levelKey = levelKey;
  statusKey = statusKey;
  levelTone = levelTone;
  statusTone = statusTone;

  date(v: string | null | undefined, withTime = true): string {
    return riyadhDate(v, this.lang, withTime);
  }

  liftText(s: Sanction): string | null {
    return liftLine(s, this.translate, this.lang);
  }

  bookingsText(s: Sanction): string | null {
    if (s.level === 'Warning') return null;
    if (!this.isMerchant && s.bookingsAction === 'Keep') return this.translate.instant('d3.sanctions.history.bookingsKept');
    return plural(this.translate, 'd3.sanctions.history.bookingsCancelled', s.cancelledBookingsCount);
  }

  get daysLeftText(): string | null {
    if (this.state?.sanctionKey !== 'Suspension') return null;
    const n = daysLeft(this.state.sanctionEndsAtUtc);
    return n > 0 ? plural(this.translate, 'd3.sanctions.panel.daysLeft', n) : this.translate.instant('d3.sanctions.badge.suspensionEnded');
  }

  trackId = (_: number, s: Sanction) => s.id;
}

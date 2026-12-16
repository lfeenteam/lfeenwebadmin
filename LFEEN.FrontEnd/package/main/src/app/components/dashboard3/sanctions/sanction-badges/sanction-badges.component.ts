import { ChangeDetectionStrategy, Component, Input, inject } from '@angular/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { SanctionKey, parseUtc } from 'src/app/pages/dashboards/dashboard3/interfaces/sanction.model';
import { riyadhDate } from '../sanction-ui.util';

/**
 * "Suspended until …" / "Banned" / "Payouts held" / "Also a host".
 * Reads the sanction fields only — never `isDisabled`, which is a different thing (deleted, rejected, demo).
 */
@Component({
  selector: 'app-sanction-badges',
  standalone: true,
  imports: [TablerIconsModule, TranslateModule],
  changeDetection: ChangeDetectionStrategy.Default,
  template: `
    @if (sanctionKey === 'Suspension') {
      <span class="sb is-orange" [attr.title]="suspensionText">
        <i-tabler name="player-pause" class="icon-12"></i-tabler>{{ suspensionText }}
      </span>
    } @else if (sanctionKey === 'Ban') {
      <span class="sb is-red"><i-tabler name="ban" class="icon-12"></i-tabler>{{ 'd3.sanctions.badge.banned' | translate }}</span>
    }
    @if (payoutsOnHold) {
      <span class="sb is-ink" [attr.title]="'d3.sanctions.badge.payoutsHeldHint' | translate">
        <i-tabler name="lock" class="icon-12"></i-tabler>{{ 'd3.sanctions.badge.payoutsHeld' | translate }}
      </span>
    }
    @if (hostMember) {
      <span class="sb is-blue" [attr.title]="'d3.clients.hostMemberHint' | translate">
        <i-tabler name="building-store" class="icon-12"></i-tabler>{{ 'd3.clients.hostMember' | translate }}
      </span>
    }
  `,
  styles: [`
    :host { display: inline-flex; flex-wrap: wrap; gap: 6px; align-items: center; }
    :host:empty { display: none; }
    .sb {
      display: inline-flex; align-items: center; gap: 4px;
      padding: 3px 9px; border-radius: 999px; border: 1px solid transparent;
      font-size: 11.5px; font-weight: 800; line-height: 1.4; white-space: nowrap;
      max-width: 100%; overflow: hidden; text-overflow: ellipsis;
      i-tabler { display: inline-flex; flex-shrink: 0; }
    }
    .is-orange { color: var(--d3-orange-700); background: var(--d3-orange-50); border-color: var(--d3-orange-200); }
    .is-red    { color: var(--d3-danger-text); background: var(--d3-red-50); border-color: var(--d3-red-200); }
    .is-ink    { color: var(--d3-slate-700); background: var(--d3-slate-100); border-color: var(--d3-slate-200); }
    .is-blue   { color: var(--d3-blue-700); background: var(--d3-blue-50); border-color: var(--d3-blue-200); }
  `],
})
export class SanctionBadgesComponent {
  private translate = inject(TranslateService);

  @Input() sanctionKey: SanctionKey | undefined = null;
  @Input() endsAtUtc: string | null | undefined = null;
  @Input() payoutsOnHold: boolean | null | undefined = false;
  @Input() hostMember: boolean | null | undefined = false;

  /** "Suspended until 6 December" — or "Suspension ended" once the end has passed on an open page (§10.4). */
  get suspensionText(): string {
    const end = parseUtc(this.endsAtUtc);
    if (end && end.getTime() <= Date.now()) return this.translate.instant('d3.sanctions.badge.suspensionEnded');
    if (!end) return this.translate.instant('d3.sanctions.badge.suspended');
    return this.translate.instant('d3.sanctions.badge.suspendedUntil', {
      date: riyadhDate(this.endsAtUtc, this.translate.currentLang, false),
    });
  }
}

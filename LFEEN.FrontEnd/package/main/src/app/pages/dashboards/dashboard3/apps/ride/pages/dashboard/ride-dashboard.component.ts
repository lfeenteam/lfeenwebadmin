import { Component, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { RIDE_DECISIONS, RIDE_KPIS, RIDE_TRIPS } from './ride-dashboard.sample';

type Period = 'today' | 'week' | 'month';

const TRIP_STATUS_TONE = { active: 'info', completed: 'success', searching: 'warning', sos: 'danger' } as const;

/** Lfeen Ride's dashboard: today's numbers, what needs a decision, and the latest trips. */
@Component({
  selector: 'app-ride-dashboard',
  standalone: true,
  imports: [RouterLink, TranslateModule, TablerIconsModule],
  templateUrl: './ride-dashboard.component.html',
  styleUrl: './ride-dashboard.component.scss',
})
export class RideDashboardComponent {
  readonly periods: Period[] = ['today', 'week', 'month'];
  /** Sample data only: the period changes the selection, not the numbers, until the API exists. */
  readonly period = signal<Period>('today');

  readonly kpis = RIDE_KPIS;
  readonly decisions = RIDE_DECISIONS;
  readonly trips = RIDE_TRIPS;

  readonly criticalCount = RIDE_DECISIONS.filter((d) => d.severity === 'critical').length;
  readonly warningCount = RIDE_DECISIONS.filter((d) => d.severity === 'warning').length;

  statusTone(status: keyof typeof TRIP_STATUS_TONE): string {
    return TRIP_STATUS_TONE[status];
  }
}

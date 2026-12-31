import { Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription } from 'rxjs';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { RIDE_PASSENGER_MESSAGE_STATUSES, RideTripPassenger } from '../interfaces/ride-trips.model';
import { RideTripsApi } from '../services/ride-trips.service';
import { parseRideTripsError } from '../utils/ride-trips-errors';

type PhoneState = 'idle' | 'loading' | 'shown' | 'notKept' | 'forbidden' | 'error';

/** How long the copy button says "Copied". */
const COPIED_MS = 2000;

/**
 * TAS-4127: the person in the car on a trip booked for someone else («رحلة لشخص آخر»), shown in
 * the trip page's people card and in the SOS report's trip card. The number is masked; admins with
 * RideTrips.Manage (canReveal) may press "Show number", which asks passenger-phone once (the admin
 * API writes the read to the audit log). The full number lives in this component only: it is never
 * stored, and it is dropped when the trip changes or the page closes. The trip message's status is
 * for information only (resending is the rider app's action, not the admin's).
 */
@Component({
  selector: 'app-ride-trip-passenger',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, AppPluralPipe],
  templateUrl: './ride-trip-passenger.component.html',
  styleUrl: './ride-trip-passenger.component.scss',
})
export class RideTripPassengerComponent {
  private api = inject(RideTripsApi);
  private destroyRef = inject(DestroyRef);

  readonly tripId = input.required<string>();
  readonly passenger = input.required<RideTripPassenger>();
  /** RideTrips.Manage: the "Show number" button. Without it only the masked number shows. */
  readonly canReveal = input(false);

  readonly state = signal<PhoneState>('idle');
  readonly phone = signal<string | null>(null);
  readonly copied = signal(false);

  readonly initial = computed(() => this.passenger().name.trim().charAt(0) || '؟');
  /** The message status key the page has words for; null hides the line's status chip. */
  readonly statusKey = computed(() => {
    const key = this.passenger().messageStatusKey;
    return key && RIDE_PASSENGER_MESSAGE_STATUSES.includes(key) ? key : null;
  });
  readonly statusTone = computed(() => {
    switch (this.statusKey()) {
      case 'sent': return 'is-ok';
      case 'failed': return 'is-danger';
      case 'limit_reached': return 'is-warn';
      default: return '';
    }
  });

  private sub: Subscription | null = null;
  private copiedTimer: ReturnType<typeof setTimeout> | undefined;

  constructor() {
    // Another trip in the same page: the number read for the last one never carries over.
    effect(() => {
      this.tripId();
      untracked(() => this.reset());
    });
    this.destroyRef.onDestroy(() => {
      this.sub?.unsubscribe();
      clearTimeout(this.copiedTimer);
    });
  }

  reveal(): void {
    if (!this.canReveal() || this.state() === 'loading' || this.phone()) return;
    this.state.set('loading');
    this.sub?.unsubscribe();
    this.sub = this.api.passengerPhone(this.tripId()).subscribe({
      next: (p) => {
        this.phone.set(p.phone);
        this.state.set('shown');
      },
      error: (err) => {
        const e = parseRideTripsError(err);
        this.state.set(
          e.status === 404 || e.errorCode === 'RIDE_PASSENGER_PHONE_NOT_KEPT' ? 'notKept'
          : e.target === 'forbidden' ? 'forbidden'
          : 'error'
        );
      },
    });
  }

  copy(): void {
    const phone = this.phone();
    if (!phone || !navigator.clipboard?.writeText) return;
    navigator.clipboard.writeText(phone).then(() => {
      clearTimeout(this.copiedTimer);
      this.copied.set(true);
      this.copiedTimer = setTimeout(() => this.copied.set(false), COPIED_MS);
    }, () => {});
  }

  private reset(): void {
    this.sub?.unsubscribe();
    this.sub = null;
    this.phone.set(null);
    this.state.set('idle');
    this.copied.set(false);
  }
}

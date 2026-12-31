import { Component, DestroyRef, HostListener, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { A11yModule } from '@angular/cdk/a11y';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription } from 'rxjs';
import { hasPermission } from 'src/app/guards/page-access';
import { LoginService } from '../../../services/login/login.service';
import { RideTripAccident } from '../interfaces/ride-safety.model';
import { RIDE_TRIP_ACCIDENTS_LOCAL_DATA, RideTripAccidentsApi } from '../services/ride-trip-accidents.service';
import { shortRef } from '../utils/ride-safety-normalize';
import { parseRideSafetyError } from '../utils/ride-safety-errors';
import { riyadhToday } from '../utils/ride-trips-normalize';
import { rideTripStatusLabel, rideTripTime } from '../pages/trips/ride-trips-format';

type LoadState = 'idle' | 'loading' | 'ready' | 'error';

/**
 * TAS-4113: «سجل الحادث» — what a captain recorded after an accident: whether the phone detected it
 * (and the captain answered "we are fine") or he opened the accident guide himself, when, where, his
 * note and his photos, and a link to his SOS report when there is one. Read only (RideSafety.View).
 *
 * Two ways to use it:
 * - [accidents]: the SOS report's page passes the records that came inside its details.
 * - [tripId]: the trip page lets it ask trip-accidents itself. It asks only when RideTripAccidentsApi
 *   is provided and the admin holds RideSafety.View; without them nothing shows and nothing is asked.
 *
 * Nothing shows when there are no records. Photos are read through the relay as blobs (they need the
 * admin's token); their object URLs are released when the records change or the page closes.
 */
@Component({
  selector: 'app-ride-trip-accidents',
  standalone: true,
  imports: [A11yModule, TranslateModule, TablerIconsModule],
  templateUrl: './ride-trip-accidents.component.html',
  styleUrl: './ride-trip-accidents.component.scss',
})
export class RideTripAccidentsComponent {
  private api = inject(RideTripAccidentsApi, { optional: true });
  private login = inject(LoginService);
  private router = inject(Router);
  private route = inject(ActivatedRoute, { optional: true });
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  /** The records already read (the SOS report's details). null = ask by [tripId]. */
  readonly accidents = input<RideTripAccident[] | null>(null);
  readonly tripId = input<string | null>(null);
  /** The SOS report this card sits in: its own link isn't repeated. */
  readonly currentIncidentId = input<string | null>(null);

  readonly canView = computed(() => RIDE_TRIP_ACCIDENTS_LOCAL_DATA || hasPermission(this.login.permissions(), 'RideSafety.View'));
  readonly state = signal<LoadState>('idle');
  private readonly loaded = signal<RideTripAccident[]>([]);
  readonly items = computed(() => this.accidents() ?? this.loaded());
  /** photoId → object URL ('' = could not be read). */
  readonly photos = signal<Record<string, string>>({});
  /** The photo open in the viewer. */
  readonly viewer = signal<{ accident: RideTripAccident; index: number } | null>(null);
  readonly today = signal(riyadhToday());

  private loadSub: Subscription | null = null;
  private photoSubs: Subscription[] = [];
  private asked = new Set<string>();
  private urls: string[] = [];
  private returnFocus: HTMLElement | null = null;
  private lastTrip: string | null | undefined = undefined;

  constructor() {
    // Ask by trip only when no records were given, the API is there and the admin may view.
    effect(() => {
      const given = this.accidents();
      const tripId = this.tripId();
      const allowed = this.canView();
      untracked(() => {
        this.loadSub?.unsubscribe();
        // Another trip in the same page: the last trip's photos never carry over.
        if (this.lastTrip !== undefined && tripId !== this.lastTrip) {
          this.releasePhotos();
          this.photos.set({});
          this.viewer.set(null);
        }
        this.lastTrip = tripId;
        if (given !== null || !tripId || !this.api || !allowed) {
          this.loaded.set([]);
          this.state.set(given !== null ? 'ready' : 'idle');
          return;
        }
        this.load();
      });
    });
    // Read each shown photo once; another trip's records drop the last ones' photos.
    effect(() => {
      const items = this.items();
      untracked(() => this.loadPhotos(items));
    });
    this.destroyRef.onDestroy(() => {
      this.loadSub?.unsubscribe();
      this.releasePhotos();
    });
  }

  load(): void {
    const tripId = this.tripId();
    if (!this.api || !tripId) return;
    this.state.set('loading');
    this.loadSub?.unsubscribe();
    this.loadSub = this.api.list(tripId).subscribe({
      next: (page) => {
        this.loaded.set(page.items);
        this.state.set('ready');
        this.today.set(riyadhToday());
      },
      error: (err) => {
        this.loaded.set([]);
        // No permission on the relay: the card stays hidden, like for an admin without RideSafety.View.
        this.state.set(parseRideSafetyError(err).target === 'forbidden' ? 'idle' : 'error');
      },
    });
  }

  // ── Viewer ──────────────────────────────────────────────────────────────────

  openPhoto(accident: RideTripAccident, index: number): void {
    this.returnFocus = document.activeElement as HTMLElement | null;
    this.viewer.set({ accident, index });
  }

  closePhoto(): void {
    if (!this.viewer()) return;
    this.viewer.set(null);
    const el = this.returnFocus;
    this.returnFocus = null;
    if (el?.isConnected) queueMicrotask(() => el.focus());
  }

  step(delta: number): void {
    const v = this.viewer();
    if (!v) return;
    const n = v.accident.photos.length;
    this.viewer.set({ accident: v.accident, index: (v.index + delta + n) % n });
  }

  @HostListener('document:keydown', ['$event'])
  onKey(event: KeyboardEvent): void {
    if (!this.viewer()) return;
    if (event.key === 'Escape') this.closePhoto();
    else if (event.key === 'ArrowLeft') this.step(this.translate.currentLang === 'ar' ? 1 : -1);
    else if (event.key === 'ArrowRight') this.step(this.translate.currentLang === 'ar' ? -1 : 1);
  }

  // ── Links ───────────────────────────────────────────────────────────────────

  /** The captain's SOS report (/d3/ride/sos/:id), from the trip page or another report. */
  openReport(id: string): void {
    if (this.route) this.router.navigate(['../../sos', id], { relativeTo: this.route });
  }

  mapLink(a: RideTripAccident): string | null {
    return a.latitude !== null && a.longitude !== null ? `https://www.google.com/maps?q=${a.latitude},${a.longitude}` : null;
  }

  showReportLink(a: RideTripAccident): boolean {
    return !!a.sosIncidentId && a.sosIncidentId !== this.currentIncidentId();
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  ref(id: string | null): string {
    return shortRef(id);
  }

  time(utc: string | null): { time: string; day: string; full: string } {
    return rideTripTime(this.translate, utc, this.today());
  }

  tripStatus(key: string | null): string {
    return key ? rideTripStatusLabel(this.translate, key) : '—';
  }

  private loadPhotos(items: RideTripAccident[]): void {
    if (!this.api) return;
    for (const a of items) {
      for (const p of a.photos) {
        const key = `${a.accidentId}/${p.photoId}`;
        if (this.asked.has(key)) continue;
        this.asked.add(key);
        this.photoSubs.push(
          this.api.photo(a.accidentId, p.photoId).subscribe({
            next: (blob) => {
              const url = URL.createObjectURL(blob);
              this.urls.push(url);
              this.photos.update((all) => ({ ...all, [key]: url }));
            },
            error: () => this.photos.update((all) => ({ ...all, [key]: '' })),
          }),
        );
      }
    }
  }

  photoUrl(a: RideTripAccident, photoId: string): string | undefined {
    return this.photos()[`${a.accidentId}/${photoId}`];
  }

  private releasePhotos(): void {
    this.photoSubs.forEach((s) => s.unsubscribe());
    this.photoSubs = [];
    this.urls.forEach((u) => URL.revokeObjectURL(u));
    this.urls = [];
    this.asked.clear();
  }
}

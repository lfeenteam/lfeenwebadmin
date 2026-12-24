import { Injectable, Injector, inject, signal } from '@angular/core';
import { Router } from '@angular/router';

/** The notification type the admin API sends for each new SOS report (TAS-3656). */
export const RIDE_SOS_NOTIFICATION_TYPE = 'RideSosReported';
/** Its referenceType; referenceId is the report's id. */
export const RIDE_SOS_REFERENCE_TYPE = 'RideSafetyIncident';

const SOUND_KEY = 'd3.ride.sosSound';

function readSound(): boolean {
  try {
    return localStorage.getItem(SOUND_KEY) !== 'off';
  } catch {
    return true;
  }
}

/**
 * TAS-3659: what happens on the admin side when a new SOS report arrives (the notifications hub's
 * RideSosReported): a short alarm sound (on by default; the admin can mute it on the SOS page, kept
 * in this browser), and a tick that the open SOS pages watch to reload at once.
 *
 * Browsers only let a page play sound after the admin has interacted with it, so the audio is
 * unlocked on the first click or key press. Before that a report still shows (pop-up + list); only
 * the sound can be missed.
 */
@Injectable({ providedIn: 'root' })
export class RideSosAlertService {
  private injector = inject(Injector);
  private ctx: AudioContext | null = null;

  /** Whether the alarm plays (this browser). */
  readonly soundOn = signal(readSound());
  /** Bumped on every new report, so open SOS pages reload. */
  readonly reports = signal(0);

  constructor() {
    if (typeof document === 'undefined') return;
    const unlock = () => {
      this.audio();
      document.removeEventListener('pointerdown', unlock, true);
      document.removeEventListener('keydown', unlock, true);
    };
    document.addEventListener('pointerdown', unlock, true);
    document.addEventListener('keydown', unlock, true);
  }

  /** A new report arrived: alarm + reload signal. */
  reported(): void {
    this.reports.update((n) => n + 1);
    if (this.soundOn()) this.beep();
  }

  setSound(on: boolean): void {
    this.soundOn.set(on);
    try {
      localStorage.setItem(SOUND_KEY, on ? 'on' : 'off');
    } catch {
      /* private mode: the choice lasts for this visit */
    }
    if (on) this.beep();
  }

  /** Opens the report's page (the pop-up's click). */
  open(incidentId: string | null, lang: string): void {
    const base = `/${lang === 'en' ? 'en' : 'ar'}/d3/ride/sos`;
    // Resolved here, not in the constructor, so the notifications store (created at login) stays free of the router.
    this.injector.get(Router).navigateByUrl(incidentId ? `${base}/${encodeURIComponent(incidentId)}` : base);
  }

  /** Three short high tones (about 0.8 s). Silent when the browser has no Web Audio. */
  private beep(): void {
    const ctx = this.audio();
    if (!ctx) return;
    const start = ctx.currentTime + 0.02;
    [0, 0.27, 0.54].forEach((offset) => {
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();
      osc.type = 'sine';
      osc.frequency.value = 880;
      osc.connect(gain);
      gain.connect(ctx.destination);
      const t = start + offset;
      gain.gain.setValueAtTime(0.0001, t);
      gain.gain.exponentialRampToValueAtTime(0.3, t + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.22);
      osc.start(t);
      osc.stop(t + 0.24);
    });
  }

  private audio(): AudioContext | null {
    try {
      if (!this.ctx) {
        const Ctor = (window as any).AudioContext || (window as any).webkitAudioContext;
        if (!Ctor) return null;
        this.ctx = new Ctor() as AudioContext;
      }
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
      return this.ctx;
    } catch {
      return null;
    }
  }
}

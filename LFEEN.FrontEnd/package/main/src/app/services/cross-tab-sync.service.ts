import { DestroyRef, Injectable, NgZone, inject } from '@angular/core';
import { Observable, Subject, debounceTime, filter, take } from 'rxjs';
import { ToastrService } from 'ngx-toastr';
import { TranslateService } from '@ngx-translate/core';

/** What changed: sent by the tab that made the change, read by the other tabs (TAS-3308). */
export interface CrossTabMessage {
  entity: string;
  id?: string | number | null;
  action: string;
}

interface Envelope extends CrossTabMessage {
  tabId: string;
  at: number;
}

export const CROSS_TAB_CHANNEL = 'lfeen-admin-sync';
/** Fallback when BroadcastChannel is missing: a storage write fires `storage` in the other tabs. */
export const CROSS_TAB_STORAGE_KEY = 'lfeen-admin-sync';
/** Several changes in a row (a bulk action) end in one reload. */
export const CROSS_TAB_DEBOUNCE_MS = 1500;

export const CROSS_TAB_KEYS = {
  changedElsewhere: 'common.crossTabSync.changedElsewhere',
  reloadAction: 'common.crossTabSync.reloadAction',
} as const;

export interface CrossTabWatch {
  /** Entities that, when changed in another tab, make this page reload. */
  entities: string[];
  /** Reloads the page's data, keeping its filters and page number. */
  reload: () => void;
  /** True while a reload would throw away the admin's work: ask instead of reloading. */
  hasUnsavedChanges?: () => boolean;
  /**
   * A details page showing one record: changes to another record of the same entity are
   * ignored. A message without an id still counts (it may be about this record).
   */
  id?: () => string | null | undefined;
  destroyRef: DestroyRef;
}

/** True when a message may be about the record `id` (no id on either side counts as a match). */
export function crossTabMatchesId(message: CrossTabMessage, id: string | null | undefined): boolean {
  if (!id || message.id === null || message.id === undefined || message.id === '') return true;
  return String(message.id).toLowerCase() === id.toLowerCase();
}

/**
 * TAS-3308 — keeps open tabs in step: after a change succeeds in one tab, the pages showing
 * that data in the other tabs reload by themselves.
 *
 * - A hidden tab reloads when it is shown again, not for every change made meanwhile.
 * - A page with unsaved edits, or with a dialog open, is never reloaded under the admin:
 *   a notice asks first, and reloads when tapped.
 * - Best effort: when neither BroadcastChannel nor storage works, pages simply don't sync.
 */
@Injectable({ providedIn: 'root' })
export class CrossTabSyncService {
  private readonly zone = inject(NgZone);
  private readonly toastr = inject(ToastrService);
  private readonly translate = inject(TranslateService);
  private readonly tabId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
  private readonly incoming = new Subject<CrossTabMessage>();
  private channel: BroadcastChannel | null = null;

  constructor() {
    if (typeof BroadcastChannel !== 'undefined') {
      try {
        this.channel = new BroadcastChannel(CROSS_TAB_CHANNEL);
        this.channel.onmessage = (event: MessageEvent) => this.receive(event.data);
      } catch {
        this.channel = null;
      }
    }
    if (!this.channel && typeof window !== 'undefined') {
      window.addEventListener('storage', (event: StorageEvent) => {
        if (event.key !== CROSS_TAB_STORAGE_KEY || !event.newValue) return;
        try {
          this.receive(JSON.parse(event.newValue));
        } catch {
          /* not ours */
        }
      });
    }
  }

  /** Tells the other tabs that something changed. */
  publish(message: CrossTabMessage): void {
    const envelope: Envelope = { ...message, tabId: this.tabId, at: Date.now() };
    try {
      if (this.channel) {
        this.channel.postMessage(envelope);
        return;
      }
      localStorage.setItem(CROSS_TAB_STORAGE_KEY, JSON.stringify(envelope));
      localStorage.removeItem(CROSS_TAB_STORAGE_KEY);
    } catch {
      /* best effort */
    }
  }

  /** Changes made in other tabs to any of `entities`. */
  messages(entities: string[]): Observable<CrossTabMessage> {
    return this.incoming.pipe(filter(m => entities.includes(m.entity)));
  }

  /** Reloads a page quietly when its data changes in another tab (see the class notes). */
  watch(options: CrossTabWatch): void {
    let pending = false;
    const run = () => {
      pending = false;
      if (options.hasUnsavedChanges?.() || hasOpenDialog()) {
        this.askToReload(options.reload);
        return;
      }
      options.reload();
    };
    const sub = this.messages(options.entities)
      .pipe(
        filter(m => crossTabMatchesId(m, options.id?.())),
        debounceTime(CROSS_TAB_DEBOUNCE_MS)
      )
      .subscribe(() => {
        if (isHidden()) {
          pending = true;
          return;
        }
        run();
      });
    const onVisible = () => {
      if (pending && !isHidden()) run();
    };
    document.addEventListener('visibilitychange', onVisible);
    options.destroyRef.onDestroy(() => {
      sub.unsubscribe();
      document.removeEventListener('visibilitychange', onVisible);
    });
  }

  private askToReload(reload: () => void): void {
    const toast = this.toastr.info(
      this.translate.instant(CROSS_TAB_KEYS.changedElsewhere),
      this.translate.instant(CROSS_TAB_KEYS.reloadAction),
      { disableTimeOut: true, tapToDismiss: true }
    );
    // null: the same notice is already on screen (preventDuplicates).
    toast?.onTap.pipe(take(1)).subscribe(() => reload());
  }

  private receive(data: unknown): void {
    const m = data as Partial<Envelope> | null;
    if (!m || typeof m !== 'object' || typeof m.entity !== 'string' || typeof m.action !== 'string') return;
    if (m.tabId === this.tabId) return;
    const message: CrossTabMessage = { entity: m.entity, action: m.action, id: m.id ?? null };
    this.zone.run(() => this.incoming.next(message));
  }
}

function isHidden(): boolean {
  return typeof document !== 'undefined' && document.visibilityState === 'hidden';
}

function hasOpenDialog(): boolean {
  return (
    typeof document !== 'undefined' &&
    !!document.querySelector('.cdk-overlay-container .mat-mdc-dialog-container, .cdk-overlay-container .mat-dialog-container')
  );
}

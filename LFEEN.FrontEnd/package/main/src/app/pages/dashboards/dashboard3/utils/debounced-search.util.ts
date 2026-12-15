import { signal } from '@angular/core';

/** Same pause as the other admin lists (clients / bookings / complaints). */
export const LIST_SEARCH_DEBOUNCE_MS = 400;

/**
 * A list search box for a service whose list is an `rxResource` (BUG-3950): binding the typed
 * text straight into the resource request sent one API call per keystroke.
 *
 * - `typed`   — what's in the box, updated at once (pages restore it on return — BUG-2655 —
 *               and read it for "has filters").
 * - `applied` — what the list request uses: trimmed, set once typing pauses for
 *               {@link LIST_SEARCH_DEBOUNCE_MS}. Clearing the box applies at once.
 *
 * `onApplied` runs whenever `applied` changes (and on every clear, as `setSearch('')` always
 * did) — services use it to go back to page 1.
 */
export class DebouncedSearch {
  readonly typed = signal('');
  readonly applied = signal('');
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly onApplied: () => void,
    private readonly delayMs = LIST_SEARCH_DEBOUNCE_MS,
  ) {}

  set(query: string): void {
    this.typed.set(query);
    this.cancelPending();
    const next = query.trim();
    if (!next) {
      // Clear (× button / "clear filters") — no wait, and a pending term can't land after it.
      this.applied.set('');
      this.onApplied();
      return;
    }
    this.timer = setTimeout(() => {
      this.timer = null;
      if (next === this.applied()) return;
      this.applied.set(next);
      this.onApplied();
    }, this.delayMs);
  }

  private cancelPending(): void {
    if (this.timer !== null) {
      clearTimeout(this.timer);
      this.timer = null;
    }
  }
}

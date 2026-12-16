import { AfterViewInit, DestroyRef, Directive, ElementRef, HostListener, Input, NgZone, inject } from '@angular/core';

type ItemRole = 'radio' | 'tab' | 'option';

/** The item role each composite group owns. */
const ITEM_ROLE: Record<string, ItemRole> = { radiogroup: 'radio', tablist: 'tab', listbox: 'option' };
const GROUP_SELECTOR = '[role="radiogroup"],[role="tablist"],[role="listbox"]';

/**
 * BUG-4213: keyboard for a custom ARIA group (WAI-ARIA radio group / tabs / listbox) —
 * one Tab stop for the whole group (roving tabindex) and the arrow keys / Home / End
 * move between its items.
 *
 * - Tab stop: the selected item (`aria-checked` / `aria-selected` = "true"); with none,
 *   the last one focused, else the first. Every other item gets tabindex -1.
 * - radiogroup: ↑↓←→ · tablist: ←→ · listbox: ↑↓. ←→ follow the reading direction
 *   (taken from the group's computed `direction`, so it works in ar and en with no input).
 *   Disabled items are skipped; the move wraps around.
 * - Selection: a radio follows focus by default (the WAI-ARIA radio pattern), by clicking
 *   the item, so the template's own (click) handler runs unchanged. Tabs and options only
 *   move focus; Enter / Space (native on a button) still activates them.
 *   `appRovingFocus="focus"` keeps a radio group on focus only — for a choice whose
 *   change reloads or refills a form, so an arrow press can't throw away edits.
 *   `appRovingFocus="select"` makes tabs / options follow focus too.
 *
 * Only tabindex is written; classes, layout and click handlers are left as they were.
 *
 * Usage — on the element that carries the group role:
 *   <div role="radiogroup" appRovingFocus aria-labelledby="level-label">
 *     <button type="button" role="radio" [attr.aria-checked]="…" (click)="…">…</button>
 */
@Directive({
  selector: '[appRovingFocus]',
  standalone: true,
})
export class RovingFocusDirective implements AfterViewInit {
  /** '' = by role (radio: select on focus; tab / option: focus only), 'select' or 'focus'. */
  @Input() appRovingFocus: '' | 'select' | 'focus' = '';

  private readonly host: HTMLElement = inject(ElementRef<HTMLElement>).nativeElement;
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private lastFocused: HTMLElement | null = null;

  ngAfterViewInit(): void {
    this.zone.runOutsideAngular(() => {
      this.sync();
      // Items come and go (@for / @if) and the selection changes from bindings: keep the Tab stop on it.
      const observer = new MutationObserver(() => this.sync());
      observer.observe(this.host, {
        subtree: true,
        childList: true,
        attributes: true,
        attributeFilter: ['role', 'aria-checked', 'aria-selected', 'disabled', 'aria-disabled'],
      });
      const onFocusIn = (e: FocusEvent) => {
        const item = this.itemOf(e.target);
        if (!item) return;
        this.lastFocused = item;
        this.sync();
      };
      this.host.addEventListener('focusin', onFocusIn);
      this.destroyRef.onDestroy(() => {
        observer.disconnect();
        this.host.removeEventListener('focusin', onFocusIn);
      });
    });
  }

  @HostListener('keydown', ['$event'])
  onKeydown(e: KeyboardEvent): void {
    if (e.defaultPrevented || e.altKey || e.ctrlKey || e.metaKey) return;
    const role = this.itemRole();
    const current = this.itemOf(e.target);
    if (!role || !current) return;

    const horizontal = role !== 'option';
    const vertical = role !== 'tab';
    const rtl = getComputedStyle(this.host).direction === 'rtl';
    let move: number | 'first' | 'last' | null = null;
    switch (e.key) {
      case 'ArrowRight': if (horizontal) move = rtl ? -1 : 1; break;
      case 'ArrowLeft': if (horizontal) move = rtl ? 1 : -1; break;
      case 'ArrowDown': if (vertical) move = 1; break;
      case 'ArrowUp': if (vertical) move = -1; break;
      case 'Home': move = 'first'; break;
      case 'End': move = 'last'; break;
    }
    if (move === null) return;

    const enabled = this.items().filter(el => this.isEnabled(el));
    if (!enabled.length) return;
    e.preventDefault();

    let next: HTMLElement;
    if (move === 'first') next = enabled[0];
    else if (move === 'last') next = enabled[enabled.length - 1];
    else {
      const index = enabled.indexOf(current);
      next = index < 0 ? enabled[0] : enabled[(index + move + enabled.length) % enabled.length];
    }

    this.lastFocused = next;
    next.focus();
    if (this.selectsOnFocus(role) && !this.isSelected(next)) next.click();
    this.sync();
  }

  /** Puts the single Tab stop on the right item. */
  private sync(): void {
    const items = this.items();
    if (!items.length) return;
    const enabled = items.filter(el => this.isEnabled(el));
    // All disabled (e.g. a disabled fieldset): still keep one stop, ready for when it's enabled again.
    const pool = enabled.length ? enabled : items;
    const stop = pool.find(el => this.isSelected(el))
      ?? (this.lastFocused && pool.includes(this.lastFocused) ? this.lastFocused : pool[0]);
    for (const el of items) {
      const value = el === stop ? '0' : '-1';
      if (el.getAttribute('tabindex') !== value) el.setAttribute('tabindex', value);
    }
  }

  private itemRole(): ItemRole | null {
    return ITEM_ROLE[this.host.getAttribute('role') ?? ''] ?? null;
  }

  /** This group's own items (not those of a group nested inside it). */
  private items(): HTMLElement[] {
    const role = this.itemRole();
    if (!role) return [];
    return Array.from(this.host.querySelectorAll<HTMLElement>(`[role="${role}"]`))
      .filter(el => el.parentElement?.closest(GROUP_SELECTOR) === this.host);
  }

  private itemOf(target: EventTarget | null): HTMLElement | null {
    return target instanceof HTMLElement && this.items().includes(target) ? target : null;
  }

  private isEnabled(el: HTMLElement): boolean {
    return !el.matches(':disabled') && el.getAttribute('aria-disabled') !== 'true';
  }

  private isSelected(el: HTMLElement): boolean {
    return el.getAttribute('aria-checked') === 'true' || el.getAttribute('aria-selected') === 'true';
  }

  private selectsOnFocus(role: ItemRole): boolean {
    if (this.appRovingFocus === 'select') return true;
    if (this.appRovingFocus === 'focus') return false;
    return role === 'radio';
  }
}

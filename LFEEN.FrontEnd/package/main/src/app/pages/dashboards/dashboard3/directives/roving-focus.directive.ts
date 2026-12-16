import { AfterViewInit, DestroyRef, Directive, ElementRef, HostListener, Input, NgZone, inject } from '@angular/core';

type GroupKind = 'radio' | 'tab' | 'option' | 'menu' | 'grid';

/** The item selector each composite group owns. */
const ITEM_SELECTOR: Record<Exclude<GroupKind, 'grid'>, string> = {
  radio: '[role="radio"]',
  tab: '[role="tab"]',
  option: '[role="option"]',
  menu: '[role="menuitem"],[role="menuitemradio"],[role="menuitemcheckbox"]',
};
const ROLE_KIND: Record<string, Exclude<GroupKind, 'grid'>> = {
  radiogroup: 'radio', tablist: 'tab', listbox: 'option', menu: 'menu',
};
const GROUP_SELECTOR = '[role="radiogroup"],[role="tablist"],[role="listbox"],[role="menu"],[appRovingFocus],[approvingfocus]';
/** A calendar cell; `data-roving-cell="empty"` keeps a blank slot in the column count. */
const CELL_SELECTOR = '[data-roving-cell]';

/**
 * BUG-4213: keyboard for a custom ARIA group — one Tab stop for the whole group (roving
 * tabindex) and the arrow keys / Home / End move between its items.
 *
 * Groups (from the host's role):
 * - radiogroup: ↑↓←→ · tablist: ←→ · listbox / menu: ↑↓.
 * - A calendar (`[rovingColumns]="7"`, any role): its cells are the `[data-roving-cell]`
 *   elements in reading order, blanks marked `data-roving-cell="empty"`. ←→ move a day,
 *   ↑↓ a week (column kept), Home / End the start / end of the week; no wrap-around.
 * ←→ follow the reading direction (the group's computed `direction`, so ar / en need no input).
 * Disabled and hidden items are skipped; lists wrap around.
 *
 * Tab stop: the selected item (`aria-checked` / `aria-selected` / `aria-pressed` = "true");
 * with none, the last one focused, else the first. Every other item gets tabindex -1.
 *
 * Selection: radios and calendar days follow focus by default (WAI-ARIA radio / date grid),
 * by clicking the item, so the template's own (click) handler runs unchanged. Tabs, options
 * and menu items only move focus; Enter / Space (native on a button) still activates them.
 * `appRovingFocus="focus"` keeps a group on focus only — for a choice whose change reloads
 * or refills a form, so an arrow press can't throw away edits; `"select"` the other way round.
 *
 * Only tabindex is written; classes, layout and click handlers are left as they were.
 *
 * Usage — on the element that carries the group role:
 *   <div role="radiogroup" appRovingFocus aria-labelledby="level-label">
 *     <button type="button" role="radio" [attr.aria-checked]="…" (click)="…">…</button>
 *   <div role="group" appRovingFocus [rovingColumns]="7" [attr.aria-label]="…">
 *     <span data-roving-cell="empty"></span><button data-roving-cell [attr.aria-pressed]="…">…</button>
 */
@Directive({
  selector: '[appRovingFocus]',
  standalone: true,
})
export class RovingFocusDirective implements AfterViewInit {
  /** '' = by kind (radio / calendar: select on focus; tab / option / menu: focus only), 'select' or 'focus'. */
  @Input() appRovingFocus: '' | 'select' | 'focus' = '';
  /** > 0 turns the group into a calendar of that many columns (see above). */
  @Input() rovingColumns = 0;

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
        attributeFilter: ['role', 'aria-checked', 'aria-selected', 'aria-pressed', 'disabled', 'aria-disabled', 'data-roving-cell'],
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
    const kind = this.kind();
    const current = this.itemOf(e.target);
    if (!kind || !current) return;

    const next = kind === 'grid' ? this.gridTarget(current, e.key) : this.listTarget(kind, current, e.key);
    if (next === undefined) return; // not a key of this group: leave it to the page
    e.preventDefault();
    if (!next || next === current) return;

    this.lastFocused = next;
    next.focus();
    if (this.selectsOnFocus(kind) && !this.isSelected(next)) next.click();
    this.sync();
  }

  /** undefined = key not handled; null = handled but nowhere to go. */
  private listTarget(kind: Exclude<GroupKind, 'grid'>, current: HTMLElement, key: string): HTMLElement | null | undefined {
    const horizontal = kind === 'radio' || kind === 'tab';
    const vertical = kind !== 'tab';
    const rtl = this.isRtl();
    let move: number | 'first' | 'last' | null = null;
    switch (key) {
      case 'ArrowRight': if (horizontal) move = rtl ? -1 : 1; break;
      case 'ArrowLeft': if (horizontal) move = rtl ? 1 : -1; break;
      case 'ArrowDown': if (vertical) move = 1; break;
      case 'ArrowUp': if (vertical) move = -1; break;
      case 'Home': move = 'first'; break;
      case 'End': move = 'last'; break;
    }
    if (move === null) return undefined;

    const enabled = this.items().filter(el => this.isEnabled(el));
    if (!enabled.length) return undefined; // e.g. a disabled fieldset: leave the key to the page
    if (move === 'first') return enabled[0];
    if (move === 'last') return enabled[enabled.length - 1];
    const index = enabled.indexOf(current);
    return index < 0 ? enabled[0] : enabled[(index + move + enabled.length) % enabled.length];
  }

  /** Calendar: steps over blank / disabled cells in the same direction; stops at the edges. */
  private gridTarget(current: HTMLElement, key: string): HTMLElement | null | undefined {
    const cols = this.rovingColumns;
    const cells = this.cells();
    const at = cells.indexOf(current);
    if (at < 0) return undefined;
    const rtl = this.isRtl();
    const rowStart = at - (at % cols);
    const rowEnd = Math.min(rowStart + cols, cells.length) - 1;
    const usable = (i: number) => i >= 0 && i < cells.length && this.isEnabled(cells[i]) ? cells[i] : null;

    const walk = (step: number, from = at, min = 0, max = cells.length - 1) => {
      for (let i = from + step; i >= min && i <= max; i += step) {
        const cell = usable(i);
        if (cell) return cell;
      }
      return null;
    };
    switch (key) {
      case 'ArrowRight': return walk(rtl ? -1 : 1);
      case 'ArrowLeft': return walk(rtl ? 1 : -1);
      case 'ArrowDown': return walk(cols);
      case 'ArrowUp': return walk(-cols);
      case 'Home': return walk(1, rowStart - 1, rowStart, rowEnd);
      case 'End': return walk(-1, rowEnd + 1, rowStart, rowEnd);
      default: return undefined;
    }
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

  private kind(): GroupKind | null {
    if (this.rovingColumns > 0) return 'grid';
    return ROLE_KIND[this.host.getAttribute('role') ?? ''] ?? null;
  }

  /** Calendar slots in reading order, blanks included (they keep the column count). */
  private cells(): HTMLElement[] {
    return Array.from(this.host.querySelectorAll<HTMLElement>(CELL_SELECTOR)).filter(el => this.owns(el));
  }

  /** This group's own items (not those of a group nested inside it). */
  private items(): HTMLElement[] {
    const kind = this.kind();
    if (!kind) return [];
    if (kind === 'grid') return this.cells().filter(el => el.getAttribute('data-roving-cell') !== 'empty');
    return Array.from(this.host.querySelectorAll<HTMLElement>(ITEM_SELECTOR[kind])).filter(el => this.owns(el));
  }

  private owns(el: HTMLElement): boolean {
    return el.parentElement?.closest(GROUP_SELECTOR) === this.host;
  }

  private itemOf(target: EventTarget | null): HTMLElement | null {
    return target instanceof HTMLElement && this.items().includes(target) ? target : null;
  }

  private isEnabled(el: HTMLElement): boolean {
    return el.getAttribute('data-roving-cell') !== 'empty'
      && !el.matches(':disabled')
      && el.getAttribute('aria-disabled') !== 'true'
      && el.getClientRects().length > 0; // not display:none (e.g. a tab hidden on phones)
  }

  private isSelected(el: HTMLElement): boolean {
    return ['aria-checked', 'aria-selected', 'aria-pressed'].some(a => el.getAttribute(a) === 'true');
  }

  private isRtl(): boolean {
    return getComputedStyle(this.host).direction === 'rtl';
  }

  private selectsOnFocus(kind: GroupKind): boolean {
    if (this.appRovingFocus === 'select') return true;
    if (this.appRovingFocus === 'focus') return false;
    return kind === 'radio' || kind === 'grid';
  }
}

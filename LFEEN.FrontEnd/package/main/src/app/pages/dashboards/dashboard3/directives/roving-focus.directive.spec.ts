import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { RovingFocusDirective } from './roving-focus.directive';

@Component({
  standalone: true,
  imports: [RovingFocusDirective],
  template: `
    <fieldset [disabled]="locked">
      <span id="lvl-label">Level</span>
      <div id="radios" role="radiogroup" appRovingFocus aria-labelledby="lvl-label" [attr.dir]="dir">
        @for (o of options; track o) {
          <button type="button" role="radio" [attr.aria-checked]="level === o"
            [disabled]="o === disabledOption" (click)="level = o">{{ o }}</button>
        }
      </div>
    </fieldset>

    <div id="manual" role="radiogroup" appRovingFocus="focus">
      @for (o of options; track o) {
        <button type="button" role="radio" [attr.aria-checked]="app === o" (click)="app = o">{{ o }}</button>
      }
    </div>

    <div id="tabs" role="tablist" appRovingFocus>
      @for (o of options; track o) {
        <button type="button" role="tab" [attr.aria-selected]="tab === o" (click)="tab = o">{{ o }}</button>
      }
    </div>

    <div id="list" role="listbox" appRovingFocus>
      @for (o of options; track o) {
        <button type="button" role="option" [attr.aria-selected]="picked === o" (click)="picked = o">{{ o }}</button>
      }
    </div>

    <div id="menu" role="menu" appRovingFocus>
      @for (o of options; track o) {
        <button type="button" role="menuitemradio" [attr.aria-checked]="state === o" (click)="state = o">{{ o }}</button>
      }
    </div>

    <div id="hidden-tabs" role="tablist" appRovingFocus>
      <button type="button" role="tab" aria-selected="true">1</button>
      <button type="button" role="tab" aria-selected="false" style="display: none">2</button>
      <button type="button" role="tab" aria-selected="false">3</button>
    </div>

    <!-- A month: 2 blanks, then days 1–10 (day 4 disabled) in rows of 7 -->
    <div id="cal" role="group" appRovingFocus [rovingColumns]="7" [attr.dir]="dir">
      @for (c of cells; track $index) {
        @if (c) {
          <button type="button" data-roving-cell [attr.aria-pressed]="day === c" [disabled]="c === 4" (click)="day = c">{{ c }}</button>
        } @else {
          <span data-roving-cell="empty"></span>
        }
      }
    </div>
  `,
})
class HostComponent {
  options = ['A', 'B', 'C'];
  level: string | null = null;
  app = 'A';
  tab = 'A';
  picked: string | null = null;
  disabledOption: string | null = null;
  locked = false;
  dir: 'ltr' | 'rtl' = 'ltr';
  state = 'B';
  cells: (number | null)[] = [null, null, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10];
  day = 1;
}

describe('RovingFocusDirective (BUG-4213)', () => {
  let fixture: ComponentFixture<HostComponent>;
  let host: HostComponent;

  const items = (group: string) =>
    Array.from(fixture.nativeElement.querySelectorAll(`#${group} button`)) as HTMLButtonElement[];
  const tabindexes = (group: string) => items(group).map(b => b.getAttribute('tabindex'));
  /**
   * Change detection, then a macrotask: zone.js drains its own promise queue first, so the
   * MutationObserver's (native) callback only runs once the turn ends.
   */
  const settle = async () => {
    fixture.detectChanges();
    await new Promise(resolve => setTimeout(resolve));
    fixture.detectChanges();
  };
  const press = async (el: HTMLElement, key: string) => {
    el.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    await settle();
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({ imports: [HostComponent] });
    fixture = TestBed.createComponent(HostComponent);
    host = fixture.componentInstance;
    await settle();
  });

  it('keeps one Tab stop: the first item when nothing is chosen, else the chosen one', async () => {
    expect(tabindexes('radios')).toEqual(['0', '-1', '-1']);
    expect(tabindexes('manual')).toEqual(['0', '-1', '-1']);

    host.level = 'C';
    await settle();
    expect(tabindexes('radios')).toEqual(['-1', '-1', '0']);
  });

  it('moves the Tab stop with a mouse pick', async () => {
    items('radios')[1].click();
    await settle();
    expect(host.level).toBe('B');
    expect(tabindexes('radios')).toEqual(['-1', '0', '-1']);
  });

  it('radio (LTR): → / ↓ move to the next item and choose it, wrapping around', async () => {
    const [a, b, c] = items('radios');
    a.focus();
    await press(a, 'ArrowRight');
    expect(document.activeElement).toBe(b);
    expect(host.level).toBe('B');
    expect(b.getAttribute('aria-checked')).toBe('true');

    await press(b, 'ArrowDown');
    expect(document.activeElement).toBe(c);
    expect(host.level).toBe('C');

    await press(c, 'ArrowDown');
    expect(document.activeElement).toBe(a);
    expect(host.level).toBe('A');
    expect(tabindexes('radios')).toEqual(['0', '-1', '-1']);
  });

  it('radio (LTR): ← / ↑ go back', async () => {
    const [a, , c] = items('radios');
    a.focus();
    await press(a, 'ArrowLeft');
    expect(document.activeElement).toBe(c);
    expect(host.level).toBe('C');
    await press(c, 'ArrowUp');
    expect(host.level).toBe('B');
  });

  it('radio (RTL): ← goes to the next item and → to the previous one', async () => {
    host.dir = 'rtl';
    await settle();
    const [a, b] = items('radios');
    a.focus();
    await press(a, 'ArrowLeft');
    expect(document.activeElement).toBe(b);
    expect(host.level).toBe('B');
    await press(b, 'ArrowRight');
    expect(host.level).toBe('A');
  });

  it('Home / End jump to the first / last item', async () => {
    const [a, , c] = items('radios');
    a.focus();
    await press(a, 'End');
    expect(document.activeElement).toBe(c);
    expect(host.level).toBe('C');
    await press(c, 'Home');
    expect(document.activeElement).toBe(a);
    expect(host.level).toBe('A');
  });

  it('skips a disabled item', async () => {
    host.disabledOption = 'B';
    await settle();
    const [a, , c] = items('radios');
    a.focus();
    await press(a, 'ArrowRight');
    expect(document.activeElement).toBe(c);
    expect(host.level).toBe('C');
  });

  it('does nothing in a disabled fieldset, and keeps a Tab stop ready for when it is enabled', async () => {
    host.locked = true;
    await settle();
    const [a] = items('radios');
    await press(a, 'ArrowRight');
    expect(host.level).toBeNull();
    expect(tabindexes('radios').filter(t => t === '0').length).toBe(1);
  });

  it('ignores modified arrows (Alt / Ctrl / Meta) and other keys', async () => {
    const [a] = items('radios');
    a.focus();
    a.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight', altKey: true, bubbles: true, cancelable: true }));
    await press(a, 'x');
    expect(document.activeElement).toBe(a);
    expect(host.level).toBeNull();
  });

  it('appRovingFocus="focus": arrows move focus only; the choice stays until Space / Enter (click)', async () => {
    const [a, b] = items('manual');
    a.focus();
    await press(a, 'ArrowRight');
    expect(document.activeElement).toBe(b);
    expect(host.app).toBe('A');
    expect(tabindexes('manual')).toEqual(['0', '-1', '-1']);

    b.click();
    await settle();
    expect(host.app).toBe('B');
    expect(tabindexes('manual')).toEqual(['-1', '0', '-1']);
  });

  it('tabs: ←→ move focus without opening the tab; ↑↓ are left to the page', async () => {
    const [a, b] = items('tabs');
    a.focus();
    await press(a, 'ArrowRight');
    expect(document.activeElement).toBe(b);
    expect(host.tab).toBe('A');

    const down = new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true });
    b.dispatchEvent(down);
    expect(down.defaultPrevented).toBeFalse();
    expect(document.activeElement).toBe(b);
  });

  it('listbox: ↑↓ move focus without picking; ←→ are left alone', async () => {
    const [a, b] = items('list');
    a.focus();
    await press(a, 'ArrowDown');
    expect(document.activeElement).toBe(b);
    expect(host.picked).toBeNull();

    const right = new KeyboardEvent('keydown', { key: 'ArrowRight', bubbles: true, cancelable: true });
    b.dispatchEvent(right);
    expect(right.defaultPrevented).toBeFalse();
    // Nothing picked yet: the Tab stop follows the last focused option.
    expect(tabindexes('list')).toEqual(['-1', '0', '-1']);
  });

  it('menu: ↑↓ move between menu items without choosing; the Tab stop is the checked one', async () => {
    expect(tabindexes('menu')).toEqual(['-1', '0', '-1']);
    const [, b, c] = items('menu');
    b.focus();
    await press(b, 'ArrowDown');
    expect(document.activeElement).toBe(c);
    expect(host.state).toBe('B');
  });

  it('skips an item hidden with display:none', async () => {
    const [one, , three] = items('hidden-tabs');
    one.focus();
    await press(one, 'ArrowRight');
    expect(document.activeElement).toBe(three);
  });

  describe('calendar ([rovingColumns]="7")', () => {
    const day = (n: number) => items('cal').find(b => b.textContent?.trim() === String(n))!;
    const cal = () => fixture.nativeElement.querySelector('#cal') as HTMLElement;

    it('one Tab stop on the chosen day; blanks never get a tabindex', async () => {
      expect(day(1).getAttribute('tabindex')).toBe('0');
      expect(items('cal').filter(b => b.getAttribute('tabindex') === '0').length).toBe(1);
      expect(cal().querySelectorAll('span[tabindex]').length).toBe(0);
    });

    it('→ / ← move a day (and choose it), skipping a disabled day; no wrap at the ends', async () => {
      day(3).click();
      await settle();
      day(3).focus();
      await press(day(3), 'ArrowRight');
      expect(document.activeElement).toBe(day(5));
      expect(host.day).toBe(5);

      await press(day(5), 'ArrowLeft');
      expect(host.day).toBe(3);

      day(1).click();
      await settle();
      day(1).focus();
      await press(day(1), 'ArrowLeft');
      expect(document.activeElement).toBe(day(1));
      expect(host.day).toBe(1);
    });

    it('↓ / ↑ move a week in the same column', async () => {
      day(2).focus();
      await press(day(2), 'ArrowDown');
      expect(document.activeElement).toBe(day(9));
      expect(host.day).toBe(9);
      await press(day(9), 'ArrowUp');
      expect(host.day).toBe(2);
    });

    it('Home / End go to the start / end of the week row', async () => {
      day(8).click();
      await settle();
      day(8).focus();
      await press(day(8), 'Home');
      expect(host.day).toBe(6);
      await press(day(6), 'End');
      expect(host.day).toBe(10);
    });

    it('RTL: ← is the next day', async () => {
      host.dir = 'rtl';
      await settle();
      day(1).focus();
      await press(day(1), 'ArrowLeft');
      expect(host.day).toBe(2);
    });
  });

  it('keeps the group name (aria-labelledby) untouched', () => {
    const group = fixture.nativeElement.querySelector('#radios') as HTMLElement;
    expect(group.getAttribute('aria-labelledby')).toBe('lvl-label');
  });
});

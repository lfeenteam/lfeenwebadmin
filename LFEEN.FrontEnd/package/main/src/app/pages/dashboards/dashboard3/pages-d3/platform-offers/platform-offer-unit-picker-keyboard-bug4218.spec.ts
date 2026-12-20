import { Component, ViewChild } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { MatSelect, MatSelectModule } from '@angular/material/select';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { PlatformOfferFormComponent } from './platform-offer-form.component';

/**
 * BUG-4218: in the offer form's «وحدات محددة» picker, focus sits in the search box inside
 * the mat-select panel. Arrows/Enter typed there never reached mat-select (the search box
 * stopped every key), so no unit could be picked by keyboard; Escape dropped focus on
 * <body>; and the select had no accessible name.
 *
 * A real MatSelect is driven here with the form's own handlers (taken from the component
 * prototype) wired the way platform-offer-form.component.html wires them.
 */
const proto = PlatformOfferFormComponent.prototype as any;

@Component({
  standalone: true,
  imports: [MatSelectModule, ReactiveFormsModule],
  template: `
    <label>
      <span id="po-unitIds-label">الوحدات</span>
      <mat-select
        #unitSelect
        [formControl]="ctrl"
        aria-labelledby="po-unitIds-label"
        multiple
        (openedChange)="unitPickerToggled($event, unitSelect, unitSearchInput)"
        (selectionChange)="unitPicked(unitSelect, unitSearchInput)"
      >
        <div class="unit-picker-search">
          <input
            #unitSearchInput
            type="text"
            [attr.aria-controls]="unitSelect.id + '-panel'"
            [attr.aria-activedescendant]="unitSelect._getAriaActiveDescendant()"
            (keydown)="unitSearchKeydown($event, unitSearchInput)"
          />
        </div>
        @for (u of units; track u.id) {
          <mat-option [value]="u.id">{{ u.name }}</mat-option>
        }
      </mat-select>
    </label>
    <button type="button" id="next-field">التوقيت</button>
  `,
})
class UnitPickerHost {
  @ViewChild('unitSelect') select!: MatSelect;
  ctrl = new FormControl<number[]>([], { nonNullable: true });
  units = [
    { id: 1, name: 'جناح البحر - فندق مارينا' },
    { id: 2, name: 'شاليه مارينا 2' },
    { id: 3, name: 'شقة مارينا 3' },
  ];
  unitPanelScroll?: { el: HTMLElement; fn: () => void };
  unitPickerToggled = proto.unitPickerToggled;
  unitSearchKeydown = proto.unitSearchKeydown;
  unitPicked = proto.unitPicked;
  restoreUnitPickerFocus = proto.restoreUnitPickerFocus;
  loadMoreUnits() {}
}

const KEY_CODES: Record<string, number> = {
  ArrowDown: 40, ArrowUp: 38, Enter: 13, Escape: 27, Tab: 9, ' ': 32, a: 65,
};

describe('Platform offer form — unit picker keyboard (BUG-4218)', () => {
  let fixture: ComponentFixture<UnitPickerHost>;
  let host: UnitPickerHost;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [UnitPickerHost],
      providers: [provideNoopAnimations()],
    });
    fixture = TestBed.createComponent(UnitPickerHost);
    host = fixture.componentInstance;
    document.body.appendChild(fixture.nativeElement); // focus only works on elements in the page
    fixture.detectChanges();
  });

  afterEach(() => {
    host.select?.close();
    fixture.nativeElement.remove();
  });

  const input = () => document.querySelector('.unit-picker-search input') as HTMLInputElement;
  const options = () => Array.from(document.querySelectorAll('mat-option')) as HTMLElement[];
  const selectEl = () => fixture.nativeElement.querySelector('mat-select') as HTMLElement;

  function press(key: string, target: HTMLElement = input()) {
    const ev = new KeyboardEvent('keydown', {
      key, keyCode: KEY_CODES[key], bubbles: true, cancelable: true,
    } as KeyboardEventInit);
    target.dispatchEvent(ev);
    fixture.detectChanges();
    return ev;
  }

  function open() {
    host.select.open();
    fixture.detectChanges();
    flush();
    fixture.detectChanges();
  }

  it('opens with focus in the search box', fakeAsync(() => {
    open();
    expect(host.select.panelOpen).toBeTrue();
    expect(document.activeElement).toBe(input());
  }));

  it('ArrowDown/ArrowUp from the search box move the active unit (and focus stays there)', fakeAsync(() => {
    open();
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[0].id);
    press('ArrowDown');
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[1].id);
    press('ArrowDown');
    press('ArrowUp');
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[1].id);
    expect(document.activeElement).toBe(input());
    expect(host.ctrl.value).toEqual([]);
  }));

  it('Enter toggles the active unit and focus comes back to the search box', fakeAsync(() => {
    open();
    press('ArrowDown');
    const ev = press('Enter');
    expect(ev.defaultPrevented).toBeTrue();
    expect(host.ctrl.value).toEqual([2]);
    expect(host.select.panelOpen).toBeTrue(); // multiple: stays open for more picks
    flush();
    expect(document.activeElement).toBe(input());
    press('ArrowDown');
    press('Enter');
    expect(host.ctrl.value).toEqual([2, 3]);
    press('Enter');
    expect(host.ctrl.value).toEqual([2]);
  }));

  it('Space types in the search box while it has text, and toggles the unit when it is empty', fakeAsync(() => {
    open();
    input().value = 'فندق';
    const typed = press(' ');
    expect(typed.defaultPrevented).toBeFalse(); // the space is typed
    expect(host.ctrl.value).toEqual([]);

    input().value = '';
    press(' ');
    expect(host.ctrl.value).toEqual([1]);
  }));

  it('letters stay in the search box (no type-ahead jump, no pick)', fakeAsync(() => {
    open();
    press('ArrowDown');
    const ev = press('a');
    expect(ev.defaultPrevented).toBeFalse();
    expect(input().getAttribute('aria-activedescendant')).toBe(options()[1].id);
    expect(host.ctrl.value).toEqual([]);
  }));

  it('Escape closes the panel and puts focus back on the select (not <body>)', fakeAsync(() => {
    open();
    press('ArrowDown');
    press('Enter');
    flush();
    press('Escape');
    flush();
    fixture.detectChanges();
    expect(host.select.panelOpen).toBeFalse();
    expect(document.activeElement).toBe(selectEl());
    expect(host.ctrl.value).toEqual([2]); // the pick is kept
  }));

  it('Tab closes the panel and leaves focus where the browser moved it', fakeAsync(() => {
    open();
    press('Tab');
    expect(host.select.panelOpen).toBeFalse();
    // The browser's own Tab step happens after the keydown: emulate it.
    (fixture.nativeElement.querySelector('#next-field') as HTMLElement).focus();
    flush();
    fixture.detectChanges();
    expect(document.activeElement?.id).toBe('next-field');
  }));

  it('a mouse pick still works and keeps focus in the search box', fakeAsync(() => {
    open();
    options()[0].click();
    fixture.detectChanges();
    flush();
    expect(host.ctrl.value).toEqual([1]);
    expect(document.activeElement).toBe(input());
  }));

  it('the select and its list are named by «الوحدات»', fakeAsync(() => {
    expect(selectEl().getAttribute('aria-labelledby')).toContain('po-unitIds-label');
    open();
    const panel = document.getElementById(`${host.select.id}-panel`)!;
    expect(panel.getAttribute('aria-labelledby')).toContain('po-unitIds-label');
  }));
});

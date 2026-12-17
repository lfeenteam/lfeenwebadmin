import { Component, ViewChild } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, flush } from '@angular/core/testing';
import { FormsModule } from '@angular/forms';
import { MatMenuModule, MatMenuTrigger } from '@angular/material/menu';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { PlatformOffersListComponent } from './platform-offers-list.component';

/**
 * BUG-4280: the «قيمة الخصم» filter on the platform offers list opens a mat-menu with two
 * plain inputs («أقل خصم» / «أعلى خصم»). mat-menu only focuses mat-menu-item children, so
 * focus stayed on the button and the first Tab closed the panel — the range could only be
 * set with a mouse.
 *
 * A real MatMenu is driven here with the list's own handlers (taken from the component
 * prototype), wired the way platform-offers-list.component.html wires them.
 */
const proto = PlatformOffersListComponent.prototype as any;

@Component({
  standalone: true,
  imports: [MatMenuModule, FormsModule],
  template: `
    <button type="button" id="range-btn" class="po-btn" [matMenuTriggerFor]="rangeMenu" (menuOpened)="focusRangeMin(rangeMin)">قيمة الخصم</button>
    <mat-menu #rangeMenu="matMenu" class="po-range-menu">
      <div class="po-range" (click)="$event.stopPropagation()" (keydown)="rangeKeydown($event)">
        <span>قيمة الخصم</span>
        <div class="po-range__row">
          <input #rangeMin id="range-min" type="text" [(ngModel)]="minDiscount" (change)="apply()" />
          <i>–</i>
          <input id="range-max" type="text" [(ngModel)]="maxDiscount" (change)="apply()" />
        </div>
      </div>
    </mat-menu>
    <table><tr id="first-row" tabindex="0"><td>خصم الصيف</td></tr></table>
  `,
})
class RangeHost {
  @ViewChild(MatMenuTrigger) trigger!: MatMenuTrigger;
  minDiscount?: number;
  maxDiscount?: number;
  applied = 0;
  apply() { this.applied++; }
  focusRangeMin = proto.focusRangeMin;
  rangeKeydown = proto.rangeKeydown;
}

describe('Platform offers list — discount range keyboard (BUG-4280)', () => {
  let fixture: ComponentFixture<RangeHost>;
  let host: RangeHost;

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [RangeHost],
      providers: [provideNoopAnimations()],
    });
    fixture = TestBed.createComponent(RangeHost);
    host = fixture.componentInstance;
    document.body.appendChild(fixture.nativeElement); // focus only works on elements in the page
    fixture.detectChanges();
  });

  afterEach(() => {
    host.trigger?.closeMenu();
    fixture.nativeElement.remove();
  });

  const btn = () => document.getElementById('range-btn') as HTMLButtonElement;
  const min = () => document.getElementById('range-min') as HTMLInputElement;
  const max = () => document.getElementById('range-max') as HTMLInputElement;

  function settle() {
    fixture.detectChanges();
    flush();
    fixture.detectChanges();
  }

  function press(key: string, extra: KeyboardEventInit = {}, target = document.activeElement as HTMLElement) {
    const keyCode = ({ Enter: 13, Escape: 27, Tab: 9, ArrowLeft: 37, Home: 36 } as Record<string, number>)[key];
    const ev = new KeyboardEvent('keydown', { key, keyCode, bubbles: true, cancelable: true, ...extra } as KeyboardEventInit);
    target.dispatchEvent(ev);
    settle();
    return ev;
  }

  /** Enter on a native button: the trigger sees the keydown (keyboard origin), then the click. */
  function openWithKeyboard() {
    btn().focus();
    btn().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));
    btn().click();
    settle();
  }

  it('Enter on «قيمة الخصم» opens the panel with focus on «أقل خصم»', fakeAsync(() => {
    openWithKeyboard();
    expect(host.trigger.menuOpen).toBeTrue();
    expect(document.activeElement).toBe(min());
  }));

  it('opening with the mouse also puts focus on «أقل خصم»', fakeAsync(() => {
    btn().click();
    settle();
    expect(host.trigger.menuOpen).toBeTrue();
    expect(document.activeElement).toBe(min());
  }));

  it('Tab moves «أقل خصم» → «أعلى خصم» → back to «أقل خصم» and the panel stays open', fakeAsync(() => {
    openWithKeyboard();
    const first = press('Tab');
    expect(first.defaultPrevented).toBeTrue();
    expect(document.activeElement).toBe(max());
    expect(host.trigger.menuOpen).toBeTrue();

    press('Tab');
    expect(document.activeElement).toBe(min());
    expect(host.trigger.menuOpen).toBeTrue();
    expect(document.activeElement?.id).not.toBe('first-row');
  }));

  it('Shift+Tab wraps from «أقل خصم» to «أعلى خصم» and back', fakeAsync(() => {
    openWithKeyboard();
    press('Tab', { shiftKey: true });
    expect(document.activeElement).toBe(max());
    press('Tab', { shiftKey: true });
    expect(document.activeElement).toBe(min());
    expect(host.trigger.menuOpen).toBeTrue();
  }));

  it('Escape closes the panel and returns focus to «قيمة الخصم»', fakeAsync(() => {
    openWithKeyboard();
    press('Tab'); // on «أعلى خصم»
    press('Escape');
    expect(host.trigger.menuOpen).toBeFalse();
    expect(document.activeElement).toBe(btn());
  }));

  it('typed values are kept and applied when focus moves between the inputs', fakeAsync(() => {
    openWithKeyboard();
    min().value = '10';
    min().dispatchEvent(new Event('input'));
    press('Tab');
    min().dispatchEvent(new Event('change')); // what the browser fires on blur after an edit
    settle();
    expect(host.minDiscount as unknown).toBe('10');
    expect(host.applied).toBe(1);
    expect(document.activeElement).toBe(max());
  }));

  it('editing keys inside an input never reach mat-menu (no close, no focus jump)', fakeAsync(() => {
    openWithKeyboard();
    const ev = press('ArrowLeft');
    expect(ev.defaultPrevented).toBeFalse(); // the caret moves as usual
    press('Home');
    expect(host.trigger.menuOpen).toBeTrue();
    expect(document.activeElement).toBe(min());
  }));
});

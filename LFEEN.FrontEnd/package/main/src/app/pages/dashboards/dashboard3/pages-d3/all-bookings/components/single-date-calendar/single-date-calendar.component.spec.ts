import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ApplicationRef, Component, EventEmitter } from '@angular/core';
import { MAT_MENU_PANEL, MatMenuModule } from '@angular/material/menu';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TimeSelectComponent } from '../../../platform-offers/components/time-select/time-select.component';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { SingleDateCalendarComponent } from './single-date-calendar.component';

/** Lets afterNextRender callbacks (focus moves) run. */
const flush = () => new Promise<void>(r => setTimeout(r));

describe('SingleDateCalendarComponent keyboard (BUG-4212)', () => {
  let fixture: ComponentFixture<SingleDateCalendarComponent>;
  let cmp: SingleDateCalendarComponent;
  let el: HTMLElement;
  let menu: { close: EventEmitter<unknown> } | null;

  const key = (target: Element, k: string, extra: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra });
    target.dispatchEvent(e);
    fixture.detectChanges();
    return e;
  };
  const tabStop = () => el.querySelector<HTMLButtonElement>('.sdc-day[tabindex="0"]')!;
  const grid = () => el.querySelector('.sdc-days-grid')!;

  async function setup(opts: { lang?: string; value?: string | null; min?: string; max?: string; inMenu?: boolean } = {}) {
    menu = opts.inMenu === false ? null : { close: new EventEmitter() };
    TestBed.configureTestingModule({
      imports: [SingleDateCalendarComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: menu ? [{ provide: MAT_MENU_PANEL, useValue: menu }] : [],
    });
    TestBed.inject(TranslateService).use(opts.lang ?? 'en');
    fixture = TestBed.createComponent(SingleDateCalendarComponent);
    cmp = fixture.componentInstance;
    cmp.value = opts.value ?? null;
    cmp.minDate = opts.min ?? null;
    cmp.maxDate = opts.max ?? null;
    cmp.ngOnChanges({ value: { currentValue: cmp.value } as any });
    el = fixture.nativeElement;
    document.body.appendChild(el);
    fixture.detectChanges();
    await flush();
    fixture.detectChanges();
  }

  afterEach(() => el?.remove());

  it('focuses the selected day when opened inside a menu', async () => {
    await setup({ value: '2026-12-16' });
    expect(document.activeElement).toBe(tabStop());
    expect(tabStop().getAttribute('aria-selected')).toBe('true');
  });

  it('does not steal focus when used outside a menu', async () => {
    const before = document.activeElement;
    await setup({ value: '2026-12-16', inMenu: false });
    expect(document.activeElement).toBe(before);
  });

  it('keeps exactly one day in the Tab order', async () => {
    await setup({ value: '2026-12-16' });
    expect(el.querySelectorAll('.sdc-day[tabindex="0"]').length).toBe(1);
  });

  it('moves with arrows in LTR (Right = next day, Down = next week)', async () => {
    await setup({ value: '2026-12-16' });
    key(tabStop(), 'ArrowRight');
    await flush();
    expect(cmp.activeDate.getDate()).toBe(17);
    expect(document.activeElement).toBe(tabStop());
    key(tabStop(), 'ArrowDown');
    expect(cmp.activeDate.getDate()).toBe(24);
  });

  it('flips Left/Right in RTL (Left = next day)', async () => {
    await setup({ lang: 'ar', value: '2026-12-16' });
    key(tabStop(), 'ArrowLeft');
    expect(cmp.activeDate.getDate()).toBe(17);
    key(tabStop(), 'ArrowRight');
    expect(cmp.activeDate.getDate()).toBe(16);
  });

  it('crosses into the next month and PageUp/PageDown change month, clamping the day', async () => {
    await setup({ value: '2027-01-31' });
    key(tabStop(), 'PageDown');
    expect(cmp.activeDate.getMonth()).toBe(1);
    expect(cmp.activeDate.getDate()).toBe(28);
    expect(cmp.viewMonth.getMonth()).toBe(1);
    key(tabStop(), 'PageUp', { shiftKey: true });
    expect(cmp.activeDate.getFullYear()).toBe(2026);
  });

  it('Home/End go to the start/end of the week', async () => {
    await setup({ value: '2026-12-16' }); // Wednesday
    key(tabStop(), 'Home');
    expect(cmp.activeDate.getDay()).toBe(0);
    key(tabStop(), 'End');
    expect(cmp.activeDate.getDay()).toBe(6);
  });

  it('arrow keys do not reach the menu (stopPropagation + preventDefault)', async () => {
    await setup({ value: '2026-12-16' });
    const spy = jasmine.createSpy('body');
    document.body.addEventListener('keydown', spy);
    const e = key(tabStop(), 'ArrowDown');
    document.body.removeEventListener('keydown', spy);
    expect(e.defaultPrevented).toBeTrue();
    expect(spy).not.toHaveBeenCalled();
  });

  it('Enter on a day (native click) selects it', async () => {
    await setup({ value: '2026-12-16' });
    const picked: string[] = [];
    cmp.dateSelected.subscribe(v => picked.push(v));
    key(tabStop(), 'ArrowRight');
    tabStop().click();
    expect(picked).toEqual(['2026-12-17']);
  });

  it('blocked days are reachable but aria-disabled and not selectable', async () => {
    await setup({ value: '2026-12-16', min: '2026-12-16' });
    const picked: string[] = [];
    cmp.dateSelected.subscribe(v => picked.push(v));
    key(tabStop(), 'ArrowUp'); // 9 Dec, before min
    expect(tabStop().getAttribute('aria-disabled')).toBe('true');
    expect(tabStop().disabled).toBeFalse();
    tabStop().click();
    expect(picked).toEqual([]);
  });

  it('labels days with the full date and marks today', async () => {
    await setup();
    const today = el.querySelector('.sdc-day[aria-current="date"]')!;
    expect(today).toBeTruthy();
    expect(today.getAttribute('aria-label')).toContain(String(new Date().getFullYear()));
    expect(el.querySelector('.sdc-days-grid')!.getAttribute('role')).toBe('grid');
  });

  it('Esc closes only the menu and never reaches the dialog behind', async () => {
    await setup({ value: '2026-12-16' });
    const closed = jasmine.createSpy('closed');
    menu!.close.subscribe(closed);
    const spy = jasmine.createSpy('body');
    document.body.addEventListener('keydown', spy);
    const e = key(tabStop(), 'Escape');
    document.body.removeEventListener('keydown', spy);
    expect(closed).toHaveBeenCalledWith('keydown');
    expect(e.defaultPrevented).toBeTrue();
    expect(spy).not.toHaveBeenCalled();
  });

  it('Tab cycles inside the calendar instead of leaving it', async () => {
    await setup({ value: '2026-12-16' });
    const day = tabStop();
    key(day, 'Tab');
    expect(document.activeElement).toBe(el.querySelector('.sdc-nav-btn'));
    key(document.activeElement!, 'Tab', { shiftKey: true });
    expect(document.activeElement).toBe(day);
  });

  it('keeps focus after drilling up to years and back down to a day', async () => {
    await setup({ value: '2026-12-16' });
    const title = el.querySelector<HTMLButtonElement>('.sdc-month-title')!;
    title.focus();
    title.click(); fixture.detectChanges();   // months
    title.click(); fixture.detectChanges();   // years (title disabled)
    await flush();
    expect(document.activeElement?.classList).toContain('sdc-year-selected');
    (document.activeElement as HTMLElement).click(); fixture.detectChanges(); // → months
    await flush();
    (document.activeElement as HTMLElement).click(); fixture.detectChanges(); // → days
    await flush();
    expect(document.activeElement).toBe(tabStop());
  });

  it('ignores Ctrl/Alt combos', async () => {
    await setup({ value: '2026-12-16' });
    const e = key(tabStop(), 'ArrowRight', { ctrlKey: true });
    expect(e.defaultPrevented).toBeFalse();
    expect(cmp.activeDate.getDate()).toBe(16);
  });
});

describe('SingleDateCalendarComponent weekday headers (BUG-3845)', () => {
  async function render(lang: string): Promise<string[]> {
    TestBed.configureTestingModule({
      imports: [SingleDateCalendarComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
    });
    TestBed.inject(TranslateService).use(lang);
    const fixture = TestBed.createComponent(SingleDateCalendarComponent);
    fixture.componentInstance.value = '2026-12-16';
    fixture.componentInstance.ngOnChanges({ value: { currentValue: '2026-12-16' } as any });
    fixture.detectChanges();
    const spans = (fixture.nativeElement as HTMLElement).querySelectorAll('.sdc-weekday');
    return Array.from(spans, s => s.textContent!.trim());
  }

  it('Arabic shows one-letter initials, Sunday first', async () => {
    expect(await render('ar')).toEqual(['ح', 'ن', 'ث', 'ر', 'خ', 'ج', 'س']);
  });

  it('English keeps the short names, Sunday first', async () => {
    expect(await render('en')).toEqual(['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat']);
  });
});

/** Same markup as the real screens: date pill + mat-menu + matMenuContent, inside a MatDialog. */
@Component({
  standalone: true,
  imports: [MatMenuModule, SingleDateCalendarComponent, TimeSelectComponent],
  template: `
    <button type="button" id="trig" [matMenuTriggerFor]="m" #t="matMenuTrigger">pick</button>
    <button type="button" id="cancel">cancel</button>
    <mat-menu #m="matMenu">
      <ng-template matMenuContent>
        <div (click)="$event.stopPropagation()">
          <app-single-date-calendar [value]="value" (dateSelected)="value = $event; t.closeMenu()"></app-single-date-calendar>
          @if (withTime) { <app-time-select [value]="'10:00'"></app-time-select> }
        </div>
      </ng-template>
    </mat-menu>`,
})
class DialogHostComponent {
  value: string | null = '2026-12-16';
  withTime = false;
}

describe('SingleDateCalendar inside a real mat-menu in a MatDialog (BUG-4212)', () => {
  let appRef: ApplicationRef;
  let dialog: MatDialog;
  let host: DialogHostComponent;

  const settle = async () => {
    for (let i = 0; i < 3; i++) { appRef.tick(); await flush(); }
  };
  const press = async (k: string, extra: KeyboardEventInit = {}) => {
    const e = new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true, ...extra });
    (document.activeElement ?? document.body).dispatchEvent(e);
    await settle();
    return e;
  };
  const trigger = () => document.getElementById('trig') as HTMLButtonElement;
  const openWithKeyboard = async () => {
    trigger().focus();
    trigger().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', keyCode: 13, bubbles: true }));
    trigger().click();
    await settle();
  };

  beforeEach(async () => {
    TestBed.configureTestingModule({
      imports: [DialogHostComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [provideNoopAnimations()],
    });
    TestBed.inject(TranslateService).use('en');
    appRef = TestBed.inject(ApplicationRef);
    dialog = TestBed.inject(MatDialog);
    host = dialog.open(DialogHostComponent).componentInstance;
    await settle();
  });

  afterEach(async () => {
    dialog.closeAll();
    await settle();
  });

  it('Enter on the pill moves focus to the selected day', async () => {
    await openWithKeyboard();
    const active = document.activeElement as HTMLElement;
    expect(active.classList).toContain('sdc-day');
    expect(active.getAttribute('aria-selected')).toBe('true');
  });

  it('arrow + Enter picks the date, closes the menu and returns focus to the pill', async () => {
    await openWithKeyboard();
    await press('ArrowRight');
    (document.activeElement as HTMLElement).click(); // what Enter does on a native button
    await settle();
    expect(host.value).toBe('2026-12-17');
    expect(document.querySelector('.sdc-day')).toBeNull();
    expect(document.activeElement).toBe(trigger());
  });

  it('Esc closes only the calendar: the dialog stays open and focus returns to the pill', async () => {
    await openWithKeyboard();
    await press('Escape');
    expect(document.querySelector('.sdc-day')).toBeNull();
    expect(dialog.openDialogs.length).toBe(1);
    expect(document.activeElement).toBe(trigger());
  });

  it('Tab keeps the calendar open and moves inside it', async () => {
    await openWithKeyboard();
    await press('Tab');
    expect(document.querySelector('.sdc-day')).not.toBeNull();
    expect((document.activeElement as HTMLElement).closest('app-single-date-calendar')).not.toBeNull();
  });

  it('with a time picker in the same popover, Tab reaches the time and wraps back to the calendar', async () => {
    host.withTime = true;
    await settle();
    await openWithKeyboard();
    await press('Tab'); // from the day (last stop in the calendar) on to the time picker
    expect((document.activeElement as HTMLElement).closest('app-time-select')).not.toBeNull();
    const cells = document.querySelectorAll<HTMLButtonElement>('app-time-select button');
    cells[cells.length - 1].focus();
    await press('Tab'); // the last time cell wraps to the calendar's first button
    expect(document.activeElement).toBe(document.querySelector('.sdc-nav-btn'));
    await press('Tab', { shiftKey: true }); // and Shift+Tab wraps back to the last time cell
    expect(document.activeElement).toBe(cells[cells.length - 1]);
    expect(document.querySelector('.sdc-day')).not.toBeNull();
  });

  it('mouse users are unaffected: clicking a day still picks it', async () => {
    trigger().click();
    await settle();
    const day15 = Array.from(document.querySelectorAll<HTMLButtonElement>('.sdc-day'))
      .find(b => b.textContent?.trim() === '15')!;
    day15.click();
    await settle();
    expect(host.value).toBe('2026-12-15');
    expect(dialog.openDialogs.length).toBe(1);
  });
});

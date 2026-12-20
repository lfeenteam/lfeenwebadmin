import { ComponentFixture, TestBed } from '@angular/core/testing';
import { SimpleChange } from '@angular/core';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TimeSelectComponent } from './time-select.component';

describe('TimeSelectComponent selected state (BUG-4282)', () => {
  let fixture: ComponentFixture<TimeSelectComponent>;
  let cmp: TimeSelectComponent;
  let el: HTMLElement;

  async function setup(lang: string, value: string | null) {
    TestBed.configureTestingModule({
      imports: [TimeSelectComponent, TranslateModule.forRoot()],
    });
    TestBed.inject(TranslateService).use(lang);
    fixture = TestBed.createComponent(TimeSelectComponent);
    cmp = fixture.componentInstance;
    cmp.value = value;
    cmp.ngOnChanges({ value: new SimpleChange(null, value, true) });
    fixture.detectChanges();
    el = fixture.nativeElement;
  }

  const groups = () => Array.from(el.querySelectorAll<HTMLElement>('[role="group"]'));
  const buttonsIn = (g: HTMLElement) => Array.from(g.querySelectorAll<HTMLButtonElement>('button'));
  const pressed = (g: HTMLElement) =>
    buttonsIn(g).filter(b => b.getAttribute('aria-pressed') === 'true');
  const text = (b: HTMLElement) => b.textContent!.trim();

  it('every one of the 26 buttons exposes aria-pressed', async () => {
    await setup('ar', '00:00');
    const all = Array.from(el.querySelectorAll('button'));
    expect(all.length).toBe(26);
    all.forEach(b => expect(['true', 'false']).toContain(b.getAttribute('aria-pressed')!));
  });

  it('exactly one button is pressed per group, matching the value', async () => {
    await setup('ar', '13:05');
    const [period, hours, minutes] = groups();
    expect(pressed(period).map(text)).toEqual(['مساءً']);
    expect(pressed(hours).map(text)).toEqual(['01']);
    expect(pressed(minutes).map(text)).toEqual(['05']);
  });

  it('defaults to 12 · 00 · AM when there is no value', async () => {
    await setup('ar', null);
    const [period, hours, minutes] = groups();
    expect(pressed(period).map(text)).toEqual(['صباحًا']);
    expect(pressed(hours).map(text)).toEqual(['12']);
    expect(pressed(minutes).map(text)).toEqual(['00']);
  });

  it('names the groups and cells in Arabic', async () => {
    await setup('ar', '00:00');
    expect(groups().map(g => g.getAttribute('aria-label'))).toEqual(['الفترة', 'الساعة', 'الدقيقة']);
    const [, hours, minutes] = groups();
    expect(buttonsIn(hours)[0].getAttribute('aria-label')).toBe('الساعة 01');
    expect(buttonsIn(minutes)[1].getAttribute('aria-label')).toBe('الدقيقة 05');
  });

  it('names the groups and cells in English', async () => {
    await setup('en', '00:00');
    expect(groups().map(g => g.getAttribute('aria-label'))).toEqual(['Period', 'Hour', 'Minute']);
    expect(buttonsIn(groups()[1])[0].getAttribute('aria-label')).toBe('Hour 01');
  });

  it('clicking moves the pressed state and still emits 24-hour time', async () => {
    await setup('ar', '00:00');
    const emitted: string[] = [];
    cmp.timeSelected.subscribe(v => emitted.push(v));
    const [period, hours, minutes] = groups();

    buttonsIn(period)[1].click(); // مساءً
    buttonsIn(hours)[2].click(); // 03
    buttonsIn(minutes)[3].click(); // 15
    fixture.detectChanges();

    expect(pressed(period).map(text)).toEqual(['مساءً']);
    expect(pressed(hours).map(text)).toEqual(['03']);
    expect(pressed(minutes).map(text)).toEqual(['15']);
    expect(buttonsIn(period)[0].getAttribute('aria-pressed')).toBe('false');
    expect(emitted).toEqual(['12:00', '15:00', '15:15']);
  });

  it('keeps the visual classes in sync with aria-pressed', async () => {
    await setup('ar', '13:05');
    el.querySelectorAll<HTMLButtonElement>('button').forEach(b => {
      const selected = b.classList.contains('ts-cell-selected') || b.classList.contains('ts-period-selected');
      expect(b.getAttribute('aria-pressed')).toBe(String(selected));
    });
  });
});

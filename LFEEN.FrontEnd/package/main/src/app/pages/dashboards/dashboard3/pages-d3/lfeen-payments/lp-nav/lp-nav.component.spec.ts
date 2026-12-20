import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { LpNavComponent, LpSection } from './lp-nav.component';

/** Lets afterNextRender / promise callbacks run. */
const flush = () => new Promise<void>(r => setTimeout(r));

describe('LpNavComponent: active tab kept in view (BUG-4091)', () => {
  let fixture: ComponentFixture<LpNavComponent>;
  let host: HTMLDivElement;

  async function render(active: LpSection, width: number, dir: 'rtl' | 'ltr' = 'rtl') {
    host = document.createElement('div');
    host.style.width = `${width}px`;
    host.dir = dir;
    document.body.appendChild(host);
    fixture = TestBed.createComponent(LpNavComponent);
    host.appendChild(fixture.nativeElement);
    fixture.componentRef.setInput('active', active);
    fixture.detectChanges();
    await fixture.whenStable();
    await flush();
  }

  const nav = () => fixture.nativeElement.querySelector('nav.lp-tabs') as HTMLElement;
  const activeTab = () => nav().querySelector('.lp-tab.is-active') as HTMLElement;
  const isFullyVisible = () => {
    const n = nav().getBoundingClientRect();
    const t = activeTab().getBoundingClientRect();
    return t.left >= n.left - 1 && t.right <= n.right + 1;
  };

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [LpNavComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [provideRouter([])],
    }).compileComponents();
    // Real-length labels (raw keys would make one tab wider than the strip).
    const t = TestBed.inject(TranslateService);
    t.setTranslation('ar', { d3: { lfeenPayments: { title: 'بوابة دفع لفين', nav: {
      merchants: 'التجار', clients: 'الأنظمة المتصلة', payments: 'الدفعات', refunds: 'الاستردادات',
      events: 'الأحداث', returnDomains: 'نطاقات الرجوع', reconciliation: 'التسوية اليومية' } } } });
    t.setTranslation('en', { d3: { lfeenPayments: { title: 'Lfeen Payments', nav: {
      merchants: 'Merchants', clients: 'Connected systems', payments: 'Payments', refunds: 'Refunds',
      events: 'Events', returnDomains: 'Return domains', reconciliation: 'Daily reconciliation' } } } });
    t.use('ar');
  });

  afterEach(() => {
    fixture?.destroy();
    host?.remove();
  });

  for (const dir of ['rtl', 'ltr'] as const) {
    it(`scrolls the strip to the last tab on a narrow screen (${dir})`, async () => {
      await render('reconciliation', 300, dir);
      expect(nav().scrollWidth).toBeGreaterThan(nav().clientWidth);
      expect(nav().scrollLeft).not.toBe(0);
      expect(isFullyVisible()).toBeTrue();
    });
  }

  it('leaves the strip at its start when the active tab is already visible', async () => {
    await render('merchants', 300);
    expect(nav().scrollLeft).toBe(0);
    expect(isFullyVisible()).toBeTrue();
  });

  it('does nothing when all tabs fit (desktop)', async () => {
    await render('reconciliation', 3000);
    expect(nav().scrollWidth).toBeLessThanOrEqual(nav().clientWidth);
    expect(nav().scrollLeft).toBe(0);
  });

  it('never scrolls the page itself', async () => {
    const spacer = document.createElement('div');
    spacer.style.height = '3000px';
    document.body.prepend(spacer);
    window.scrollTo(0, 2000);
    const before = window.scrollY;
    try {
      await render('reconciliation', 300);
      expect(window.scrollY).toBe(before);
      expect(isFullyVisible()).toBeTrue();
    } finally {
      spacer.remove();
      window.scrollTo(0, 0);
    }
  });

  it('keeps the active tab in view after a language switch', async () => {
    await render('reconciliation', 300);
    nav().scrollLeft = 0; // as if the strip had been reset
    TestBed.inject(TranslateService).use('en');
    fixture.detectChanges();
    await fixture.whenStable();
    await flush();
    expect(isFullyVisible()).toBeTrue();
  });
});

import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';

import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { CoreService } from 'src/app/services/core.service';
import { LoginService } from '../../services/login/login.service';
import { CopyService } from '../../services/copy.service';
import { CallScriptsService } from './services/call-scripts.service';
import { CallScript } from './interfaces/call-script.model';
import { CallScriptsComponent } from './call-scripts.component';

/**
 * BUG-4490: at 390px the scenario group header squeezed the name and the version count to one
 * word per line, the nowrap "Scenario without an active script" pill ran past the card and the
 * chevron shrank to 0. On phones the header now wraps: icon · name/count · chevron, pill below.
 *
 * Karma's window is wide, so the phone (max-width: 520px) rule of the component is switched on
 * by hand for the phone cases and restored afterwards; the desktop case keeps it off.
 */
const STRINGS = {
  en: {
    versionsCount: { one: '{{count}} version', other: '{{count}} versions' },
    activeFirst: 'Active first',
    noActive: 'No active version',
    scenarioWithoutScript: 'Scenario without an active script',
    label: 'Extension Offer Available',
  },
  ar: {
    versionsCount: { one: 'نسخة واحدة', two: 'نسختان', few: '{{count}} نسخ', many: '{{count}} نسخة', other: '{{count}} نسخة' },
    activeFirst: 'المفعّلة أولًا',
    noActive: 'لا توجد نسخة مفعّلة',
    scenarioWithoutScript: 'سيناريو بدون سكريبت نشط',
    label: 'عرض التمديد متاح',
  },
};

// One inactive version of a scenario with no active script — exactly the reported header.
const scripts: CallScript[] = [{
  id: 7, scenarioType: 'ExtensionOfferAvailable', scenarioLabel: 'Extension Offer Available',
  audioFileUrl: '', options: [], isActive: false, scenarioHasActiveScript: false,
  createdAt: '2026-12-01T10:00:00Z', updatedAt: '2026-12-01T10:00:00Z',
}];

/** The component's phone media rules (the ones that style .cx-grp) and their original media text. */
function phoneRules(): { rule: CSSMediaRule; media: string }[] {
  const found: { rule: CSSMediaRule; media: string }[] = [];
  for (const sheet of Array.from(document.styleSheets)) {
    let rules: CSSRuleList;
    try { rules = sheet.cssRules; } catch { continue; }
    for (const r of Array.from(rules)) {
      if (r instanceof CSSMediaRule && /max-width:\s*520px/.test(r.media.mediaText) && r.cssText.includes('cx-grp')) {
        found.push({ rule: r, media: r.media.mediaText });
      }
    }
  }
  return found;
}

describe('BUG-4490 call-scripts scenario group header', () => {
  let forced: { rule: CSSMediaRule; media: string }[] = [];

  afterEach(() => {
    for (const f of forced) f.rule.media.mediaText = f.media;
    forced = [];
  });

  function render(lang: 'en' | 'ar', width: number) {
    const s = STRINGS[lang];
    TestBed.configureTestingModule({
      imports: [CallScriptsComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideNoopAnimations(),
        { provide: CallScriptsService, useValue: { list: () => of(scripts) } },
        { provide: CoreService, useValue: { getOptionsSignal: () => signal({ dir: lang === 'ar' ? 'rtl' : 'ltr' }) } },
        { provide: LoginService, useValue: { permissions: signal<string[]>([]) } },
        { provide: ToastrService, useValue: { success: () => {}, error: () => {}, warning: () => {} } },
        { provide: CopyService, useValue: { copy: () => true } },
      ],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation(lang, {
      d3: {
        callScripts: {
          layout: { versionsCount: s.versionsCount, activeFirst: s.activeFirst, noActive: s.noActive, scenarioWithoutScript: s.scenarioWithoutScript },
          scenarios: { ExtensionOfferAvailable: { label: s.label } },
        },
      },
    });
    translate.use(lang);

    const fixture = TestBed.createComponent(CallScriptsComponent);
    const host = fixture.nativeElement as HTMLElement;
    host.style.display = 'block';
    host.style.width = `${width}px`;
    fixture.detectChanges();

    const grp = host.querySelector<HTMLElement>('.cx-grp')!;
    const parts = {
      grp,
      txt: grp.querySelector<HTMLElement>('.cx-grp__txt')!,
      name: grp.querySelector<HTMLElement>('.cx-grp__txt b')!,
      count: grp.querySelector<HTMLElement>('.cx-grp__txt small')!,
      pill: grp.querySelector<HTMLElement>('.cx-pill.is-warn')!,
      chev: grp.querySelector<HTMLElement>('.cx-grp__chev')!,
    };
    return { fixture, ...parts };
  }

  const rect = (el: HTMLElement) => el.getBoundingClientRect();

  it('the component ships a phone rule for the group header', () => {
    const { fixture } = render('en', 390);
    expect(phoneRules().length).withContext('@media (max-width: 520px) with .cx-grp').toBeGreaterThan(0);
    fixture.destroy();
  });

  for (const lang of ['en', 'ar'] as const) {
    describe(`phone 390 (${lang})`, () => {
      function renderPhone() {
        const r = render(lang, 390);
        forced = phoneRules();
        for (const f of forced) f.rule.media.mediaText = 'all';
        r.fixture.detectChanges();
        return r;
      }

      it('keeps the name and the count readable — not one word per line', () => {
        const { fixture, name, count, txt, chev } = renderPhone();
        const lineH = parseFloat(getComputedStyle(name).lineHeight) || 13 * 1.6;
        expect(rect(name).height).withContext('name ≤ 2 lines').toBeLessThanOrEqual(lineH * 2 + 1);
        expect(rect(count).height).withContext('count ≤ 2 lines').toBeLessThanOrEqual(lineH * 2 + 1);
        expect(rect(count).width).withContext('count width').toBeGreaterThan(120);
        // Stacked: the count sits under the name.
        expect(rect(count).top).toBeGreaterThanOrEqual(rect(name).bottom - 1);
        // The text block gets the whole first line minus the icon and the chevron.
        expect(rect(txt).width).toBeGreaterThan(rect(chev).width * 10);
        fixture.destroy();
      });

      it('shows the whole pill inside the card, on its own line under the name', () => {
        const { fixture, grp, pill, txt } = renderPhone();
        const g = rect(grp), p = rect(pill);
        expect(p.left).withContext('pill start').toBeGreaterThanOrEqual(g.left - 0.5);
        expect(p.right).withContext('pill end').toBeLessThanOrEqual(g.right + 0.5);
        expect(p.top).withContext('pill below the text').toBeGreaterThanOrEqual(rect(txt).bottom - 1);
        expect(pill.scrollWidth).withContext('pill text not clipped').toBeLessThanOrEqual(pill.clientWidth + 1);
        fixture.destroy();
      });

      it('keeps the chevron visible inside the card and the header still toggles', () => {
        const { fixture, grp, chev } = renderPhone();
        const g = rect(grp), c = rect(chev);
        expect(c.width).withContext('chevron width').toBeGreaterThan(10);
        expect(c.left).toBeGreaterThanOrEqual(g.left - 0.5);
        expect(c.right).toBeLessThanOrEqual(g.right + 0.5);
        expect(grp.getAttribute('aria-expanded')).toBe('true');
        grp.click();
        fixture.detectChanges();
        expect(grp.getAttribute('aria-expanded')).toBe('false');
        fixture.destroy();
      });
    });
  }

  it('desktop 1200 (en): unchanged — name, count, pill and chevron stay on one line', () => {
    const { fixture, grp, name, count, pill, chev } = render('en', 1200);
    const mid = (el: HTMLElement) => { const r = rect(el); return r.top + r.height / 2; };
    const y = mid(name);
    for (const [label, el] of [['count', count], ['pill', pill], ['chevron', chev]] as const) {
      expect(Math.abs(mid(el) - y)).withContext(`${label} on the name's line`).toBeLessThan(6);
    }
    // Inline order, whatever the resolved direction: name → count → pill, chevron alone at the far end.
    // pos(el) grows along the inline direction, so "after" is always a larger number.
    const rtl = getComputedStyle(grp).direction === 'rtl';
    const start = (el: HTMLElement) => rtl ? -rect(el).right : rect(el).left;
    const end = (el: HTMLElement) => rtl ? -rect(el).left : rect(el).right;
    expect(start(count)).withContext('count after name').toBeGreaterThan(end(name));
    expect(start(pill)).withContext('pill after count').toBeGreaterThan(end(count));
    expect(end(grp) - end(chev)).withContext('chevron at the end').toBeLessThan(30);
    expect(start(chev) - end(pill)).withContext('gap before chevron').toBeGreaterThan(200);
    fixture.destroy();
  });
});

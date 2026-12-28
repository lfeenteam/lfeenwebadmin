import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';
import { formatAppNumber } from 'src/app/utils/locale-format.util';

/** BUG-5151: the saved mapping's account count (sameAccounts / promoteMessage) takes the plural form of its number. */
describe('Saved column mapping — accounts with the same headers (BUG-5151)', () => {
  let translate: TranslateService;
  const SAME = 'd3.dataIntegration.profiles.sameAccounts';
  const PROMOTE = 'd3.dataIntegration.profiles.promoteMessage';
  const n = (count: number, lang: string) => formatAppNumber(count, lang);

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [TranslateModule.forRoot()] });
    translate = TestBed.inject(TranslateService);
    // As in src/assets/i18n/ar.json and en.json.
    translate.setTranslation('ar', { d3: { dataIntegration: { profiles: {
      sameAccounts: {
        zero: 'لا يوجد حساب بالعناوين نفسها',
        one: 'حساب واحد عنده العناوين نفسها',
        two: 'حسابان عندهما العناوين نفسها',
        few: '{{count}} حسابات عندها العناوين نفسها',
        many: '{{count}} حسابًا عندها العناوين نفسها',
        other: '{{count}} حساب عندها العناوين نفسها',
      },
      promoteMessage: {
        zero: '(لا يوجد حساب الآن)',
        one: '(حساب واحد الآن)',
        two: '(حسابان الآن)',
        few: '({{count}} حسابات الآن)',
        many: '({{count}} حسابًا الآن)',
        other: '({{count}} حساب الآن)',
      },
    } } } });
    translate.setTranslation('en', { d3: { dataIntegration: { profiles: {
      sameAccounts: {
        zero: 'No account has the same headers',
        one: '1 account has the same headers',
        other: '{{count}} accounts have the same headers',
      },
      promoteMessage: { zero: '(none now)', one: '(1 account now)', other: '({{count}} accounts now)' },
    } } } });
    translate.setDefaultLang('ar');
  });

  it('English: one / other, and its own zero', () => {
    translate.use('en');
    expect(translatePlural(translate, SAME, 1)).toBe('1 account has the same headers');
    expect(translatePlural(translate, SAME, 2)).toBe('2 accounts have the same headers');
    expect(translatePlural(translate, SAME, 0)).toBe('No account has the same headers');
    expect(translatePlural(translate, PROMOTE, 1)).toBe('(1 account now)');
    expect(translatePlural(translate, PROMOTE, 14)).toBe('(14 accounts now)');
    expect(translatePlural(translate, SAME, 1200)).toBe(`${n(1200, 'en')} accounts have the same headers`);
  });

  it('Arabic: zero, one, two, few (3–10), many (11–99) and other (100+)', () => {
    translate.use('ar');
    expect(translatePlural(translate, SAME, 0)).toBe('لا يوجد حساب بالعناوين نفسها');
    expect(translatePlural(translate, SAME, 1)).toBe('حساب واحد عنده العناوين نفسها');
    expect(translatePlural(translate, SAME, 2)).toBe('حسابان عندهما العناوين نفسها');
    expect(translatePlural(translate, SAME, 3)).toBe(`${n(3, 'ar')} حسابات عندها العناوين نفسها`);
    expect(translatePlural(translate, SAME, 10)).toBe(`${n(10, 'ar')} حسابات عندها العناوين نفسها`);
    expect(translatePlural(translate, SAME, 11)).toBe(`${n(11, 'ar')} حسابًا عندها العناوين نفسها`);
    expect(translatePlural(translate, SAME, 100)).toBe(`${n(100, 'ar')} حساب عندها العناوين نفسها`);
    expect(translatePlural(translate, PROMOTE, 1)).toBe('(حساب واحد الآن)');
    expect(translatePlural(translate, PROMOTE, 5)).toBe(`(${n(5, 'ar')} حسابات الآن)`);
  });

  it('a missing count reads as 0, never a raw key', () => {
    translate.use('en');
    expect(translatePlural(translate, SAME, undefined)).toBe('No account has the same headers');
  });
});

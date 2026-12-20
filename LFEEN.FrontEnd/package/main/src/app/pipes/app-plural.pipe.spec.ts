import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AppPluralPipe, translatePlural } from './app-plural.pipe';

/**
 * BUG-4413: in /en a count of 0 showed the Arabic `zero` text when the English key had no `zero`,
 * because translate.instant() falls back to defaultLang ('ar' when the session started in Arabic).
 */
describe('translatePlural / appPlural — zero never borrowed from another language (BUG-4413)', () => {
  let translate: TranslateService;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [TranslateModule.forRoot()] });
    translate = TestBed.inject(TranslateService);
    translate.setTranslation('ar', {
      k: {
        noEnZero: { zero: 'لم يُلغَ أي حجز', one: 'حجز واحد', other: '{{count}} حجز' },
        withEnZero: { zero: 'لا توجد شكاوى', one: 'شكوى واحدة', other: '{{count}} شكوى' },
        noZeroAnywhere: { one: 'يوم واحد', other: '{{count}} يوم' },
      },
    });
    translate.setTranslation('en', {
      k: {
        noEnZero: { one: '{{count}} booking cancelled', other: '{{count}} bookings cancelled' },
        withEnZero: { zero: 'No complaints', one: '{{count}} complaint', other: '{{count}} complaints' },
        noZeroAnywhere: { one: '{{count}} day', other: '{{count}} days' },
      },
    });
    // The bug's setup: session started in Arabic, then switched to English.
    translate.setDefaultLang('ar');
    translate.use('en');
  });

  it('0 with no English zero uses English "other", not the Arabic zero', () => {
    expect(translatePlural(translate, 'k.noEnZero', 0)).toBe('0 bookings cancelled');
  });

  it('0 with an English zero uses it', () => {
    expect(translatePlural(translate, 'k.withEnZero', 0)).toBe('No complaints');
  });

  it('null / undefined count behave like 0', () => {
    expect(translatePlural(translate, 'k.noEnZero', null)).toBe('0 bookings cancelled');
    expect(translatePlural(translate, 'k.withEnZero', undefined)).toBe('No complaints');
  });

  it('one / other in English are unchanged', () => {
    expect(translatePlural(translate, 'k.noEnZero', 1)).toBe('1 booking cancelled');
    expect(translatePlural(translate, 'k.noEnZero', 5)).toBe('5 bookings cancelled');
    expect(translatePlural(translate, 'k.withEnZero', 1)).toBe('1 complaint');
  });

  it('a key with no zero in any language still gives "other" for 0', () => {
    expect(translatePlural(translate, 'k.noZeroAnywhere', 0)).toBe('0 days');
  });

  it('Arabic still uses its own zero', () => {
    translate.use('ar');
    expect(translatePlural(translate, 'k.noEnZero', 0)).toBe('لم يُلغَ أي حجز');
    expect(translatePlural(translate, 'k.withEnZero', 0)).toBe('لا توجد شكاوى');
  });

  it('the pipe follows the same rule', () => {
    const pipe = TestBed.runInInjectionContext(() => new AppPluralPipe());
    expect(pipe.transform('k.noEnZero', 0)).toBe('0 bookings cancelled');
    expect(pipe.transform('k.withEnZero', 0)).toBe('No complaints');
  });
});

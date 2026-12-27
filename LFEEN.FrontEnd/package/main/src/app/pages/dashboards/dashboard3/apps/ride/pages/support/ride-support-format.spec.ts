import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { rideSupportAge } from './ride-support-format';

describe('rideSupportAge (BUG-4993: plural forms by count)', () => {
  let translate: TranslateService;
  const now = Date.parse('2026-12-27T12:00:00Z');
  const before = (minutes: number) => new Date(now - minutes * 60_000).toISOString();

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [TranslateModule.forRoot()] });
    translate = TestBed.inject(TranslateService);
    // As in src/assets/i18n/ar.json and en.json.
    translate.setTranslation('ar', { d3: { ride: { support: { age: {
      minutes: { one: 'دقيقة', two: 'دقيقتين', few: '{{count}} دقائق', many: '{{count}} دقيقة', other: '{{count}} دقيقة' },
      hours: { one: 'ساعة', two: 'ساعتين', few: '{{count}} ساعات', many: '{{count}} ساعة', other: '{{count}} ساعة' },
      days: { one: 'يوم', two: 'يومين', few: '{{count}} أيام', many: '{{count}} يومًا', other: '{{count}} يوم' },
    } } } } });
    translate.setTranslation('en', { d3: { ride: { support: { age: {
      minutes: { one: '{{count}} min', other: '{{count}} min' },
      hours: { one: '{{count}} h', other: '{{count}} h' },
      days: { one: '{{count}} d', other: '{{count}} d' },
    } } } } });
    translate.setDefaultLang('ar');
  });

  it('Arabic: one, two, few (3–10) and many (11+) for minutes, hours and days', () => {
    translate.use('ar');
    expect(rideSupportAge(translate, before(0), now)).toBe('دقيقة');
    expect(rideSupportAge(translate, before(2), now)).toBe('دقيقتين');
    expect(rideSupportAge(translate, before(5), now)).toBe('5 دقائق');
    expect(rideSupportAge(translate, before(11), now)).toBe('11 دقيقة');
    expect(rideSupportAge(translate, before(60), now)).toBe('ساعة');
    expect(rideSupportAge(translate, before(120), now)).toBe('ساعتين');
    expect(rideSupportAge(translate, before(6 * 60), now)).toBe('6 ساعات');
    expect(rideSupportAge(translate, before(11 * 60), now)).toBe('11 ساعة');
    expect(rideSupportAge(translate, before(24 * 60), now)).toBe('يوم');
    expect(rideSupportAge(translate, before(2 * 24 * 60), now)).toBe('يومين');
    expect(rideSupportAge(translate, before(3 * 24 * 60), now)).toBe('3 أيام');
    expect(rideSupportAge(translate, before(11 * 24 * 60), now)).toBe('11 يومًا');
    expect(rideSupportAge(translate, before(100 * 24 * 60), now)).toBe('100 يوم');
  });

  it('English keeps its short units, never Arabic', () => {
    translate.use('en');
    expect(rideSupportAge(translate, before(1), now)).toBe('1 min');
    expect(rideSupportAge(translate, before(6 * 60), now)).toBe('6 h');
    expect(rideSupportAge(translate, before(24 * 60), now)).toBe('1 d');
    expect(rideSupportAge(translate, before(3 * 24 * 60), now)).toBe('3 d');
  });

  it('nothing when the time is unknown', () => {
    expect(rideSupportAge(translate, null, now)).toBe('');
    expect(rideSupportAge(translate, 'not a date', now)).toBe('');
  });
});

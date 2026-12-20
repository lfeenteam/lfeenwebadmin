import { TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { daysLeft, riyadhLocalToUtcIso } from 'src/app/pages/dashboards/dashboard3/interfaces/sanction.model';
import { SanctionEndFieldComponent } from './sanction-end-field.component';

describe('SanctionEndFieldComponent quick durations (BUG-4101)', () => {
  let component: SanctionEndFieldComponent;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [TranslateModule.forRoot()] });
    component = TestBed.runInInjectionContext(() => new SanctionEndFieldComponent());
    jasmine.clock().install();
  });

  afterEach(() => jasmine.clock().uninstall());

  /** End of preset `days` in UTC ms, at the mocked "now". */
  function presetEnd(days: number): number {
    return Date.parse(riyadhLocalToUtcIso(component.presetValue(days))!);
  }

  it('never ends later than now + N days, and at most a quarter hour earlier', () => {
    const now = Date.parse('2026-12-14T18:52:00Z'); // 9:52 pm Riyadh
    jasmine.clock().mockDate(new Date(now));
    for (const days of [1, 3, 7, 14, 30]) {
      const end = presetEnd(days);
      expect(end).toBeLessThanOrEqual(now + days * 86_400_000);
      expect(end).toBeGreaterThan(now + days * 86_400_000 - 900_000);
    }
  });

  it('a fresh preset shows exactly the picked number of days left', () => {
    const now = Date.parse('2026-12-14T18:52:00Z');
    jasmine.clock().mockDate(new Date(now));
    for (const days of [1, 3, 7, 14, 30]) {
      const iso = riyadhLocalToUtcIso(component.presetValue(days));
      expect(daysLeft(iso, now)).toBe(days);
    }
  });

  it('keeps the picked chip active within the same quarter hour', () => {
    jasmine.clock().mockDate(new Date('2026-12-14T18:46:00Z'));
    component.preset(3);
    expect(component.isPresetActive(3)).toBeTrue();
    jasmine.clock().mockDate(new Date('2026-12-14T18:59:00Z'));
    expect(component.isPresetActive(3)).toBeTrue();
    expect(component.isPresetActive(1)).toBeFalse();
  });

  it('a time on the quarter hour is used as is', () => {
    jasmine.clock().mockDate(new Date('2026-12-14T19:00:00Z')); // 10:00 pm Riyadh
    expect(component.presetValue(1)).toBe('2026-12-15T22:00');
  });
});

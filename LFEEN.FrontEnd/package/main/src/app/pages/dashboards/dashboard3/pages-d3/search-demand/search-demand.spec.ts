import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import * as TablerIcons from 'angular-tabler-icons/icons';
import { of } from 'rxjs';
import { SearchDemandService } from '../../services/search-demand.service';
import { SearchDemandComponent } from './search-demand.component';
import {
  SearchDemandCity, SearchDemandReport, addDays, availabilityGap, isOutsideCities, lastDays, periodDays, riyadhToday,
} from './search-demand.model';

describe('search-demand model helpers (TAS-2854)', () => {
  it('counts both ends of the period', () => {
    expect(periodDays('2026-11-01', '2026-11-30')).toBe(30);
    expect(periodDays('2026-11-30', '2026-11-30')).toBe(1);
    expect(periodDays('2025-12-31', '2026-12-31')).toBe(366);
  });

  it('builds the last N days ending today, both included', () => {
    expect(lastDays(30, '2026-12-02')).toEqual({ from: '2026-11-03', to: '2026-12-02' });
    expect(lastDays(7, '2026-03-02')).toEqual({ from: '2026-02-24', to: '2026-03-02' });
    expect(periodDays(lastDays(90, '2026-12-02').from, '2026-12-02')).toBe(90);
  });

  it('adds days across months and years', () => {
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  it('reads today in Riyadh, not in the browser zone', () => {
    // 2026-12-01 22:30 UTC = 2026-12-02 01:30 in Riyadh.
    expect(riyadhToday(Date.UTC(2026, 11, 1, 22, 30))).toBe('2026-12-02');
    // 2026-12-01 20:59 UTC = 23:59 in Riyadh, still the 1st.
    expect(riyadhToday(Date.UTC(2026, 11, 1, 20, 59))).toBe('2026-12-01');
  });

  it('splits zero-result searches between sales and merchants', () => {
    const stats = { searches: 6, zeroResultSearches: 3, noUnitsInAreaSearches: 2, zeroResultShare: 0.5, averageResults: 4.17 };
    expect(availabilityGap(stats)).toBe(1);
    expect(availabilityGap({ ...stats, noUnitsInAreaSearches: 5 })).toBe(0);
  });

  it('treats a null (or 0) cityId as outside Lfeen cities', () => {
    const city = { cityId: null } as SearchDemandCity;
    expect(isOutsideCities(city)).toBeTrue();
    expect(isOutsideCities({ ...city, cityId: 0 })).toBeTrue();
    expect(isOutsideCities({ ...city, cityId: 2 })).toBeFalse();
  });
});

describe('SearchDemandComponent city expand buttons (BUG-4224)', () => {
  let fixture: ComponentFixture<SearchDemandComponent>;

  const stats = { searches: 10, zeroResultSearches: 2, noUnitsInAreaSearches: 1, zeroResultShare: 0.2, averageResults: 3 };
  const city = (cityId: number | null, cityNameAr: string, cityNameEn: string): SearchDemandCity => ({
    ...stats, cityId, cityNameAr, cityNameEn, topCheckInDates: [], topPlaces: [], districts: [],
  });
  const report: SearchDemandReport = {
    from: '2026-11-17', to: '2026-12-16', cityId: null, totals: stats,
    cities: [city(1, 'الرياض', 'Riyadh'), city(2, 'جدة', 'Jeddah'), city(null, '', '')],
  };

  const buttons = (): HTMLButtonElement[] => Array.from(fixture.nativeElement.querySelectorAll('button.sd-chev'));

  beforeEach(() => {
    TestBed.configureTestingModule({
      imports: [SearchDemandComponent, NoopAnimationsModule, TranslateModule.forRoot(), TablerIconsModule.pick(TablerIcons)],
      providers: [{ provide: SearchDemandService, useValue: { getReport: () => of(structuredClone(report)) } }],
    });
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('ar', {
      d3: { searchDemand: { outsideCities: 'خارج مدن لفين', table: { details: 'التفاصيل', detailsAria: 'عرض التفاصيل: {{name}}' } } },
    });
    translate.use('ar');
    fixture = TestBed.createComponent(SearchDemandComponent);
    fixture.detectChanges();
  });

  afterEach(() => fixture?.destroy());

  it('names each button after its city, so no two share a name', () => {
    const labels = buttons().map(b => b.getAttribute('aria-label'));
    expect(labels).toEqual(['عرض التفاصيل: الرياض', 'عرض التفاصيل: جدة', 'عرض التفاصيل: خارج مدن لفين']);
    expect(new Set(labels).size).toBe(labels.length);
  });

  it('keeps the column header as plain "التفاصيل"', () => {
    expect(fixture.nativeElement.querySelector('th.sd-col-chev').textContent.trim()).toBe('التفاصيل');
  });

  it('points a closed button at nothing (its details row is not rendered)', () => {
    const first = buttons()[0];
    expect(first.getAttribute('aria-expanded')).toBe('false');
    expect(first.hasAttribute('aria-controls')).toBeFalse();
    expect(fixture.nativeElement.querySelector('tr.sd-detail')).toBeNull();
  });

  it('links the opened button to the details row it shows, and unlinks on close', () => {
    const riyadh = buttons()[0];
    riyadh.click();
    fixture.detectChanges();

    expect(riyadh.getAttribute('aria-expanded')).toBe('true');
    const controls = riyadh.getAttribute('aria-controls');
    expect(controls).toBe('sd-detail-city-1');
    const row = fixture.nativeElement.querySelector(`#${controls}`) as HTMLElement;
    expect(row).not.toBeNull();
    expect(row.classList).toContain('sd-detail');
    // The details row sits right after Riyadh's row.
    expect(riyadh.closest('tr')!.nextElementSibling).toBe(row);
    // The others stay closed.
    expect(buttons()[1].hasAttribute('aria-controls')).toBeFalse();

    riyadh.click();
    fixture.detectChanges();
    expect(riyadh.getAttribute('aria-expanded')).toBe('false');
    expect(riyadh.hasAttribute('aria-controls')).toBeFalse();
    expect(fixture.nativeElement.querySelector('tr.sd-detail')).toBeNull();
  });

  it('gives every open row a unique id, the outside row included', () => {
    buttons().forEach(b => b.click());
    fixture.detectChanges();
    const ids = Array.from(fixture.nativeElement.querySelectorAll('tr.sd-detail')).map((r: any) => r.id);
    expect(ids).toEqual(['sd-detail-city-1', 'sd-detail-city-2', 'sd-detail-outside']);
    buttons().forEach((b, i) => expect(b.getAttribute('aria-controls')).toBe(ids[i]));
  });
});

describe('SearchDemandService', () => {
  let service: SearchDemandService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(SearchDemandService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('sends no period when none is chosen (the API picks the last 30 days)', () => {
    service.getReport({ from: null, to: null }).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/admin/search-demand'));
    expect(req.request.method).toBe('GET');
    expect(req.request.params.keys()).toEqual([]);
    req.flush({});
  });

  it('sends from / to as plain days and keeps cityId=0', () => {
    service.getReport({ from: '2026-11-01', to: '2026-11-30', cityId: 0 }).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/admin/search-demand'));
    expect(req.request.params.get('from')).toBe('2026-11-01');
    expect(req.request.params.get('to')).toBe('2026-11-30');
    expect(req.request.params.get('cityId')).toBe('0');
    req.flush({});
  });
});

import { ComponentFixture, DeferBlockBehavior, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconCheck, IconChevronDown, IconMapPin, IconSearch } from 'angular-tabler-icons/icons';
import { Observable, Subject, of, throwError } from 'rxjs';

import { ForecastComponent, formatShare, niceAxisMax } from './forecast.component';
import { DashboardService } from '../../../pages/dashboards/dashboard3/services/dashboard.service';
import { LoginService } from '../../../pages/dashboards/dashboard3/services/login/login.service';
import { ThemeService } from '../../../services/theme.service';
import { DashboardForecast } from '../../../pages/dashboards/dashboard3/pages-d3/ceo-page/interfaces/dashboard.model';

const DATA: DashboardForecast = {
  asOfUtc: '2026-12-09T08:00:00Z',
  horizonDays: 90,
  cities: [
    {
      city: 'riyadh', cityAr: 'الرياض', cityEn: 'Riyadh', availableUnits: 30, accountCount: 9, hasEnoughData: true,
      weeks: [{
        periodStart: '2026-12-10', periodEnd: '2026-12-16', availableUnitNights: 210, confirmedOccupiedUnitNights: 63,
        confirmedOccupancyPercent: 30, forecastLowPercent: 40, forecastMidPercent: 48, forecastHighPercent: 55,
        historicalAverageOccupancyPercent: 62, tier: 'OwnHistory',
      }],
    },
    {
      city: 'jeddah', cityAr: 'جدة', cityEn: 'Jeddah', availableUnits: 10, accountCount: 3, hasEnoughData: false,
      weeks: [{
        periodStart: '2026-12-10', periodEnd: '2026-12-16', availableUnitNights: 70, confirmedOccupiedUnitNights: 7,
        confirmedOccupancyPercent: 10, forecastLowPercent: 10, forecastMidPercent: 10, forecastHighPercent: 10,
        historicalAverageOccupancyPercent: null, tier: 'RunRate',
      }],
    },
  ],
  opportunities: [{
    city: 'riyadh', cityAr: 'الرياض', cityEn: 'Riyadh', periodStart: '2026-12-10', periodEnd: '2026-12-16',
    forecastMidPercent: 48, historicalAverageOccupancyPercent: 62, gapPercent: 14,
  }],
};

describe('forecast chart helpers', () => {
  it('scales the y axis to the data with four even steps (a 5% platform is not flattened)', () => {
    expect(niceAxisMax(4.9)).toBe(8);   // 0·2·4·6·8
    expect(niceAxisMax(0)).toBe(1);     // nothing booked yet: still a readable axis
    expect(niceAxisMax(62)).toBe(80);
    expect(niceAxisMax(97)).toBe(100);  // never above 100%
  });

  it('a share that rounds to 0.0% but is not zero reads "<0.1%"', () => {
    expect(formatShare(0.014, 'en')).toBe('<0.1%');
    expect(formatShare(0, 'en')).toBe('0.0%');
    expect(formatShare(4.5, 'en')).toBe('4.5%');
  });
});

describe('ForecastComponent (TAS-3223)', () => {
  let fixture: ComponentFixture<ForecastComponent>;
  let getForecast: jasmine.Spy<(days?: number, city?: string) => Observable<DashboardForecast>>;
  const permissions = signal<string[]>([]);

  function setup(response: () => Observable<DashboardForecast>, perms: string[] = ['Dashboard.View', 'Dashboard.ViewBookings']) {
    permissions.set(perms);
    getForecast = jasmine.createSpy('getForecast').and.callFake(response);
    TestBed.configureTestingModule({
      imports: [
        ForecastComponent,
        TranslateModule.forRoot(),
        TablerIconsModule.pick({ IconMapPin, IconChevronDown, IconSearch, IconCheck }),
      ],
      // The chart is created on viewport; tests check the card around it, not ApexCharts.
      deferBlockBehavior: DeferBlockBehavior.Manual,
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: DashboardService, useValue: { getForecast } },
        { provide: LoginService, useValue: { permissions, sidebar: signal([]) } },
        { provide: ThemeService, useValue: { resolved: signal('light'), color: () => '#000000' } },
      ],
    });
    fixture = TestBed.createComponent(ForecastComponent);
    cd();
  }

  /** Twice: the panel's effect fetches during the first pass, the template follows. */
  function cd() {
    fixture.detectChanges();
    fixture.detectChanges();
  }

  const el = () => fixture.nativeElement as HTMLElement;
  const q = (sel: string) => el().querySelector(sel);
  const qa = (sel: string) => Array.from(el().querySelectorAll(sel));

  it('asks once for the next 90 days of every city', () => {
    setup(() => of(DATA));
    expect(getForecast).toHaveBeenCalledOnceWith(90);
  });

  it('shows the loading skeleton until the answer arrives', () => {
    const pending = new Subject<DashboardForecast>();
    setup(() => pending);
    expect(q('.d3-skeleton')).not.toBeNull();
    expect(q('section')?.getAttribute('aria-busy')).toBe('true');
    pending.next(DATA);
    cd();
    expect(q('.d3-skeleton')).toBeNull();
  });

  it('on failure shows the error with a retry that asks again', () => {
    let calls = 0;
    setup(() => (++calls === 1 ? throwError(() => new HttpErrorResponse({ status: 400 })) : of(DATA)));
    expect(q('[role=alert]')).not.toBeNull();
    (q('[data-role=retry]') as HTMLButtonElement).click();
    cd();
    expect(calls).toBe(2);
    expect(q('[role=alert]')).toBeNull();
    expect(q('[data-role=range]')).not.toBeNull();
  });

  it('retries a 502 by itself before showing the error (like every CEO card)', fakeAsync(() => {
    let calls = 0;
    setup(() => (++calls < 3 ? throwError(() => new HttpErrorResponse({ status: 502 })) : of(DATA)));
    tick(1000);
    tick(2000);
    cd();
    expect(calls).toBe(3);
    expect(q('[role=alert]')).toBeNull();
  }));

  it('an empty answer shows "not enough data" instead of a flat chart', () => {
    setup(() => of({ ...DATA, cities: [], opportunities: [] }));
    expect(q('[data-role=no-data]')).not.toBeNull();
    expect(q('[data-role=range]')).toBeNull();
  });

  /** The city menu lives in the CDK overlay, outside the component. */
  const options = () => Array.from(document.querySelectorAll('[data-role=city-option]')) as HTMLButtonElement[];
  const openCityMenu = () => {
    (q('[data-role=city-filter]') as HTMLButtonElement).click();
    cd();
  };

  it('"All cities" follows a language switch without a reload (BUG-4155)', () => {
    setup(() => of(DATA));
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('ar', { d3: { forecast: { allCities: 'جميع المدن', cityFilter: 'المدينة' } } });
    translate.setTranslation('en', { d3: { forecast: { allCities: 'All cities', cityFilter: 'City' } } });
    const filter = () => q('[data-role=city-filter]')!;

    translate.use('en');
    cd();
    expect(filter().textContent).toContain('All cities');
    expect(filter().getAttribute('aria-label')).toBe('City: All cities');

    translate.use('ar');
    cd();
    expect(filter().textContent).toContain('جميع المدن');
    expect(filter().getAttribute('aria-label')).toBe('المدينة: جميع المدن');
    expect(getForecast).toHaveBeenCalledTimes(1); // labels only: no new request
  });

  it('filters by city locally, without another request', () => {
    setup(() => of(DATA));
    openCityMenu();
    expect(options().map((o) => o.textContent?.trim())).toEqual(['d3.forecast.allCities', 'الرياض', 'جدة']);
    options()[2].click();
    cd();
    expect(q('[data-role=city-filter]')?.textContent).toContain('جدة');
    expect(getForecast).toHaveBeenCalledTimes(1);
    // Jeddah has no forecast curve: confirmed only, with the note, and no opportunity.
    expect(q('[data-role=not-enough]')).not.toBeNull();
    expect(q('[data-role=range]')).toBeNull();
    expect(qa('[data-role=opportunity]').length).toBe(0);
    expect(q('[data-role=no-opportunities]')).not.toBeNull();
  });

  it('the city menu gets a search box from 7 cities on, matching Arabic or English names', () => {
    const many: DashboardForecast = {
      ...DATA,
      cities: ['أبها', 'تبوك', 'حائل', 'جازان', 'نجران', 'الباحة', 'الطائف'].map((ar, i) => ({
        ...DATA.cities[0], city: ar, cityAr: ar, cityEn: ['Abha', 'Tabuk', 'Hail', 'Jazan', 'Najran', 'Al Bahah', 'Taif'][i],
      })),
    };
    setup(() => of(many));
    openCityMenu();
    const search = document.querySelector('[data-role=city-search]') as HTMLInputElement;
    expect(search).not.toBeNull();
    search.value = 'taif';
    search.dispatchEvent(new Event('input'));
    cd();
    expect(options().map((o) => o.textContent?.trim())).toEqual(['الطائف']);
    search.value = 'zzz';
    search.dispatchEvent(new Event('input'));
    cd();
    expect(options().length).toBe(0);
  });

  describe('city search by keyboard (review 09/12)', () => {
    const many: DashboardForecast = {
      ...DATA,
      cities: ['أبها', 'تبوك', 'حائل', 'جازان', 'نجران', 'الباحة', 'الطائف'].map((ar, i) => ({
        ...DATA.cities[0], city: ar, cityAr: ar, cityEn: ['Abha', 'Tabuk', 'Hail', 'Jazan', 'Najran', 'Al Bahah', 'Taif'][i],
      })),
    };
    const search = () => document.querySelector('[data-role=city-search]') as HTMLInputElement;
    const key = (target: Element, k: string) =>
      target.dispatchEvent(new KeyboardEvent('keydown', { key: k, bubbles: true, cancelable: true }));
    const type = (value: string) => {
      search().value = value;
      search().dispatchEvent(new Event('input'));
      cd();
    };

    it('the search box takes focus as soon as the menu opens', fakeAsync(() => {
      setup(() => of(many));
      openCityMenu();
      tick();
      expect(document.activeElement).toBe(search());
    }));

    it('Enter in the box picks the first match and closes the menu', fakeAsync(() => {
      setup(() => of(many));
      openCityMenu();
      tick();
      type('تب');
      key(search(), 'Enter');
      cd();
      tick(500);
      cd();
      expect(q('[data-role=city-filter]')?.textContent).toContain('تبوك');
      expect(options().length).toBe(0);
    }));

    it('ArrowDown moves from the box to the first result, ArrowUp comes back', fakeAsync(() => {
      setup(() => of(many));
      openCityMenu();
      tick();
      type('تب');
      key(search(), 'ArrowDown');
      cd();
      expect(document.activeElement).toBe(options()[0]);
      key(options()[0], 'ArrowUp');
      cd();
      expect(document.activeElement).toBe(search());
    }));

    it('letters typed in the box stay in the box (no mat-menu type-ahead)', fakeAsync(() => {
      setup(() => of(many));
      openCityMenu();
      tick();
      const e = new KeyboardEvent('keydown', { key: 'a', bubbles: true, cancelable: true });
      const stop = spyOn(e, 'stopPropagation').and.callThrough();
      search().dispatchEvent(e);
      expect(stop).toHaveBeenCalled();
      expect(document.activeElement).toBe(search());
    }));
  });

  it('the screen-reader table sits in a 1px sr-only box, so it never widens the page (390px review)', () => {
    setup(() => of(DATA));
    fixture.nativeElement.style.width = '390px';
    document.body.appendChild(fixture.nativeElement);
    cd();
    const box = q('[data-role=sr-table]') as HTMLElement;
    expect(box.querySelector('table')).not.toBeNull();
    expect(box.getBoundingClientRect().width).toBeLessThanOrEqual(1);
    expect(q('table.d3-sr-only')).toBeNull();
    fixture.nativeElement.remove();
  });

  it('the gap badge never shows a double minus, whatever sign the API uses', () => {
    setup(() => of(DATA));
    const c = fixture.componentInstance;
    expect(c.points(14)).toBe(c.points(-14));
    expect(c.points(-14)).not.toContain('-');
  });

  it('every stat tile group holds only dt/dd (axe definition-list)', () => {
    setup(() => of(DATA));
    const groups = qa('dl.d3-forecast-tiles > div');
    expect(groups.length).toBe(3);
    for (const g of groups) {
      expect(Array.from(g.children).map((c) => c.tagName)).toEqual(['DT', 'DD']);
    }
  });

  it('shows the booked nights beside a share that rounds to zero', () => {
    setup(() => of(DATA));
    expect(q('[data-role=confirmed-nights]')?.textContent).toContain('d3.forecast.confirmedNights');
  });

  it('lists the opportunities, without the offer shortcut for an admin who cannot create offers', () => {
    setup(() => of(DATA));
    expect(qa('[data-role=opportunity]').length).toBe(1);
    expect(q('[data-role=create-offer]')).toBeNull();
  });

  it('links an opportunity to "create platform offer" with its stay period', () => {
    setup(() => of(DATA), ['Dashboard.View', 'Dashboard.ViewBookings', 'PlatformOffers.View', 'PlatformOffers.Create']);
    const link = q('[data-role=create-offer]') as HTMLAnchorElement;
    expect(link).not.toBeNull();
    const href = decodeURIComponent(link.getAttribute('href') ?? '');
    expect(href).toContain('/ar/d3/platform-offers/create?');
    expect(href).toContain('stayStart=2026-12-10');
    expect(href).toContain('stayEnd=2026-12-16');
    expect(href).toContain('from=forecast');
  });

  it('a view-only offers admin gets no shortcut (the form would refuse to save)', () => {
    setup(() => of(DATA), ['Dashboard.View', 'Dashboard.ViewBookings', 'PlatformOffers.View']);
    expect(q('[data-role=create-offer]')).toBeNull();
  });

  it('an offers admin without PlatformOffers.Create gets no shortcut (BUG-4090)', () => {
    setup(() => of(DATA), ['Dashboard.View', 'Dashboard.ViewBookings', 'PlatformOffers.View', 'PlatformOffers.Activate', 'PlatformOffers.Update']);
    expect(q('[data-role=create-offer]')).toBeNull();
  });

  describe('a week with no historical average (BUG-3983)', () => {
    const pickJeddah = () => {
      openCityMenu();
      options()[2].click();
      cd();
    };
    const historyCells = () => qa('[data-role=sr-table] tbody tr td:last-child').map((td) => td.textContent?.trim());
    const tooltipOf = (i: number): string =>
      (fixture.componentInstance.chartOptions().tooltip as { custom: (a: { dataPointIndex: number }) => string })
        .custom({ dataPointIndex: i });

    it('says why instead of a bare "—" in the table, the tooltip, the tile and a note', () => {
      setup(() => of(DATA));
      pickJeddah(); // Jeddah's only week has historicalAverageOccupancyPercent: null
      expect(historyCells()).toEqual(['d3.forecast.noHistory']);
      expect(tooltipOf(0)).toContain('d3.forecast.noHistory');
      expect(tooltipOf(0)).toContain('is-muted');
      expect(q('[data-role=no-history-tile]')?.textContent).toContain('d3.forecast.noHistory');
      expect(q('[data-role=no-history]')?.textContent).toContain('d3.forecast.noHistoryNote');
    });

    it('a week with an average keeps its figure and shows no note', () => {
      setup(() => of(DATA));
      // All cities: Riyadh's 62% carries the pooled week, so nothing is missing.
      expect(historyCells()[0]).not.toContain('d3.forecast.noHistory');
      expect(historyCells()[0]).toContain('62');
      expect(tooltipOf(0)).not.toContain('d3.forecast.noHistory');
      expect(q('[data-role=no-history]')).toBeNull();
      expect(q('[data-role=no-history-tile]')).toBeNull();
    });

    it('only the weeks without history get the text when the horizon mixes both', () => {
      const mixed: DashboardForecast = {
        ...DATA,
        cities: [{
          ...DATA.cities[0],
          weeks: [
            DATA.cities[0].weeks[0],
            { ...DATA.cities[0].weeks[0], periodStart: '2027-02-14', periodEnd: '2027-02-20', historicalAverageOccupancyPercent: null },
          ],
        }],
      };
      setup(() => of(mixed));
      const cells = historyCells();
      expect(cells[0]).toContain('62');
      expect(cells[1]).toBe('d3.forecast.noHistory');
      expect(q('[data-role=no-history]')).not.toBeNull();
      // The tile still has a figure (from the weeks that do have history).
      expect(q('[data-role=no-history-tile]')).toBeNull();
    });
  });

  it('shows no figure of a single host: only city/platform totals', () => {
    setup(() => of(DATA));
    const text = el().textContent ?? '';
    // Only aggregate fields exist in the contract; make sure the footer speaks of totals.
    expect(text).toContain('d3.forecast.pooledAll');
    expect(text).toContain('d3.forecast.difference');
  });
});

import { signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Observable, of, throwError } from 'rxjs';
import { CoreService } from 'src/app/services/core.service';
import { BuildingReviewService } from '../../services/building-review.service';
import { AllBuildsComponent } from './all-builds.component';

/**
 * BUG-4515: after ar → en from the header (no reload), the "All cities" / "All types" menus on
 * the buildings page kept the API's Arabic names until a reload. They are now fetched again on
 * a language switch — with the new Accept-Language — and each one on its own.
 */
describe('Buildings filter menus follow a language switch (BUG-4515)', () => {
  let fixture: ComponentFixture<AllBuildsComponent>;
  let c: AllBuildsComponent;
  let translate: TranslateService;
  let core: CoreService;
  let service: any;
  /** The language AuthInterceptor would have sent (CoreService) for each request. */
  let sentLangs: string[];
  let failCities: boolean;
  let failTypes: boolean;

  const CITIES: Record<string, string[]> = { ar: ['أبها', 'الرياض'], en: ['Abha', 'Riyadh'] };
  const TYPES: Record<string, string> = { ar: 'شقة', en: 'Apartment' };

  /** What the header does: translate.use() first, CoreService right after. */
  const switchFromHeader = (lang: string) => {
    translate.use(lang);
    core.setOptions({ language: lang, dir: lang === 'ar' ? 'rtl' : 'ltr' });
  };

  const labels = (id: string) => c.menuItems(id).filter(i => i.value !== 'all').map(i => c.optionLabel(id, i));

  /** Start the page; `city` is what the service kept from an earlier visit. */
  const open = (city = '') => {
    service.city.set(city);
    fixture = TestBed.createComponent(AllBuildsComponent);
    c = fixture.componentInstance;
    fixture.detectChanges();
  };

  beforeEach(() => {
    sentLangs = [];
    failCities = false;
    failTypes = false;
    const answer = <T>(fail: boolean, value: () => T): Observable<T> => {
      sentLangs.push(core.getLanguage());
      return fail ? throwError(() => ({ status: 500 })) : of(value());
    };
    service = {
      activeTab: signal('published'),
      searchQuery: signal(''),
      city: signal(''),
      propertyTypeId: signal(''),
      sortOrder: signal('newest'),
      buildings: signal([]),
      isLoading: signal(false),
      loadFailed: signal(false),
      loadForbidden: signal(false),
      totalPages: signal(1),
      totalCount: signal(0),
      currentPage: signal(1),
      propertyStats: signal(null),
      reload: jasmine.createSpy('reload'),
      goToPage: jasmine.createSpy('goToPage'),
      setTab: jasmine.createSpy('setTab'),
      setSearch: jasmine.createSpy('setSearch'),
      setFilters: jasmine.createSpy('setFilters'),
      getCities: jasmine.createSpy('getCities').and.callFake(() => answer(failCities, () => CITIES[core.getLanguage()])),
      getPropertyTypes: jasmine.createSpy('getPropertyTypes').and.callFake(() =>
        answer(failTypes, () => [{ id: 1, name: TYPES[core.getLanguage()] }])),
    };

    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [provideRouter([]), { provide: BuildingReviewService, useValue: service }],
    });
    // Only the data flow is under test: no template.
    TestBed.overrideComponent(AllBuildsComponent, { set: { template: '', imports: [] } });

    translate = TestBed.inject(TranslateService);
    core = TestBed.inject(CoreService);
    core.setOptions({ language: 'ar', dir: 'rtl' });
    translate.use('ar');
  });

  afterEach(() => fixture?.destroy());

  it('cities and types are fetched again in the new language', fakeAsync(() => {
    open();
    expect(labels('city')).toEqual(['أبها', 'الرياض']);
    expect(labels('type')).toEqual(['شقة']);

    switchFromHeader('en');
    tick(0);

    expect(service.getCities).toHaveBeenCalledTimes(2);
    expect(service.getPropertyTypes).toHaveBeenCalledTimes(2);
    // Never re-asked with the old Accept-Language.
    expect(sentLangs).toEqual(['ar', 'ar', 'en', 'en']);
    expect(labels('city')).toEqual(['Abha', 'Riyadh']);
    expect(labels('type')).toEqual(['Apartment']);
    // The buildings list itself is not touched by the switch.
    expect(service.reload).toHaveBeenCalledTimes(1);
    expect(service.setFilters).not.toHaveBeenCalled();
  }));

  it('no refetch when the language did not change', fakeAsync(() => {
    open();
    translate.onLangChange.emit({ lang: 'ar', translations: {} });
    tick(0);
    expect(service.getCities).toHaveBeenCalledTimes(1);
    expect(service.getPropertyTypes).toHaveBeenCalledTimes(1);
  }));

  it('a picked type stays picked and shows in the new language', fakeAsync(() => {
    open();
    c.setFilter('type', '1');
    expect(c.ddLabel('type')).toBe('شقة');

    switchFromHeader('en');
    tick(0);

    expect(c.filterValue('type')).toBe('1');
    expect(c.ddLabel('type')).toBe('Apartment');
  }));

  it('a picked city keeps filtering and its trigger never falls back to a false "All cities"', fakeAsync(() => {
    open();
    c.setFilter('city', 'الرياض');
    service.setFilters.calls.reset();

    switchFromHeader('en');
    tick(0);

    expect(c.filterValue('city')).toBe('الرياض');
    expect(c.ddLabel('city')).toBe('الرياض');
    expect(c.hasFilters).toBeTrue();
    expect(service.setFilters).not.toHaveBeenCalled(); // the list keeps its filter
    // The English names are all there to pick from.
    expect(labels('city')).toEqual(['الرياض', 'Abha', 'Riyadh']);

    // Picking an English one replaces it.
    c.setFilter('city', 'Riyadh');
    expect(c.ddLabel('city')).toBe('Riyadh');
  }));

  it('a city kept by the service from an earlier visit shows on the trigger', () => {
    switchFromHeader('en');
    open('الرياض');
    expect(c.ddLabel('city')).toBe('الرياض');
    expect(labels('city')).toEqual(['الرياض', 'Abha', 'Riyadh']);
  });

  it('cities failing no longer empties the types menu', () => {
    failCities = true;
    open();
    expect(labels('city')).toEqual([]);
    expect(labels('type')).toEqual(['شقة']);
  });

  it('types failing no longer empties the cities menu', () => {
    failTypes = true;
    open();
    expect(labels('city')).toEqual(['أبها', 'الرياض']);
    expect(labels('type')).toEqual([]);
  });

  it('a failed refetch after the switch keeps the menu it had', fakeAsync(() => {
    open();
    failCities = true;

    switchFromHeader('en');
    tick(0);

    expect(labels('city')).toEqual(['أبها', 'الرياض']);
    expect(labels('type')).toEqual(['Apartment']);
  }));

  it('after the page is closed, a switch fetches nothing', fakeAsync(() => {
    open();
    fixture.destroy();

    switchFromHeader('en');
    tick(0);

    expect(service.getCities).toHaveBeenCalledTimes(1);
    expect(service.getPropertyTypes).toHaveBeenCalledTimes(1);
  }));
});

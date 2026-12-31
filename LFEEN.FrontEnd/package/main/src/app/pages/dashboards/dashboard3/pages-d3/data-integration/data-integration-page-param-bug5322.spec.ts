import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, ParamMap, Router, convertToParamMap, provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BehaviorSubject, of } from 'rxjs';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { CoreService } from 'src/app/services/core.service';
import { DataMigrationRequestsService } from '../../services/data-migration-requests.service';
import { DataImportProfilesService } from '../../services/data-import-profiles.service';
import { lastPageIfBeyond, pageFromQuery } from './data-integration.model';
import { MigrationRequestsComponent } from './migration-requests/migration-requests.component';
import { ImportProfilesComponent } from './import-profiles/import-profiles.component';

// BUG-5322: ?page=1.5 reached the API (400 → «تعذّر الاتصال بالخادم») and ?page=999 showed «لا توجد طلبات»
// although the list had rows, with no pager to return.

describe('pageFromQuery (BUG-5322)', () => {
  it('keeps a whole number ≥ 1', () => {
    expect(pageFromQuery('1')).toBe(1);
    expect(pageFromQuery('7')).toBe(7);
    expect(pageFromQuery('999')).toBe(999);
  });

  it('turns a fraction, zero, negative, text or no value into 1', () => {
    for (const raw of ['1.5', '2.0001', '0', '-1', 'abc', '', ' ', 'Infinity', 'NaN', null]) {
      expect(pageFromQuery(raw)).withContext(String(raw)).toBe(1);
    }
  });
});

describe('lastPageIfBeyond (BUG-5322)', () => {
  const pg = (items: number, totalCount: number, totalPages: number) => ({ items: new Array(items), totalCount, totalPages });

  it('steps back to the last page when an empty page was asked past it', () => {
    expect(lastPageIfBeyond(pg(0, 1, 1), 999)).toBe(1);
    expect(lastPageIfBeyond(pg(0, 45, 3), 9)).toBe(3);
  });

  it('leaves a page with rows, a page in range, and a really empty list', () => {
    expect(lastPageIfBeyond(pg(5, 45, 3), 3)).toBeNull();
    expect(lastPageIfBeyond(pg(0, 0, 1), 4)).toBeNull();
    expect(lastPageIfBeyond(pg(0, 0, 1), 1)).toBeNull();
    expect(lastPageIfBeyond(pg(0, 45, 3), 2)).toBeNull();
  });
});

describe('data integration lists: ?page= from the address (BUG-5322)', () => {
  let query$: BehaviorSubject<ParamMap>;
  let navigate: jasmine.Spy;
  let list: jasmine.Spy;

  const reply = (pageNumber: number, items: number, totalCount: number, pageSize = 20) =>
    of({ items: new Array(items).fill({}), pageNumber, pageSize, totalCount, totalPages: Math.max(1, Math.ceil(totalCount / pageSize)) });

  function setup<T>(component: new (...a: any[]) => T, serviceToken: unknown) {
    query$ = new BehaviorSubject<ParamMap>(convertToParamMap({}));
    list = jasmine.createSpy('list');
    TestBed.configureTestingModule({
      imports: [component, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { queryParamMap: query$ } },
        { provide: serviceToken, useValue: { list } },
        { provide: CoreService, useValue: { getLanguage: () => 'ar' } },
      ],
    });
    navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    return TestBed.createComponent(component).componentInstance as any;
  }

  const cases: [string, any, any][] = [
    ['MigrationRequestsComponent', MigrationRequestsComponent, DataMigrationRequestsService],
    ['ImportProfilesComponent', ImportProfilesComponent, DataImportProfilesService],
  ];

  for (const [name, component, service] of cases) {
    describe(name, () => {
      it('never sends a fraction: ?page=1.5 asks for page 1', () => {
        const cmp = setup(component, service);
        list.and.returnValue(reply(1, 1, 1));
        query$.next(convertToParamMap({ page: '1.5' }));
        cmp.ngOnInit();

        expect(list.calls.mostRecent().args[0].pageNumber).toBe(1);
        expect(cmp.loadError).toBeNull();
        expect(cmp.page.items.length).toBe(1);
      });

      it('?page=999 past the last page goes back to it, replacing the address, without the false empty state', () => {
        const cmp = setup(component, service);
        list.and.returnValue(reply(999, 0, 1));
        query$.next(convertToParamMap({ page: '999' }));
        cmp.ngOnInit();

        expect(list.calls.mostRecent().args[0].pageNumber).toBe(999);
        expect(navigate).toHaveBeenCalledTimes(1);
        const [, extras] = navigate.calls.mostRecent().args;
        expect(extras.queryParams.page).toBeNull(); // page 1 lives without ?page=
        expect(extras.replaceUrl).toBeTrue();
        expect(extras.queryParamsHandling).toBe('merge');
        expect(cmp.page).toBeNull();
        expect(cmp.loading).toBeTrue();

        // The router then publishes the corrected address.
        list.and.returnValue(reply(1, 1, 1));
        query$.next(convertToParamMap({}));
        expect(list.calls.mostRecent().args[0].pageNumber).toBe(1);
        expect(cmp.page.items.length).toBe(1);
        expect(cmp.loading).toBeFalse();
        expect(navigate).toHaveBeenCalledTimes(1);
      });

      it('past the last of several pages lands on the last one (?page=3)', () => {
        const cmp = setup(component, service);
        list.and.returnValue(reply(9, 0, 45));
        query$.next(convertToParamMap({ page: '9' }));
        cmp.ngOnInit();

        expect(navigate.calls.mostRecent().args[1].queryParams.page).toBe(3);
      });

      it('a really empty list keeps its empty state and does not move', () => {
        const cmp = setup(component, service);
        list.and.returnValue(reply(4, 0, 0));
        query$.next(convertToParamMap({ page: '4' }));
        cmp.ngOnInit();

        expect(navigate).not.toHaveBeenCalled();
        expect(cmp.page.items.length).toBe(0);
        expect(cmp.loading).toBeFalse();
      });

      it('paging with the buttons still adds a history entry', () => {
        const cmp = setup(component, service);
        list.and.returnValue(reply(1, 45, 45));
        cmp.ngOnInit();
        cmp.goToPage(2);

        const [, extras] = navigate.calls.mostRecent().args;
        expect(extras.queryParams.page).toBe(2);
        expect(extras.replaceUrl).toBeFalse();
      });
    });
  }
});

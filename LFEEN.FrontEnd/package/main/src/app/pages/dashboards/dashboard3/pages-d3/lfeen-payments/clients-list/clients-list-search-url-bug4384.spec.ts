import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, Router, convertToParamMap, provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { of } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { LfeenPaymentsService } from '../../../services/lfeen-payments.service';
import { LoginService } from '../../../services/login/login.service';
import { CopyService } from '../../../services/copy.service';
import { PayClient } from '../lfeen-payments.model';
import { LpClientsListComponent } from './clients-list.component';

/**
 * BUG-4384: the connected systems' search lives in the URL (?search=) like the other lists,
 * so Back from a system or a reload keeps the search and its results; ?filter= keeps working.
 */
const client = (id: string, name: string, status: 'Active' | 'Suspended' = 'Active') =>
  ({ id, name, clientId: `lfc_${id}`, status, scopes: [], secrets: [] } as unknown as PayClient);

const ROWS = [
  client('1', 'QA TAS one'), client('2', 'QA TAS two'), client('3', 'QA TAS three', 'Suspended'),
  client('4', 'Shop A'), client('5', 'Shop B'), client('6', 'Shop C', 'Suspended'),
];

describe('Connected systems search in the URL (BUG-4384)', () => {
  function render(params: Record<string, string> = {}) {
    TestBed.configureTestingModule({
      imports: [LpClientsListComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { snapshot: { queryParamMap: convertToParamMap(params) } } },
        { provide: LfeenPaymentsService, useValue: { clients: () => of(ROWS), allMerchants: () => of([]) } },
        { provide: LoginService, useValue: { permissions: signal([]) } },
        { provide: CopyService, useValue: { copy: () => true } },
      ],
    });
    const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
    const fixture = TestBed.createComponent(LpClientsListComponent);
    fixture.detectChanges();
    return { fixture, cmp: fixture.componentInstance, navigate };
  }

  const lastParams = (navigate: jasmine.Spy) => navigate.calls.mostRecent().args[1]?.queryParams;

  it('opened with ?search= (Back / reload): the box holds it and only the matches show', () => {
    const { fixture, cmp } = render({ search: 'QA TAS' });
    expect(cmp.search).toBe('QA TAS');
    expect(cmp.visible.length).toBe(3);
    const input = fixture.nativeElement.querySelector('.sl-search input') as HTMLInputElement;
    expect(input.value).toBe('QA TAS');
  });

  it('typing writes ?search= after a pause, with replaceUrl, keeping the filter', fakeAsync(() => {
    const { cmp, navigate } = render({ filter: 'suspended' });
    cmp.onSearch('QA TAS');
    expect(cmp.visible.length).toBe(1); // filters at once
    expect(navigate).not.toHaveBeenCalled();
    tick(300);
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(lastParams(navigate)).toEqual({ filter: 'suspended', search: 'QA TAS' });
    expect(navigate.calls.mostRecent().args[1]?.replaceUrl).toBeTrue();
  }));

  it('clearing the search removes it from the URL', fakeAsync(() => {
    const { cmp, navigate } = render({ search: 'QA TAS' });
    cmp.onSearch('');
    tick(300);
    expect(lastParams(navigate)).toEqual({ filter: null, search: null });
    expect(cmp.visible.length).toBe(6);
  }));

  it('switching the status tab keeps the search in the URL', () => {
    const { cmp, navigate } = render({ search: 'QA TAS' });
    cmp.setFilter('suspended');
    expect(lastParams(navigate)).toEqual({ filter: 'suspended', search: 'QA TAS' });
  });

  it('«Reset filters» clears both, in the list and the URL', fakeAsync(() => {
    const { cmp, navigate } = render({ filter: 'suspended', search: 'zzz' });
    cmp.resetFilters();
    tick(300);
    expect(cmp.search).toBe('');
    expect(cmp.filter).toBe('');
    expect(lastParams(navigate)).toEqual({ filter: null, search: null });
  }));

  it('?filter= alone still works as before', () => {
    const { cmp } = render({ filter: 'suspended' });
    expect(cmp.filter).toBe('suspended');
    expect(cmp.search).toBe('');
    expect(cmp.visible.length).toBe(2);
  });
});

import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { ToastrService } from 'ngx-toastr';
import { TranslateService } from '@ngx-translate/core';
import { CoreService } from 'src/app/services/core.service';
import { OperationAuditsService, parseCatalogGroups } from './operation-audits.service';
import { AdminOperationAuditList } from '../interfaces/operation-audit.model';

describe('OperationAuditsService (BUG-3700: long search, stale rows after 400)', () => {
  let service: OperationAuditsService;
  let http: HttpTestingController;
  let toastr: jasmine.SpyObj<ToastrService>;

  const page: AdminOperationAuditList = {
    items: [{ id: 'a1' } as AdminOperationAuditList['items'][number]],
    totalCount: 937,
    page: 1,
    pageSize: 10,
    totalPages: 94,
    summary: {
      totalOperations: 937,
      successfulOperations: 283,
      failedOperations: 327,
      userErrorOperations: 327,
      deniedOperations: 0
    }
  };

  const auditReq = (): TestRequest =>
    http.expectOne(r => r.url.includes('/api/operation-audits') && !r.url.includes('/catalog'));
  const catalogReq = (): TestRequest => http.expectOne(r => r.url.endsWith('/api/operation-audits/catalog'));

  beforeEach(() => {
    toastr = jasmine.createSpyObj<ToastrService>('ToastrService', ['error']);
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        OperationAuditsService,
        { provide: CoreService, useValue: { getOptionsSignal: () => signal({ language: 'ar' }) } },
        { provide: ToastrService, useValue: toastr },
        { provide: TranslateService, useValue: { instant: (k: string) => k } }
      ]
    });
    service = TestBed.inject(OperationAuditsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  /** Opens the tab and answers the first list request with `page` (and the catalog with 404). */
  function loadFirstPage(): void {
    service.activate();
    TestBed.flushEffects();
    auditReq().flush(page);
    catalogReq().flush(null, { status: 404, statusText: 'Not Found' });
  }

  it('never sends a search longer than 100 characters', fakeAsync(() => {
    loadFirstPage();

    service.setSearch('ب'.repeat(150));
    tick(400);
    TestBed.flushEffects();

    const req = auditReq();
    const sent = new URL(req.request.url, 'http://x').searchParams.get('search');
    expect(sent?.length).toBe(100);
    req.flush(page);
  }));

  it('drops the previous rows and counts when the list is rejected with 400', fakeAsync(() => {
    loadFirstPage();
    expect(service.items().length).toBe(1);
    expect(service.stats()?.total).toBe(937);

    service.setStatus('Bogus');
    TestBed.flushEffects();
    auditReq().flush(
      { success: false, errorCode: 'LIST_STATUS_INVALID', message: 'حالة السجل غير صحيحة.' },
      { status: 400, statusText: 'Bad Request' }
    );

    expect(service.items()).toEqual([]);
    expect(service.totalCount()).toBe(0);
    // Unknown, not zero: the stat cards render "—".
    expect(service.stats()?.total).toBeUndefined();
    expect(service.stats()?.succeeded).toBeUndefined();
    // The table stays mounted (empty state), not swapped for the first-load skeleton.
    expect(service.hasLoadedOnce()).toBeTrue();
    expect(service.loadFailed()).toBeFalse();
    expect(toastr.error).toHaveBeenCalledWith('حالة السجل غير صحيحة.');
  }));

  it('falls back to the generic message when a 400 has no message', fakeAsync(() => {
    loadFirstPage();

    service.setStatus('Bogus');
    TestBed.flushEffects();
    auditReq().flush(null, { status: 400, statusText: 'Bad Request' });

    expect(toastr.error).toHaveBeenCalledWith('d3.toast.errorOp');
  }));

  it('shows real rows again once a valid filter follows the 400', fakeAsync(() => {
    loadFirstPage();

    service.setStatus('Bogus');
    TestBed.flushEffects();
    auditReq().flush({ message: 'x' }, { status: 400, statusText: 'Bad Request' });

    service.setStatus('');
    TestBed.flushEffects();
    auditReq().flush(page);

    expect(service.items().length).toBe(1);
    expect(service.stats()?.total).toBe(937);
  }));

  it('keeps the current rows on a server error (only the retry bar appears)', fakeAsync(() => {
    loadFirstPage();

    service.reload();
    auditReq().flush(null, { status: 500, statusText: 'Server Error' });

    expect(service.items().length).toBe(1);
    expect(service.loadFailed()).toBeTrue();
    expect(toastr.error).not.toHaveBeenCalled();
  }));
});

describe('OperationAuditsService catalog (BUG-3701: action filter from the API)', () => {
  let service: OperationAuditsService;
  let http: HttpTestingController;
  const language = signal('ar');

  const catalogReq = (): TestRequest => http.expectOne(r => r.url.endsWith('/api/operation-audits/catalog'));
  const listReq = (): TestRequest =>
    http.expectOne(r => r.url.includes('/api/operation-audits') && !r.url.includes('/catalog'));

  beforeEach(() => {
    language.set('ar');
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(),
        provideHttpClientTesting(),
        OperationAuditsService,
        { provide: CoreService, useValue: { getOptionsSignal: () => computed(() => ({ language: language() })) } },
        { provide: ToastrService, useValue: jasmine.createSpyObj<ToastrService>('ToastrService', ['error']) },
        { provide: TranslateService, useValue: { instant: (k: string) => k } }
      ]
    });
    service = TestBed.inject(OperationAuditsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  function open(): void {
    service.activate();
    TestBed.flushEffects();
    listReq().flush({ items: [], totalCount: 0, page: 1, pageSize: 10, totalPages: 1 });
  }

  it('does not request the catalog before the logs tab is opened', () => {
    TestBed.flushEffects();
    http.expectNone(r => r.url.includes('/catalog'));
    expect(service.catalogGroups()).toBeNull();
  });

  it('builds the filter groups from the catalog with their localized names', () => {
    open();
    catalogReq().flush({
      groups: [
        {
          key: 'roles',
          name: 'الأدوار والصلاحيات',
          actions: [
            { code: 'RoleCreated', name: 'إنشاء دور' },
            { code: 'RolePermissionAssigned', name: 'تعديل صلاحيات دور' }
          ]
        },
        { key: 'esim', name: 'eSIM', actions: [{ code: 'EsimOrderRefunded', name: 'استرداد طلب eSIM' }] }
      ]
    });

    const groups = service.catalogGroups();
    expect(groups?.map(g => g.key)).toEqual(['roles', 'esim']);
    expect(groups?.[0].name).toBe('الأدوار والصلاحيات');
    expect(groups?.[0].codes).toEqual(['RoleCreated', 'RolePermissionAssigned']);
    expect(groups?.[0].codeNames?.['RolePermissionAssigned']).toBe('تعديل صلاحيات دور');
  });

  it('names the groups from the bilingual API body in the current language', () => {
    open();
    catalogReq().flush({
      actionGroups: [
        {
          group: 'roles',
          nameAr: 'الأدوار والصلاحيات',
          nameEn: 'Roles & permissions',
          actions: [{ actionCode: 'RoleCreated', textAr: 'إنشاء دور', textEn: 'Created a role' }]
        }
      ]
    });
    expect(service.catalogGroups()?.[0].name).toBe('الأدوار والصلاحيات');
    expect(service.catalogGroups()?.[0].codeNames?.['RoleCreated']).toBe('إنشاء دور');
  });

  it('keeps the built-in groups (null) when the catalog fails', () => {
    open();
    catalogReq().flush(null, { status: 500, statusText: 'Server Error' });
    expect(service.catalogGroups()).toBeNull();
  });

  it('re-reads the catalog when the language changes', () => {
    open();
    catalogReq().flush({ groups: [{ key: 'roles', name: 'الأدوار', actions: [{ code: 'RoleCreated', name: 'إنشاء دور' }] }] });

    language.set('en');
    TestBed.flushEffects();
    listReq().flush({ items: [], totalCount: 0, page: 1, pageSize: 10, totalPages: 1 });
    catalogReq().flush({ groups: [{ key: 'roles', name: 'Roles', actions: [{ code: 'RoleCreated', name: 'Role created' }] }] });

    expect(service.catalogGroups()?.[0].name).toBe('Roles');
    expect(service.catalogGroups()?.[0].codeNames?.['RoleCreated']).toBe('Role created');
  });
});

describe('parseCatalogGroups (BUG-3701)', () => {
  // Shape GET operation-audits/catalog returns on test (develop 581dfc2).
  const apiBody = {
    actionGroups: [
      {
        group: 'roles',
        nameAr: 'الأدوار والصلاحيات',
        nameEn: 'Roles & permissions',
        actions: [
          { actionCode: 'PermissionCreated', textAr: 'إنشاء صلاحية', textEn: 'Created a permission', group: 'roles' },
          { actionCode: 'RolePermissionAssigned', textAr: 'تعديل صلاحيات دور', textEn: 'Assigned role permissions', group: 'roles' }
        ]
      },
      {
        group: 'esim',
        nameAr: 'eSIM',
        nameEn: 'eSIM',
        actions: [{ actionCode: 'EsimOrderRefunded', textAr: 'استرداد طلب eSIM', textEn: 'Refunded an eSIM order', group: 'esim' }]
      }
    ]
  };

  it('reads the API body with Arabic names in /ar', () => {
    const groups = parseCatalogGroups(apiBody, 'ar');
    expect(groups?.map(g => g.key)).toEqual(['roles', 'esim']);
    expect(groups?.[0].name).toBe('الأدوار والصلاحيات');
    expect(groups?.[0].codes).toEqual(['PermissionCreated', 'RolePermissionAssigned']);
    expect(groups?.[0].codeNames?.['RolePermissionAssigned']).toBe('تعديل صلاحيات دور');
  });

  it('reads the API body with English names in /en', () => {
    const groups = parseCatalogGroups(apiBody, 'en');
    expect(groups?.[0].name).toBe('Roles & permissions');
    expect(groups?.[0].codeNames?.['PermissionCreated']).toBe('Created a permission');
  });

  it('falls back to the other language when one name is missing', () => {
    const groups = parseCatalogGroups(
      { actionGroups: [{ group: 'roles', nameEn: 'Roles', actions: [{ actionCode: 'RoleCreated', textEn: 'Created a role' }] }] },
      'ar'
    );
    expect(groups?.[0].name).toBe('Roles');
    expect(groups?.[0].codeNames?.['RoleCreated']).toBe('Created a role');
  });

  it('accepts the body wrapped in data and plain string codes', () => {
    const groups = parseCatalogGroups({ data: { groups: [{ key: 'roles', codes: ['RoleCreated', 'RoleDeleted'] }] } });
    expect(groups).toEqual([{ key: 'roles', codes: ['RoleCreated', 'RoleDeleted'], codeNames: {} }]);
  });

  it('keeps each code in one group only and skips empty groups', () => {
    const groups = parseCatalogGroups([
      { key: 'a', actions: [{ code: 'X' }] },
      { key: 'b', actions: [{ code: 'X' }] },
      { key: 'c', actions: [] }
    ]);
    expect(groups?.map(g => g.key)).toEqual(['a']);
  });

  it('returns null for an unusable body', () => {
    expect(parseCatalogGroups(null)).toBeNull();
    expect(parseCatalogGroups({})).toBeNull();
    expect(parseCatalogGroups({ groups: [] })).toBeNull();
  });
});

import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, TestRequest, provideHttpClientTesting } from '@angular/common/http/testing';
import { ToastrService } from 'ngx-toastr';
import { TranslateService } from '@ngx-translate/core';
import { CoreService } from 'src/app/services/core.service';
import { OperationAuditsService } from './operation-audits.service';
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

  const auditReq = (): TestRequest => http.expectOne(r => r.url.includes('/api/operation-audits'));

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

  /** Opens the tab and answers the first list request with `page`. */
  function loadFirstPage(): void {
    service.activate();
    TestBed.flushEffects();
    auditReq().flush(page);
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

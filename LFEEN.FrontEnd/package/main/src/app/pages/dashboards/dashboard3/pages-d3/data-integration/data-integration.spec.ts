import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TranslateService } from '@ngx-translate/core';
import { environment } from 'src/environments/environment';
import { PAGE_ACCESS, canAccessPage } from 'src/app/guards/page-access';
import { PAGE_FLAGS } from 'src/app/config/page-flags';
import { DataMigrationRequestsService, fileNameOf } from '../../services/data-migration-requests.service';
import { DataImportProfilesService } from '../../services/data-import-profiles.service';
import {
  MigrationRequest, migrationActions, migrationStatusQuery, normalizeMigrationPage, normalizeProfileDetail,
  normalizeProfilePage, normalizeReport, normalizeRequest, profileAccountLabel, profileFieldName, sameAdmin,
} from './data-integration.model';
import { dataIntegrationErrorMessage } from './data-integration-errors';

// TAS-3900: shapes from Core's DataMigrationRequestDto / DataImportProfileAdminDto and DATA_INTEGRATION_FRONTEND_AR.md.
const REQUEST = {
  id: 'r1', accountId: 'a1', status: 'InProgress', statusKey: 'in_progress', statusLabel: 'قيد التجهيز',
  notes: 'انقلوا الضيوف', sourceSystem: 'Gathern', fileName: 'guests.xlsx', fileSizeBytes: 2048, fileKept: true,
  importId: 'i1', assignedTo: 'Noran', canCancel: true, canReview: false, closeReason: null,
  createdAtUtc: '2026-12-20T09:00:00Z', readyAtUtc: null, closedAtUtc: null, expiresAtUtc: '2027-01-19T09:00:00Z',
  events: [
    { atUtc: '2026-12-20T09:00:00Z', actor: 'host', action: 'requested', detail: null },
    { atUtc: '2026-12-21T10:00:00Z', actor: 'Noran', action: 'taken', detail: null },
  ],
};

const req = (over: Partial<MigrationRequest>): MigrationRequest => ({ ...normalizeRequest(REQUEST), ...over });

describe('data integration model (TAS-3900)', () => {
  it('reads a request, newest step first', () => {
    const r = normalizeRequest({ success: true, data: REQUEST }.data);
    expect(r.statusKey).toBe('in_progress');
    expect(r.statusLabel).toBe('قيد التجهيز');
    expect(r.importId).toBe('i1');
    expect(r.events.map(e => e.action)).toEqual(['taken', 'requested']);
  });

  it('TAS-3973: reads accountName when the relay sends it, null until then', () => {
    expect(normalizeRequest({ ...REQUEST, accountName: 'شقق الريم' }).accountName).toBe('شقق الريم');
    expect(normalizeRequest(REQUEST).accountName).toBeNull();
    expect(normalizeRequest({ ...REQUEST, accountName: '  ' }).accountName).toBeNull();
  });

  it('falls back to the enum name when statusKey is missing, and has no label until the server sends one', () => {
    const r = normalizeRequest({ ...REQUEST, statusKey: undefined, statusLabel: undefined, status: 'ReadyForHost' });
    expect(r.statusKey).toBe('ready_for_review');
    expect(r.statusLabel).toBeNull();
  });

  it('turns the filter into the status query Core parses', () => {
    expect(migrationStatusQuery('open')).toBe('open');
    expect(migrationStatusQuery('all')).toBe('all');
    expect(migrationStatusQuery('requested')).toBe('Requested');
    expect(migrationStatusQuery('in_progress')).toBe('InProgress');
    expect(migrationStatusQuery('ready_for_review')).toBe('ReadyForHost');
    expect(migrationStatusQuery('committed')).toBe('Committed');
  });

  it('reads the page and its page count', () => {
    const p = normalizeMigrationPage({ data: { items: [REQUEST], pageNumber: 2, pageSize: 20, totalCount: 41 } }, 20);
    expect(p.items.length).toBe(1);
    expect(p.pageNumber).toBe(2);
    expect(p.totalPages).toBe(3);
  });

  describe('buttons by status', () => {
    it('a new request: take and prepare, not ready', () => {
      const a = migrationActions(req({ statusKey: 'requested', importId: null, assignedTo: null }), true, false);
      expect(a.take).toBeTrue();
      expect(a.prepareImport).toBeTrue();
      expect(a.ready).toBeFalse();
      expect(a.cancel).toBeTrue();
    });

    it('in progress with an import: open it and ready; no second prepare; mine = no take', () => {
      const a = migrationActions(req({}), true, true);
      expect(a.take).toBeFalse();
      expect(a.prepareImport).toBeFalse();
      expect(a.openImport).toBeTrue();
      expect(a.ready).toBeTrue();
    });

    it('BUG-5025: back in progress with no import — prepare shows again, ready does not', () => {
      const a = migrationActions(req({ importId: null }), true, true);
      expect(a.prepareImport).toBeTrue();
      expect(a.ready).toBeFalse();
      expect(a.openImport).toBeFalse();
    });

    it('no prepare when the file is gone', () => {
      expect(migrationActions(req({ importId: null, fileKept: false }), true, true).prepareImport).toBeFalse();
    });

    it('ready for the host: can still be closed, not prepared or marked ready again', () => {
      const a = migrationActions(req({ statusKey: 'ready_for_review' }), true, true);
      expect(a.prepareImport).toBeFalse();
      expect(a.ready).toBeFalse();
      expect(a.cancel).toBeTrue();
      expect(a.openImport).toBeTrue();
    });

    it('closed / run: no step at all', () => {
      for (const statusKey of ['committed', 'cancelled', 'expired'] as const) {
        const a = migrationActions(req({ statusKey, canCancel: false, fileKept: false }), true, false);
        expect(a.take || a.prepareImport || a.ready || a.cancel || a.download).toBeFalse();
      }
    });

    it('View only: no step, the file can still be downloaded', () => {
      const a = migrationActions(req({ statusKey: 'requested', importId: null }), false, false);
      expect(a.take || a.prepareImport || a.ready || a.cancel).toBeFalse();
      expect(a.download).toBeTrue();
    });
  });

  it('compares the member name loosely', () => {
    expect(sameAdmin(' Noran ', 'noran')).toBeTrue();
    expect(sameAdmin(null, 'noran')).toBeFalse();
    expect(sameAdmin('', '')).toBeFalse();
  });

  it('reads the report and its version', () => {
    const r = normalizeReport({ data: { importId: 'i1', version: 4, canEdit: true, sheets: [{ sheetId: 's1', kind: 'Units', taken: [{ column: '2', samples: ['a'] }] }] } });
    expect(r.version).toBe('4');
    expect(r.canEdit).toBeTrue();
    expect(r.sheets[0].taken[0].column).toBe(2);
    expect(r.sheets[0].missing).toEqual([]);
  });

  it('reads a saved mapping { profile, mapping }', () => {
    const d = normalizeProfileDetail({ data: {
      profile: { id: 'p1', scope: 'platform', kind: 'Customers', name: 'Gathern', accountsWithSameColumns: 14, isActive: false },
      mapping: [{ title: 'Mobile', fieldKey: 'customer.phone', fieldName: 'رقم الجوال' }],
    } });
    expect(d.profile.scope).toBe('platform');
    expect(d.profile.isActive).toBeFalse();
    expect(d.mapping[0].fieldName).toBe('رقم الجوال');
  });

  describe('TAS-4095: account name and field names in the request language', () => {
    it('reads accountName on the list and the details; blank → null', () => {
      const page = normalizeProfilePage({ data: { items: [
        { id: 'p1', scope: 'account', accountId: 'a1', accountName: 'شقق الريم' },
        { id: 'p2', scope: 'platform', accountId: null, accountName: null },
        { id: 'p3', scope: 'account', accountId: 'a3', accountName: '  ' },
      ], totalCount: 3 } }, 20);
      expect(page.items.map(p => p.accountName)).toEqual(['شقق الريم', null, null]);
      expect(normalizeProfileDetail({ data: { profile: { id: 'p1', accountName: 'Al Reem' }, mapping: [] } }).profile.accountName)
        .toBe('Al Reem');
    });

    it('shows the name, «عامة» for a general mapping, the id only when an account mapping has no name yet', () => {
      expect(profileAccountLabel({ scope: 'account', accountId: 'a1', accountName: 'شقق الريم' }))
        .toEqual({ kind: 'name', text: 'شقق الريم' });
      expect(profileAccountLabel({ scope: 'platform', accountId: null, accountName: null })).toEqual({ kind: 'general' });
      expect(profileAccountLabel({ scope: 'account', accountId: 'a1', accountName: null })).toEqual({ kind: 'id', text: 'a1' });
      expect(profileAccountLabel({ scope: 'account', accountId: null, accountName: null })).toEqual({ kind: 'none' });
    });

    it('shows fieldName as the server sent it, «تجاهل» and «ملاحظة» included', () => {
      const d = normalizeProfileDetail({ data: { profile: { id: 'p1' }, mapping: [
        { title: 'Mobile', fieldKey: 'customer.phone', fieldName: 'Mobile number' },
        { title: 'X', fieldKey: 'ignore', fieldName: 'تجاهل' },
        { title: 'Remarks', fieldKey: 'note', fieldName: 'ملاحظة' },
      ] } });
      expect(d.mapping.map(profileFieldName)).toEqual(['Mobile number', 'تجاهل', 'ملاحظة']);
    });

    it('an older relay (no name, or the key echoed): the screen\'s own words for ignore / note, the key otherwise', () => {
      expect(profileFieldName({ title: 'X', fieldKey: 'ignore', fieldName: 'ignore' })).toBeNull();
      expect(profileFieldName({ title: 'X', fieldKey: 'note', fieldName: '' })).toBeNull();
      expect(profileFieldName({ title: 'X', fieldKey: 'unit.size', fieldName: 'unit.size' })).toBe('unit.size');
    });
  });

  it('takes the download name from Content-Disposition', () => {
    expect(fileNameOf('attachment; filename=guests.xlsx; filename*=UTF-8\'\'%D8%B6%D9%8A%D9%88%D9%81.xlsx')).toBe('ضيوف.xlsx');
    expect(fileNameOf('attachment; filename="old data.csv"')).toBe('old data.csv');
    expect(fileNameOf(null)).toBe('file');
  });
});

describe('data integration access (TAS-3900)', () => {
  it('DataMigrations.* opens the requests, DataImportProfiles.* the saved mappings — nothing else does', () => {
    expect(canAccessPage(PAGE_ACCESS.dataMigrations, ['DataMigrations.View'], [])).toBeTrue();
    expect(canAccessPage(PAGE_ACCESS.dataMigrations, ['DataImportProfiles.View'], [])).toBeFalse();
    expect(canAccessPage(PAGE_ACCESS.dataImportProfiles, ['DataImportProfiles.View'], [])).toBeTrue();
    expect(canAccessPage(PAGE_ACCESS.dataImportProfiles, ['Accounts.View'], [])).toBeFalse();
  });

  it('the pages are on in every build (only Ride is test-only); permissions alone decide who sees them', () => {
    expect(PAGE_FLAGS['data-migration-requests']).toBeTrue();
    expect(PAGE_FLAGS['data-import-profiles']).toBeTrue();
    expect(PAGE_FLAGS['ride']).toBe(!environment.production);
  });
});

describe('data integration error text (TAS-3900)', () => {
  const translate = { instant: (key: string) => `t:${key}` } as unknown as TranslateService;
  const err = (status: number, error: unknown) => new HttpErrorResponse({ status, error });

  it('our text for the codes the screens act on', () => {
    expect(dataIntegrationErrorMessage(err(409, { errorCode: 'STALE_STATE', message: 'x' }), translate, 'f'))
      .toBe('t:d3.dataIntegration.errors.STALE_STATE');
  });

  it("the server's message for the import's own codes", () => {
    expect(dataIntegrationErrorMessage(err(400, { errorCode: 'IMPORT_DEFAULT_INVALID', message: 'قيمة غير صالحة' }), translate, 'f'))
      .toBe('قيمة غير صالحة');
  });

  it('403 without a body = no permission', () => {
    expect(dataIntegrationErrorMessage(err(403, null), translate, 'f')).toBe('t:d3.toast.forbidden');
  });
});

describe('DataMigrationRequestsService (TAS-3900)', () => {
  let http: HttpTestingController;
  let service: DataMigrationRequestsService;
  const base = `${environment.apiBaseUrl}/api/admin/data-migration-requests`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(DataMigrationRequestsService);
  });

  afterEach(() => http.verify());

  it('lists with Core\'s status name', () => {
    service.list({ filter: 'in_progress', pageNumber: 2, pageSize: 20 }).subscribe();
    const call = http.expectOne(r => r.url === base);
    expect(call.request.params.get('status')).toBe('InProgress');
    expect(call.request.params.get('pageNumber')).toBe('2');
    call.flush({ success: true, data: { items: [], pageNumber: 2, pageSize: 20, totalCount: 0 } });
  });

  it('posts the steps to their routes', () => {
    service.take('r1').subscribe();
    http.expectOne({ method: 'POST', url: `${base}/r1/take` }).flush({ data: REQUEST });
    service.prepareImport('r1').subscribe();
    http.expectOne({ method: 'POST', url: `${base}/r1/import` }).flush({ data: { importId: 'i1', sheets: [] } });
    service.ready('r1', 'تم').subscribe();
    const ready = http.expectOne({ method: 'POST', url: `${base}/r1/ready` });
    expect(ready.request.body).toEqual({ note: 'تم' });
    ready.flush({ data: REQUEST });
    service.cancel('r1', 'ملف PDF').subscribe();
    const cancel = http.expectOne({ method: 'POST', url: `${base}/r1/cancel` });
    expect(cancel.request.body).toEqual({ note: 'ملف PDF' });
    cancel.flush({ data: REQUEST });
  });

  it('sends the version with every import change', () => {
    service.updateSheet('r1', 's1', { columns: { '3': 'unit.size' } }, '7').subscribe();
    const sheet = http.expectOne({ method: 'PUT', url: `${base}/r1/import/sheets/s1` });
    expect(sheet.request.body).toEqual({ columns: { '3': 'unit.size' }, version: '7' });
    sheet.flush({ data: { version: '8', sheets: [] } });

    service.setValueChoice('r1', 'unit.type', 'جناح ملكي', null, '8').subscribe();
    const vc = http.expectOne({ method: 'PUT', url: `${base}/r1/import/value-choices` });
    expect(vc.request.body).toEqual({ fieldKey: 'unit.type', fileValue: 'جناح ملكي', optionId: null, version: '8' });
    vc.flush({ data: { version: '9', sheets: [] } });

    service.editRow('r1', 's1', 12, { exclude: true }, '9').subscribe();
    const row = http.expectOne({ method: 'PATCH', url: `${base}/r1/import/sheets/s1/rows/12` });
    expect(row.request.body).toEqual({ exclude: true, version: '9' });
    row.flush({ data: { version: '10', sheets: [] } });
  });

  it('reads the errorCode of a refused download', async () => {
    let code = '';
    service.file('r1').subscribe({ error: (e: HttpErrorResponse) => (code = e.error?.errorCode) });
    const body = new Blob([JSON.stringify({ errorCode: 'IMPORT_MIGRATION_NOT_FOUND' })], { type: 'application/json' });
    http.expectOne(`${base}/r1/file`).flush(body, { status: 404, statusText: 'Not Found' });
    // Reading the Blob is async: wait for it (up to ~1 s).
    for (let i = 0; i < 50 && !code; i++) await new Promise(r => setTimeout(r, 20));
    expect(code).toBe('IMPORT_MIGRATION_NOT_FOUND');
  });
});

describe('DataImportProfilesService (TAS-3900)', () => {
  let http: HttpTestingController;
  let service: DataImportProfilesService;
  const base = `${environment.apiBaseUrl}/api/admin/data-import-profiles`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    service = TestBed.inject(DataImportProfilesService);
  });

  afterEach(() => http.verify());

  it('lists by scope and kind', () => {
    service.list({ scope: 'platform', kind: 'Units' }).subscribe();
    const call = http.expectOne(r => r.url === base);
    expect(call.request.params.get('scope')).toBe('platform');
    expect(call.request.params.get('kind')).toBe('Units');
    call.flush({ data: { items: [], totalCount: 0, pageNumber: 1, pageSize: 20 } });
  });

  it('promotes with a name, and updates only what is sent', () => {
    service.promote('p1', 'Gathern').subscribe();
    const promote = http.expectOne({ method: 'POST', url: `${base}/p1/promote` });
    expect(promote.request.body).toEqual({ name: 'Gathern' });
    promote.flush({ data: { profile: { id: 'p2', scope: 'platform' }, mapping: [] } });

    service.update('p2', { isActive: false }).subscribe();
    const put = http.expectOne({ method: 'PUT', url: `${base}/p2` });
    expect(put.request.body).toEqual({ isActive: false });
    put.flush({ data: { profile: { id: 'p2', scope: 'platform', isActive: false }, mapping: [] } });
  });
});

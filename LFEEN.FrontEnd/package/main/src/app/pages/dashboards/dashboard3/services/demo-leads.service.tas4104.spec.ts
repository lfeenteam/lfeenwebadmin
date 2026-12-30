import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from 'src/environments/environment';
import { DemoLeadsService, demoQueryParams, unwrapDemo } from './demo-leads.service';
import { DemoCampaignsService, campaignItems } from './demo-campaigns.service';

describe('demo leads / campaigns services (TAS-4104)', () => {
  let http: HttpTestingController;
  let leads: DemoLeadsService;
  let campaigns: DemoCampaignsService;
  const base = environment.apiBaseUrl;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    http = TestBed.inject(HttpTestingController);
    leads = TestBed.inject(DemoLeadsService);
    campaigns = TestBed.inject(DemoCampaignsService);
  });

  afterEach(() => http.verify());

  it('unwrapDemo takes { data } off, and leaves a plain body as is', () => {
    expect(unwrapDemo<any>({ data: { id: 'x' } })).toEqual({ id: 'x' });
    expect(unwrapDemo<any>({ id: 'x' })).toEqual({ id: 'x' });
    expect(unwrapDemo<any>({ data: null, id: 'y' })).toEqual({ data: null, id: 'y' });
  });

  it('demoQueryParams drops null / empty / false', () => {
    const p = demoQueryParams({ a: 'x', b: null, c: '', d: false, e: true, f: 0 });
    expect(p.keys().sort()).toEqual(['a', 'e', 'f']);
  });

  it('campaignItems reads a plain array, a page or { data }', () => {
    expect(campaignItems([{ id: '1' }]).length).toBe(1);
    expect(campaignItems({ items: [{ id: '1' }, { id: '2' }] }).length).toBe(2);
    expect(campaignItems({ data: [{ id: '1' }] }).length).toBe(1);
    expect(campaignItems(null)).toEqual([]);
  });

  it('list sends the filters (no empty ones) to api/admin/demo-leads', () => {
    leads.list({ status: 'New', withoutCampaign: true, campaignId: null, search: '', pageNumber: 1, pageSize: 20 }).subscribe();
    const req = http.expectOne(r => r.url === `${base}/api/admin/demo-leads`);
    expect(req.request.method).toBe('GET');
    expect(req.request.params.get('status')).toBe('New');
    expect(req.request.params.get('withoutCampaign')).toBe('true');
    expect(req.request.params.has('campaignId')).toBeFalse();
    expect(req.request.params.has('search')).toBeFalse();
    req.flush({ items: [], totalCount: 0, totalPages: 1 });
  });

  it('export asks for a blob without paging', () => {
    leads.export({ status: 'Approved', pageNumber: 3, pageSize: 20 }).subscribe();
    const req = http.expectOne(r => r.url === `${base}/api/admin/demo-leads/export`);
    expect(req.request.responseType).toBe('blob');
    expect(req.request.params.get('status')).toBe('Approved');
    expect(req.request.params.has('pageNumber')).toBeFalse();
    req.flush(new Blob(['a,b']));
  });

  it('approve / reject / update hit their paths and never send adminId / adminName', () => {
    leads.approve('l1', { durationDays: 7 }).subscribe();
    const a = http.expectOne(`${base}/api/admin/demo-leads/l1/approve`);
    expect(a.request.method).toBe('POST');
    expect(a.request.body).toEqual({ durationDays: 7 });
    a.flush({ id: 'l1' });

    leads.reject('l1', { reason: 'other', note: 'x' }).subscribe();
    const r = http.expectOne(`${base}/api/admin/demo-leads/l1/reject`);
    expect(r.request.body).toEqual({ reason: 'other', note: 'x' });
    r.flush({ id: 'l1' });

    leads.update('l1', { notes: 'n' }).subscribe();
    const u = http.expectOne(`${base}/api/admin/demo-leads/l1`);
    expect(u.request.method).toBe('PATCH');
    expect(Object.keys(u.request.body)).not.toContain('adminId');
    u.flush({ id: 'l1' });
  });

  it('campaign stop / start / update / results', () => {
    campaigns.stop('c1').subscribe();
    http.expectOne(`${base}/api/admin/demo-campaigns/c1/stop`).flush({ id: 'c1', active: false });

    campaigns.start('c1').subscribe();
    http.expectOne(`${base}/api/admin/demo-campaigns/c1/start`).flush({ id: 'c1', active: true });

    campaigns.update('c1', { name: 'n' }).subscribe();
    const put = http.expectOne(`${base}/api/admin/demo-campaigns/c1`);
    expect(put.request.method).toBe('PUT');
    put.flush({ id: 'c1' });

    let rows = -1;
    campaigns.results({ from: '2026-12-01', to: null }).subscribe(r => { rows = r.rows.length; });
    const res = http.expectOne(r => r.url === `${base}/api/admin/demo-campaigns/results`);
    expect(res.request.params.get('from')).toBe('2026-12-01');
    expect(res.request.params.has('to')).toBeFalse();
    res.flush({ data: { rows: [{ campaign: null, utmContent: null }], total: null } });
    expect(rows).toBe(1);
  });
});

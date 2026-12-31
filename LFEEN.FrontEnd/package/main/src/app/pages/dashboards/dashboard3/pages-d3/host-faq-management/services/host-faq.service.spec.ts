import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { environment } from 'src/environments/environment';
import { HOST_FAQ_API_PATH, HostFaqService } from './host-faq.service';

const row = (n: number) => ({ id: `id-${n}`, questionAr: `س ${n}`, questionEn: `Q ${n}`, answerAr: 'ج', answerEn: 'A', displayOrder: n, isActive: true });

describe('HostFaqService (TAS-4121 / TAS-4096)', () => {
  let api: HostFaqService;
  let http: HttpTestingController;
  const base = `${environment.apiBaseUrl}/api/admin/merchant/faqs`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    api = TestBed.inject(HostFaqService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('uses the relay path from TAS-4121 stage 1 for every call', () => {
    expect(HOST_FAQ_API_PATH).toBe('/api/admin/merchant/faqs');
    api.exportRaw().subscribe();
    api.bulk({ mode: 'merge', dryRun: true, version: 'v', items: [] }).subscribe();
    api.setActive('id-1', false).subscribe();
    api.delete('id-1').subscribe();
    http.expectOne(`${base}/export`).flush('{}');
    http.expectOne(r => r.method === 'POST' && r.url === `${base}/bulk`).flush({});
    const patch = http.expectOne(r => r.method === 'PATCH' && r.url === `${base}/id-1/active`);
    expect(patch.request.body).toEqual({ isActive: false });
    patch.flush(row(1));
    http.expectOne(r => r.method === 'DELETE' && r.url === `${base}/id-1`).flush(true);
  });

  it('reads the list envelope { items, totalPages } in one call when it fits', () => {
    let result: unknown[] = [];
    api.getAll({ includeInactive: false, search: 'حجز' }).subscribe(list => (result = list));
    const req = http.expectOne(r => r.url === base);
    expect(req.request.params.get('includeInactive')).toBe('false');
    expect(req.request.params.get('search')).toBe('حجز');
    expect(req.request.params.get('disablePagination')).toBe('true');
    req.flush({ totalCount: 2, pageNumber: 1, pageSize: 100, totalPages: 1, items: [row(1), row(2)] });
    expect(result.length).toBe(2);
  });

  it('joins the remaining pages if the relay still pages the list', () => {
    let result: unknown[] = [];
    api.getAll().subscribe(list => (result = list));
    http.expectOne(r => r.url === base && r.params.get('pageNumber') === '1')
      .flush({ totalPages: 2, items: Array.from({ length: 100 }, (_, i) => row(i + 1)) });
    http.expectOne(r => r.url === base && r.params.get('pageNumber') === '2')
      .flush({ totalPages: 2, items: [row(101)] });
    expect(result.length).toBe(101);
  });
});

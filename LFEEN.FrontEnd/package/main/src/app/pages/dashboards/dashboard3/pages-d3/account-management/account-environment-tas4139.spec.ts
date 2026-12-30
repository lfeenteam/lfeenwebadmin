import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { AccountService } from '../../services/account.service';
import { CoreService } from 'src/app/services/core.service';
import { AccountItem, parseAccountEnvironment } from '../../interfaces/account.model';

/**
 * TAS-4139: production / demo / all filter in account management. The screen asks for
 * environment=production by default (the API's own default stays "all" for other callers),
 * the list, cards and tab counts come from that same request, and each row carries isDemo.
 */
describe('TAS-4139 accounts environment filter', () => {
  describe('parseAccountEnvironment (?env= in the URL)', () => {
    it('keeps the three known values, any case', () => {
      expect(parseAccountEnvironment('production')).toBe('production');
      expect(parseAccountEnvironment('demo')).toBe('demo');
      expect(parseAccountEnvironment('ALL')).toBe('all');
      expect(parseAccountEnvironment(' Demo ')).toBe('demo');
    });

    it('falls back to production for a missing or unknown value (never sends a value the API rejects)', () => {
      for (const v of [null, undefined, '', 'xyz', 'prod', 'demo,production']) {
        expect(parseAccountEnvironment(v)).toBe('production');
      }
    });
  });

  describe('AccountService', () => {
    let service: AccountService;
    let http: HttpTestingController;

    beforeEach(() => {
      TestBed.configureTestingModule({
        providers: [
          provideHttpClient(),
          provideHttpClientTesting(),
          { provide: CoreService, useValue: { getOptionsSignal: () => signal({ language: 'ar' }), getLanguage: () => 'ar' } },
        ],
      });
      service = TestBed.inject(AccountService);
      http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => http.verify({ ignoreCancelled: true }));

    function lastListRequest() {
      TestBed.flushEffects();
      const reqs = http.match(r => r.url.includes('/api/accounts?'));
      expect(reqs.length).toBeGreaterThan(0);
      return reqs[reqs.length - 1];
    }

    function lastParams(): URLSearchParams {
      return new URL(lastListRequest().request.url, 'http://localhost').searchParams;
    }

    it('asks for production by default', () => {
      expect(service.environmentFilter()).toBe('production');
      expect(lastParams().get('environment')).toBe('production');
    });

    it('sends demo / all when picked, and goes back to page 1', () => {
      service.goToPage(3);
      service.setEnvironmentFilter('demo');
      expect(service.currentPage()).toBe(1);
      expect(lastParams().get('environment')).toBe('demo');

      service.setEnvironmentFilter('all');
      expect(lastParams().get('environment')).toBe('all');
    });

    it('picking the same value again keeps the page', () => {
      service.goToPage(2);
      service.setEnvironmentFilter('production');
      expect(service.currentPage()).toBe(2);
      lastListRequest();
    });

    it('combines with the status tab and the other filters', () => {
      service.setEnvironmentFilter('demo');
      service.setTab('active');
      service.setSanctionFilter('ban');
      const p = lastParams();
      expect(p.get('environment')).toBe('demo');
      expect(p.get('status')).toBe('2');
      expect(p.get('isDisabled')).toBe('false');
      expect(p.get('sanction')).toBe('ban');
    });

    it('carries isDemo onto each account; a missing field (relay not updated yet) is not demo', async () => {
      const row = (id: string, isDemo?: boolean): AccountItem => ({
        accountId: id, referenceCode: id, tradeName: id, tradeNameAr: id, tradeNameEn: id, companyNumber: null,
        onboardingStatus: 'Approved', rejectionReason: null, createdAt: '2026-12-01T00:00:00Z', propertyCount: 0,
        businessType: 'RegisteredEntity', logoFileId: null, logoUrl: null, isDemo,
      });
      lastListRequest().flush({
        data: [row('demo', true), row('real', false), row('old')],
        totalCount: 3, page: 1, nextpage: null, totalPages: 1,
        stats: { total: 3, activeOrPublished: 3, rejected: 0, underReview: 0 },
      });
      await Promise.resolve();
      TestBed.flushEffects();
      const byId = Object.fromEntries(service.accounts().map(a => [a.id, a.isDemo]));
      expect(byId).toEqual({ demo: true, real: false, old: false });
    });

    it('the cards come from the same filtered response (no math on the page)', async () => {
      service.setEnvironmentFilter('demo');
      lastListRequest().flush({
        data: [], totalCount: 0, page: 1, nextpage: null, totalPages: 1,
        stats: { total: 4, activeOrPublished: 2, rejected: 1, underReview: 1 },
      });
      await Promise.resolve();
      TestBed.flushEffects();
      expect(service.accountStats()).toEqual({ total: 4, activeOrPublished: 2, rejected: 1, underReview: 1 });
    });
  });
});

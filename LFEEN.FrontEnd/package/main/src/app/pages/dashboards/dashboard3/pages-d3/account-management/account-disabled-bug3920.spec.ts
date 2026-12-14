import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TranslateService } from '@ngx-translate/core';
import { AccountService } from '../../services/account.service';
import { CoreService } from 'src/app/services/core.service';
import { Account, AccountItem } from '../../interfaces/account.model';
import { accountStatusLabel, accountTone, isDisabledApproved } from './account-display.util';

/**
 * BUG-3920: an approved account the admins disabled is not "Active" — it gets a "Disabled" badge,
 * the Active tab asks the API for isDisabled=false (rows match stats.activeOrPublished), and a
 * Disabled tab lists them with isDisabled=true. Nothing else changes.
 */
describe('BUG-3920 disabled accounts in account management', () => {
  const translate = { instant: (k: string) => k } as unknown as TranslateService;

  const account = (over: Partial<Account> = {}): Account => ({
    id: 'a1', name: 'Al Waha', type: 'company', status: 'active', onboardingStatus: 'Approved',
    idNumber: '', joinDate: '', propertyCount: 1, ...over,
  });

  describe('badge (card + table)', () => {
    it('shows "Disabled" in grey for an approved account that is disabled', () => {
      const a = account({ isDisabled: true });
      expect(isDisabledApproved(a)).toBeTrue();
      expect(accountStatusLabel(a, translate)).toBe('d3.accountManagement.card.statusDisabled');
      expect(accountTone(a)).toBe('mute');
    });

    it('keeps "Active" in green when not disabled (or the field is missing)', () => {
      for (const a of [account({ isDisabled: false }), account()]) {
        expect(accountStatusLabel(a, translate)).toBe('d3.accountManagement.card.statusActive');
        expect(accountTone(a)).toBe('ok');
      }
    });

    it('leaves the other statuses unchanged even if isDisabled is true', () => {
      const rejected = account({ status: 'rejected', onboardingStatus: 'Rejected', isDisabled: true });
      expect(accountStatusLabel(rejected, translate)).toBe('d3.accountManagement.card.statusRejected');
      expect(accountTone(rejected)).toBe('bad');

      const pending = account({ status: 'under_review', onboardingStatus: 'PendingReview', isDisabled: true });
      expect(accountStatusLabel(pending, translate)).toBe('d3.accountManagement.card.statusPending');
      expect(accountTone(pending)).toBe('warn');

      const draft = account({ status: 'incomplete', onboardingStatus: 'PendingReview', isDisabled: true });
      expect(accountStatusLabel(draft, translate)).toBe('d3.accountManagement.card.statusIncomplete');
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

    it('maps each tab to its filters; only Active/Disabled send isDisabled', () => {
      expect(service.tabToFilterParams('all')).toEqual({ status: null, isDisabled: null });
      expect(service.tabToFilterParams('active')).toEqual({ status: '2', isDisabled: 'false' });
      expect(service.tabToFilterParams('disabled')).toEqual({ status: '2', isDisabled: 'true' });
      expect(service.tabToFilterParams('under_review')).toEqual({ status: '1', isDisabled: null });
      expect(service.tabToFilterParams('rejected')).toEqual({ status: '3', isDisabled: null });
    });

    function lastListRequest() {
      TestBed.flushEffects();
      const reqs = http.match(r => r.url.includes('/api/accounts?'));
      expect(reqs.length).toBeGreaterThan(0);
      return reqs[reqs.length - 1];
    }

    it('Active tab requests status=2&isDisabled=false', () => {
      service.setTab('active');
      const url = new URL(lastListRequest().request.url, 'http://localhost');
      expect(url.searchParams.get('status')).toBe('2');
      expect(url.searchParams.get('isDisabled')).toBe('false');
    });

    it('Disabled tab requests status=2&isDisabled=true', () => {
      service.setTab('disabled');
      const url = new URL(lastListRequest().request.url, 'http://localhost');
      expect(url.searchParams.get('status')).toBe('2');
      expect(url.searchParams.get('isDisabled')).toBe('true');
    });

    it('"All" sends neither status nor isDisabled', () => {
      service.setTab('all');
      const url = new URL(lastListRequest().request.url, 'http://localhost');
      expect(url.searchParams.has('status')).toBeFalse();
      expect(url.searchParams.has('isDisabled')).toBeFalse();
    });

    it('carries isDisabled from each row onto the mapped account', async () => {
      service.setTab('all');
      const row = (id: string, isDisabled?: boolean): AccountItem => ({
        accountId: id, referenceCode: id, tradeName: id, tradeNameAr: id, tradeNameEn: id, companyNumber: null,
        onboardingStatus: 'Approved', rejectionReason: null, createdAt: '2026-12-01T00:00:00Z', propertyCount: 0,
        businessType: 'RegisteredEntity', logoFileId: null, logoUrl: null, isDisabled,
      });
      lastListRequest().flush({
        data: [row('on', false), row('off', true), row('old')],
        totalCount: 3, page: 1, nextpage: null, totalPages: 1,
        stats: { total: 3, activeOrPublished: 1, rejected: 0, underReview: 0 },
      });
      await Promise.resolve();
      TestBed.flushEffects();
      const byId = Object.fromEntries(service.accounts().map(a => [a.id, a.isDisabled]));
      expect(byId).toEqual({ on: false, off: true, old: false });
    });
  });
});

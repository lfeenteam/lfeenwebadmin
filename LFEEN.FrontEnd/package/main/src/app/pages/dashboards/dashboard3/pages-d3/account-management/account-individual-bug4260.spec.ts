import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { of, throwError } from 'rxjs';

import { AccountService } from '../../services/account.service';
import { AccountProfileChangesService } from '../../services/account-profile-changes.service';
import { CoreService } from 'src/app/services/core.service';
import { LoginService } from '../../services/login/login.service';
import { PermissionService } from '../../services/permission.service';
import { PageTitleOverrideService } from '../../services/page-title-override.service';
import { CopyService } from '../../services/copy.service';
import { SanctionDialogsService } from 'src/app/components/dashboard3/sanctions/sanction-dialogs.service';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { Account, AccountDetail, AccountItem } from '../../interfaces/account.model';
import { accountIdLabel, accountIdValue, accountTypeLabel } from './account-display.util';
import { ReviewAccountComponent } from './components/review-account/review-account.component';
import { BuildReviewComponent } from '../build-review/build-review.component';

/**
 * BUG-4260: businessType=SoleProprietorship is the host's individual account — core stores the owner's
 * national ID in companyNumber/unifiedNationalNumber and there is no commercial register. The admin
 * shows it as "Individual account" with "ID Number", like the host. RegisteredEntity is unchanged.
 */
describe('BUG-4260 SoleProprietorship is an individual account', () => {
  const translate = { instant: (k: string) => k } as unknown as TranslateService;

  // ── Accounts list: card + table ──────────────────────────────────────────
  describe('AccountService mapping + card labels', () => {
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

    const row = (id: string, businessType: string, companyNumber: string | null): AccountItem => ({
      accountId: id, referenceCode: id, tradeName: id, tradeNameAr: id, tradeNameEn: id, companyNumber,
      onboardingStatus: 'Approved', rejectionReason: null, createdAt: '2026-10-26T00:00:00Z', propertyCount: 0,
      businessType, logoFileId: null, logoUrl: null,
    } as AccountItem);

    async function load(rows: AccountItem[]): Promise<Record<string, Account>> {
      service.setTab('all');
      TestBed.flushEffects();
      const reqs = http.match(r => r.url.includes('/api/accounts?'));
      reqs[reqs.length - 1].flush({
        data: rows, totalCount: rows.length, page: 1, nextpage: null, totalPages: 1,
        stats: { total: rows.length, activeOrPublished: rows.length, rejected: 0, underReview: 0 },
      });
      await Promise.resolve();
      TestBed.flushEffects();
      return Object.fromEntries(service.accounts().map(a => [a.id, a]));
    }

    it('SoleProprietorship → "Individual account" + "ID Number" with the owner\'s ID', async () => {
      const a = (await load([row('hhesd', 'SoleProprietorship', '1001020306')]))['hhesd'];
      expect(a.type).toBe('individual');
      expect(accountTypeLabel(a, translate)).toBe('d3.accountManagement.card.actionIndividual');
      expect(accountIdLabel(a, translate)).toBe('d3.accountManagement.card.idFieldIndividual');
      expect(accountIdValue(a)).toBe('1001020306');
    });

    it('SoleProprietorship without a number → "ID Number —"', async () => {
      const a = (await load([row('empty', 'SoleProprietorship', null)]))['empty'];
      expect(accountIdLabel(a, translate)).toBe('d3.accountManagement.card.idFieldIndividual');
      expect(accountIdValue(a)).toBe('—');
    });

    it('RegisteredEntity is unchanged: "Company" + "Commercial Register"', async () => {
      const a = (await load([row('co', 'RegisteredEntity', '7001234567')]))['co'];
      expect(a.type).toBe('company');
      expect(accountTypeLabel(a, translate)).toBe('d3.accountManagement.card.actionCompany');
      expect(accountIdLabel(a, translate)).toBe('d3.accountManagement.card.idFieldCompany');
      expect(accountIdValue(a)).toBe('7001234567');
    });

    it('an unknown value ("0", seed account) stays individual as before', async () => {
      const a = (await load([row('seed', '0', null)]))['seed'];
      expect(a.type).toBe('individual');
    });
  });

  // ── Building review: operator label ──────────────────────────────────────
  describe('BuildReviewComponent.operatorLabelKey', () => {
    const operatorLabel = (businessType: unknown) =>
      Object.getOwnPropertyDescriptor(BuildReviewComponent.prototype, 'operatorLabelKey')!
        .get!.call({ building: { businessType } });

    it('SoleProprietorship → "Operator"', () => {
      expect(operatorLabel('SoleProprietorship')).toBe('d3.buildReview.buildingInfo.operatorLabelIndividual');
    });

    it('RegisteredEntity → "Operating Establishment" (unchanged)', () => {
      expect(operatorLabel('RegisteredEntity')).toBe('d3.buildReview.buildingInfo.operatorLabelEstablishment');
    });
  });

  // ── Account details page ─────────────────────────────────────────────────
  describe('ReviewAccountComponent', () => {
    const ID = '8e6a9d66-34f8-4c75-ab18-40942231b6ee';

    const detail = (businessType: string, business: Record<string, unknown>) => ({
      accountId: ID, referenceCode: 'A26C22F0C', onboardingStatus: 'Approved',
      submittedForReviewAtUtc: '2026-10-26T10:00:00Z', businessType,
      businessInfoStatus: 'Approved', bankInfoStatus: 'Approved', taxInfoStatus: 'Approved', documentsStatus: 'Approved',
      business: { tradeNameAr: 'عبدالرحمن', tradeNameEn: 'Abdulrahman', ...business },
      bank: {}, contact: {}, additionalConditions: [],
    } as unknown as AccountDetail);

    function render(acc: AccountDetail) {
      TestBed.configureTestingModule({
        imports: [ReviewAccountComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
        providers: [
          provideRouter([]),
          provideNoopAnimations(),
          { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: ID })), queryParamMap: of(convertToParamMap({})) } },
          { provide: AccountService, useValue: { getAccountById: () => of(acc), setTab: () => {} } },
          { provide: AccountProfileChangesService, useValue: { getProfile: () => throwError(() => new Error('n/a')) } },
          { provide: LoginService, useValue: { permissions: signal(['Accounts.View', 'Accounts.Review']), sidebar: signal([]) } },
          { provide: PermissionService, useValue: { has: () => true } },
          { provide: PageTitleOverrideService, useValue: { set: () => {}, clear: () => {} } },
          { provide: CopyService, useValue: { copy: () => true } },
          { provide: SanctionDialogsService, useValue: {} },
          { provide: ToastrService, useValue: { success: () => {}, error: () => {}, warning: () => {} } },
        ],
      });
      const fixture = TestBed.createComponent(ReviewAccountComponent);
      fixture.detectChanges();
      return { fixture, cmp: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
    }

    it('individual: type, section title and "ID Number"; no duplicate CR number or empty CR fields', () => {
      const { fixture, cmp, el } = render(detail('SoleProprietorship', {
        unifiedNationalNumber: '1001020306', companyNumber: '1001020306',
      }));
      expect(cmp.isIndividual).toBeTrue();
      expect(cmp.typeLabelKey).toBe('d3.accountManagement.card.actionIndividual');
      const text = el.textContent!;
      expect(text).toContain('d3.reviewAccount.facilityInfo.ownerCardTitle');
      expect(text).toContain('d3.reviewAccount.facilityInfo.identityNumber');
      expect(text).not.toContain('d3.reviewAccount.facilityInfo.cardTitle');
      expect(text).not.toContain('d3.reviewAccount.facilityInfo.unifiedNumber');
      expect(el.querySelector('.ra-f-company-number')).toBeNull();
      expect(el.querySelector('.ra-f-legal-name')).toBeNull();
      expect(el.querySelector('.ra-f-cr-expiry')).toBeNull();
      expect(el.querySelector('.ra-f-wathq')).toBeNull();
      expect(el.querySelector('.ra-f-unified')!.textContent).toContain('1001020306');
      // Counter only counts what is shown: ID number + category (BUG-4493: empty national/sub category are hidden)
      expect(cmp.facilityFilled).toEqual({ done: 1, total: 2 });
      fixture.destroy();
    });

    it('individual with real data in a CR field still shows it (nothing is hidden that has a value)', () => {
      const { fixture, el } = render(detail('SoleProprietorship', {
        unifiedNationalNumber: '1001020306', companyNumber: '7009998887', legalEntityName: 'Legal',
      }));
      expect(el.querySelector('.ra-f-company-number')!.textContent).toContain('7009998887');
      expect(el.querySelector('.ra-f-legal-name')!.textContent).toContain('Legal');
      fixture.destroy();
    });

    it('company: everything as before', () => {
      const { fixture, cmp, el } = render(detail('RegisteredEntity', {
        unifiedNationalNumber: '7001234567', companyNumber: '1010101010',
      }));
      expect(cmp.isIndividual).toBeFalse();
      expect(cmp.typeLabelKey).toBe('d3.accountManagement.card.actionCompany');
      const text = el.textContent!;
      expect(text).toContain('d3.reviewAccount.facilityInfo.cardTitle');
      expect(text).toContain('d3.reviewAccount.facilityInfo.unifiedNumber');
      expect(el.querySelector('.ra-f-company-number')).not.toBeNull();
      expect(el.querySelector('.ra-f-legal-name')).not.toBeNull();
      expect(el.querySelector('.ra-f-cr-expiry')).not.toBeNull();
      expect(el.querySelector('.ra-f-wathq')).not.toBeNull();
      expect(cmp.facilityFilled.total).toBe(5);
      fixture.destroy();
    });

    // BUG-4493: the "X of N added" counter must match the fields actually shown in the card.
    describe('BUG-4493 facility counter matches the shown fields', () => {
      it('company without national/sub category: "3 of 5", both fields hidden', () => {
        const { fixture, cmp, el } = render(detail('RegisteredEntity', {
          unifiedNationalNumber: '7001234567', companyNumber: '1010101010', businessCategory: 'Hospitality',
          nationalCategory: null, businessSubcategory: null,
        }));
        expect(cmp.facilityFilled).toEqual({ done: 3, total: 5 });
        expect(el.querySelector('.ra-f-national-category')).toBeNull();
        expect(el.querySelector('.ra-f-business-subcategory')).toBeNull();
        fixture.destroy();
      });

      it('individual with ID + category only: "2 of 2"', () => {
        const { fixture, cmp } = render(detail('SoleProprietorship', {
          unifiedNationalNumber: '1001020306', companyNumber: '1001020306', businessCategory: 'Hospitality',
        }));
        expect(cmp.facilityFilled).toEqual({ done: 2, total: 2 });
        fixture.destroy();
      });

      it('national/sub category with a value are shown and counted as added', () => {
        const { fixture, cmp, el } = render(detail('RegisteredEntity', {
          unifiedNationalNumber: '7001234567', companyNumber: '1010101010', businessCategory: 'Hospitality',
          nationalCategory: '551010', businessSubcategory: 'Hotels',
        }));
        expect(cmp.facilityFilled).toEqual({ done: 5, total: 7 });
        expect(el.querySelector('.ra-f-national-category')!.textContent).toContain('551010');
        expect(el.querySelector('.ra-f-business-subcategory')!.textContent).toContain('Hotels');
        fixture.destroy();
      });

      it('only one of them filled: counted once, the other stays out', () => {
        const { fixture, cmp, el } = render(detail('SoleProprietorship', {
          unifiedNationalNumber: '1001020306', businessCategory: 'Hospitality', nationalCategory: '551010',
        }));
        expect(cmp.facilityFilled).toEqual({ done: 3, total: 3 });
        expect(el.querySelector('.ra-f-national-category')).not.toBeNull();
        expect(el.querySelector('.ra-f-business-subcategory')).toBeNull();
        fixture.destroy();
      });
    });
  });
});

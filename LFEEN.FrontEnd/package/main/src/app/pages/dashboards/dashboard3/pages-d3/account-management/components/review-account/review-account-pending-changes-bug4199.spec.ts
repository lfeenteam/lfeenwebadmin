import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Observable, of, throwError } from 'rxjs';

import { ReviewAccountComponent } from './review-account.component';
import { AccountService } from '../../../../services/account.service';
import { AccountProfileChangesService } from '../../../../services/account-profile-changes.service';
import { AccountProfile } from '../../../../interfaces/account-profile-change.model';
import { AccountDetail } from '../../../../interfaces/account.model';
import { LoginService } from '../../../../services/login/login.service';
import { PermissionService } from '../../../../services/permission.service';
import { PageTitleOverrideService } from '../../../../services/page-title-override.service';
import { CopyService } from '../../../../services/copy.service';
import { SanctionDialogsService } from 'src/app/components/dashboard3/sanctions/sanction-dialogs.service';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';

const ACCOUNT_ID = 'e8fac444-6936-4d5d-ae28-08bb2681409b';

const account = (overrides: Partial<AccountDetail> = {}) => ({
  accountId: ACCOUNT_ID,
  referenceCode: 'A26E7B5F1',
  onboardingStatus: 'Approved',
  submittedForReviewAtUtc: '2026-11-01T10:00:00Z',
  businessType: 'RegisteredEntity',
  businessInfoStatus: 'Approved',
  bankInfoStatus: 'Approved',
  taxInfoStatus: 'Approved',
  documentsStatus: 'Approved',
  business: { tradeNameAr: 'Mock Success Name', tradeNameEn: 'Mock Success Name' },
  bank: { bankName: 'البنك الأهلي', beneficiaryName: 'Mock', iban: 'SA2280000119608016379024' },
  contact: {},
  additionalConditions: [],
  ...overrides,
} as unknown as AccountDetail);

const section = (status: string, requested: unknown) => ({
  status, current: {}, requested, changeId: status === 'PendingReview' ? 'c1' : null,
  rejectionReason: null, submittedAt: '2026-12-09T12:26:47Z', reviewedAt: null,
});

const profile = (bankStatus: string, extra: Partial<AccountProfile> = {}) => ({
  accountId: ACCOUNT_ID,
  businessType: 'RegisteredEntity',
  canEdit: false,
  locked: { legalName: null, companyNumber: null, vatNumber: null },
  branding: section('None', null),
  commercialRegister: section('None', null),
  bank: section(bankStatus, bankStatus === 'PendingReview'
    ? { iban: 'SA6380000000608010160016', ibanLast4: '0016', beneficiaryName: 'Mock', bankName: 'مصرف الراجحي', hasIbanLetter: true }
    : null),
  contact: { email: null, countryCode: null, phoneNumber: null },
  address: {},
  ...extra,
} as unknown as AccountProfile);

describe('ReviewAccountComponent pending profile changes (BUG-4199)', () => {
  let fixture: ComponentFixture<ReviewAccountComponent>;
  let getProfile: jasmine.Spy;
  let dialogOpen: jasmine.Spy;

  function setup(acc: AccountDetail, profileResponse: () => Observable<AccountProfile>) {
    getProfile = jasmine.createSpy('getProfile').and.callFake(profileResponse);
    TestBed.configureTestingModule({
      imports: [ReviewAccountComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: ACCOUNT_ID })), queryParamMap: of(convertToParamMap({})) } },
        { provide: AccountService, useValue: { getAccountById: () => of(acc), setTab: () => {} } },
        { provide: AccountProfileChangesService, useValue: { getProfile } },
        { provide: LoginService, useValue: { permissions: signal(['Accounts.View', 'Accounts.Review']), sidebar: signal([]) } },
        { provide: PermissionService, useValue: { has: () => true } },
        { provide: PageTitleOverrideService, useValue: { set: () => {}, clear: () => {} } },
        { provide: CopyService, useValue: { copy: () => true } },
        { provide: SanctionDialogsService, useValue: {} },
        { provide: ToastrService, useValue: { success: () => {}, error: () => {}, warning: () => {} } },
      ],
    });
    fixture = TestBed.createComponent(ReviewAccountComponent);
    // MaterialModule (imported by the component) gives it its own MatDialog — spy on that instance.
    const dialog = (fixture.componentInstance as unknown as { dialog: MatDialog }).dialog;
    dialogOpen = spyOn(dialog, 'open').and.returnValue({ afterClosed: () => of(undefined) } as any);
    fixture.detectChanges();
  }

  const el = () => fixture.nativeElement as HTMLElement;
  const updateButton = () => el().querySelector<HTMLButtonElement>('.ra-bank-update')!;
  const pendingBoxes = () => Array.from(el().querySelectorAll<HTMLElement>('.ra-pending'));

  afterEach(() => fixture?.destroy());

  it('a pending IBAN: the bank card says so, with the new IBAN and a link to the review screen', () => {
    setup(account(), () => of(profile('PendingReview')));
    expect(getProfile).toHaveBeenCalledOnceWith(ACCOUNT_ID);
    const boxes = pendingBoxes();
    expect(boxes.length).toBe(1);
    expect(boxes[0].textContent).toContain('d3.reviewAccount.pendingChanges.bankTitle');
    expect(boxes[0].textContent).toContain('SA6380000000608010160016');
    expect(boxes[0].textContent).toContain('مصرف الراجحي');
    const link = boxes[0].querySelector<HTMLAnchorElement>('a.ra-pending-link')!;
    expect(link.getAttribute('href')).toContain(`/account-management/profile-changes/${ACCOUNT_ID}`);
    expect(link.getAttribute('href')).toContain('tab=profile-changes');
    // The approved IBAN is still shown as the current one.
    expect(el().textContent).toContain('SA2280000119608016379024');
  });

  it('a pending IBAN: "request a bank account update" is locked, explained, and opens nothing', () => {
    setup(account(), () => of(profile('PendingReview')));
    expect(updateButton().disabled).toBeTrue();
    expect(el().querySelector('#ra-bank-update-note')!.textContent).toContain('d3.reviewAccount.bankUpdate.alreadyPending');
    fixture.componentInstance.openRequestBankUpdate();
    expect(dialogOpen).not.toHaveBeenCalled();
  });

  for (const status of ['None', 'Approved', 'Rejected']) {
    it(`bank change ${status}: no notice and the button works as before`, () => {
      setup(account(), () => of(profile(status)));
      expect(pendingBoxes().length).toBe(0);
      expect(updateButton().disabled).toBeFalse();
      updateButton().click();
      expect(dialogOpen).toHaveBeenCalledTimes(1);
    });
  }

  for (const status of [403, 404, 500]) {
    it(`profile-changes fails with ${status}: the page shows as before`, () => {
      setup(account(), () => throwError(() => new HttpErrorResponse({ status })));
      expect(pendingBoxes().length).toBe(0);
      expect(updateButton().disabled).toBeFalse();
      expect(el().textContent).toContain('SA2280000119608016379024');
    });
  }

  it('an account that is not approved yet: profile-changes is not requested', () => {
    setup(account({ onboardingStatus: 'PendingReview' } as Partial<AccountDetail>), () => of(profile('PendingReview')));
    expect(getProfile).not.toHaveBeenCalled();
    expect(pendingBoxes().length).toBe(0);
  });

  it('pending trade identity and commercial register changes are flagged in their own cards', () => {
    setup(account(), () => of(profile('None', {
      branding: section('PendingReview', { tradeNameAr: 'جديد', tradeNameEn: 'New', logoUrl: null }),
      commercialRegister: section('PendingReview', { hasCertificate: true, expiryDate: '2027-12-01' }),
    } as Partial<AccountProfile>)));
    const text = pendingBoxes().map(b => b.textContent).join(' ');
    expect(pendingBoxes().length).toBe(2);
    expect(text).toContain('d3.reviewAccount.pendingChanges.brandingTitle');
    expect(text).toContain('d3.reviewAccount.pendingChanges.commercialRegisterTitle');
    expect(updateButton().disabled).toBeFalse();
  });

  it('a language switch reloads the account but does not request profile-changes again', () => {
    setup(account(), () => of(profile('PendingReview')));
    fixture.componentInstance.reloadAccount();
    fixture.detectChanges();
    expect(getProfile).toHaveBeenCalledTimes(1);
    expect(pendingBoxes().length).toBe(1);
  });
});

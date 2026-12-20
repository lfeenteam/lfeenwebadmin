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

import { PlatformOfferDetailComponent } from './platform-offer-detail.component';
import { PlatformOffersService } from './services/platform-offers.service';
import { PlatformOfferDetail } from './interfaces/platform-offer.model';
import { LoginService } from '../../services/login/login.service';
import { CoreService } from 'src/app/services/core.service';
import { CopyService } from '../../services/copy.service';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';

const OFFER = {
  id: 153,
  internalNameAr: 'عرض',
  internalNameEn: 'Offer',
  triggerType: 'Automatic',
  discountType: 'Percentage',
  discountValue: 10,
  appliedTo: 'AllUnits',
  isActive: true,
  isExpired: false,
  statusEn: 'Active',
  totalRedemptions: 0,
  offerUnits: [],
  exclusionPeriods: [],
  offerTerms: [],
  customMessages: [],
} as unknown as PlatformOfferDetail;

const fail = (status: number, error: unknown) => throwError(() => new HttpErrorResponse({ status, error }));
const GONE = () => fail(404, { success: false, errorCode: 'OFFER_NOT_FOUND', message: 'العرض غير موجود.' });

describe('PlatformOfferDetailComponent — offer deleted from another tab (BUG-4375)', () => {
  let fixture: ComponentFixture<PlatformOfferDetailComponent>;
  let get: jasmine.Spy;
  let toastError: jasmine.Spy;

  function setup(action: () => Observable<boolean>, getAfter: () => Observable<PlatformOfferDetail>) {
    let gets = 0;
    get = jasmine.createSpy('get').and.callFake(() => (++gets === 1 ? of(OFFER) : getAfter()));
    toastError = jasmine.createSpy('error');
    TestBed.configureTestingModule({
      imports: [PlatformOfferDetailComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: '153' })) } },
        { provide: PlatformOffersService, useValue: { get, stats: () => of(null), setActive: action, delete: action } },
        {
          provide: LoginService,
          useValue: {
            permissions: signal(['PlatformOffers.View', 'PlatformOffers.Deactivate', 'PlatformOffers.Activate', 'PlatformOffers.Delete']),
            sidebar: signal([]),
          },
        },
        { provide: CoreService, useValue: { getOptionsSignal: () => signal({ dir: 'rtl' }) } },
        { provide: MatDialog, useValue: { open: () => ({ afterClosed: () => of(true) }) } },
        { provide: ToastrService, useValue: { success: () => {}, error: toastError } },
        { provide: CopyService, useValue: { copy: () => {} } },
      ],
    });
    fixture = TestBed.createComponent(PlatformOfferDetailComponent);
    fixture.detectChanges();
  }

  it('deactivate → 404: shows the "offer not found" state instead of the dead offer', () => {
    setup(GONE, () => fail(404, { errorCode: 'OFFER_NOT_FOUND' }));
    fixture.componentInstance.toggle(OFFER);
    fixture.detectChanges();
    expect(toastError).toHaveBeenCalledWith('d3.platformOffers.notFoundTitle');
    expect(get).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.notFound()).toBeTrue();
    expect(fixture.componentInstance.busy()).toBeFalse();
  });

  it('delete → 404: same — reload and show "not found"', () => {
    setup(GONE, () => fail(404, { errorCode: 'OFFER_NOT_FOUND' }));
    fixture.componentInstance.remove();
    fixture.detectChanges();
    expect(get).toHaveBeenCalledTimes(2);
    expect(fixture.componentInstance.notFound()).toBeTrue();
  });

  it('any other error keeps the old behaviour: toast only, no reload', () => {
    setup(() => fail(400, { message: 'لا يمكن حذف عرض نشط' }), () => of(OFFER));
    fixture.componentInstance.remove();
    fixture.detectChanges();
    expect(toastError).toHaveBeenCalledWith('لا يمكن حذف عرض نشط');
    expect(get).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.notFound()).toBeFalse();
  });
});

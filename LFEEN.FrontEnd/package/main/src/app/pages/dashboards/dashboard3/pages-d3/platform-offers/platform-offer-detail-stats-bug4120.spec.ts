import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Observable, Subject, of, throwError } from 'rxjs';

import { PlatformOfferDetailComponent } from './platform-offer-detail.component';
import { PlatformOffersService } from './services/platform-offers.service';
import { PlatformOfferDetail, PlatformOfferStatistics } from './interfaces/platform-offer.model';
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
  totalRedemptions: 4,
  offerUnits: [],
  exclusionPeriods: [],
  offerTerms: [],
  customMessages: [],
} as unknown as PlatformOfferDetail;

const STATS: PlatformOfferStatistics = {
  totalRedemptions: 4,
  dailyRedemptions: 1,
  remainingUsage: null,
  totalSalesAmount: 1000,
  uniqueCustomersCount: 3,
  totalUnitsCount: 2,
  totalDiscountAmount: 100,
  currentMonthRedemptions: 3,
  previousMonthRedemptions: 1,
  growthPercentage: 200,
  dominantPaymentMethod: null,
  topUnits: [],
  redemptionsByDay: [],
};

const err = (status: number) => throwError(() => new HttpErrorResponse({ status }));

describe('PlatformOfferDetailComponent statistics tab (BUG-4120)', () => {
  let fixture: ComponentFixture<PlatformOfferDetailComponent>;
  let stats: jasmine.Spy<(id: number) => Observable<PlatformOfferStatistics>>;
  let get: jasmine.Spy<(id: number) => Observable<PlatformOfferDetail>>;
  const permissions = signal<string[]>([]);

  function setup(perms: string[], statsResponse: () => Observable<PlatformOfferStatistics> = () => of(STATS)) {
    permissions.set(perms);
    get = jasmine.createSpy('get').and.callFake(() => of(OFFER));
    stats = jasmine.createSpy('stats').and.callFake(statsResponse);
    TestBed.configureTestingModule({
      imports: [PlatformOfferDetailComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: '153' })) } },
        { provide: PlatformOffersService, useValue: { get, stats } },
        { provide: LoginService, useValue: { permissions, sidebar: signal([]) } },
        { provide: CoreService, useValue: { getOptionsSignal: () => signal({ dir: 'rtl' }) } },
        { provide: MatDialog, useValue: {} },
        { provide: ToastrService, useValue: { success: () => {}, error: () => {} } },
        { provide: CopyService, useValue: { copy: () => {} } },
      ],
    });
    fixture = TestBed.createComponent(PlatformOfferDetailComponent);
    fixture.detectChanges();
  }

  const el = () => fixture.nativeElement as HTMLElement;
  const tabButtons = () => Array.from(el().querySelectorAll<HTMLButtonElement>('.po-dtabs [role="tab"]'));
  const openStatistics = () => {
    tabButtons()[4].click();
    fixture.detectChanges();
  };
  const pane = () => el().querySelector('.po-pane') as HTMLElement;

  it('without PlatformOffers.ViewUsage: no statistics tab and the stats are never requested', () => {
    setup(['PlatformOffers.View']);
    expect(tabButtons().length).toBe(4);
    expect(tabButtons().map((b) => b.textContent?.trim())).not.toContain('d3.platformOffers.tabs.statistics');
    expect(stats).not.toHaveBeenCalled();
  });

  it('with ViewUsage: the stats are only requested once the tab is opened, then shown', () => {
    setup(['PlatformOffers.View', 'PlatformOffers.ViewUsage']);
    expect(tabButtons().length).toBe(5);
    expect(stats).not.toHaveBeenCalled();
    openStatistics();
    expect(stats).toHaveBeenCalledOnceWith(153);
    expect(pane().querySelector('.po-stats')).not.toBeNull();
    expect(pane().querySelector('.spinner')).toBeNull();
    // Switching tabs back and forth does not request them again.
    tabButtons()[0].click();
    fixture.detectChanges();
    openStatistics();
    expect(stats).toHaveBeenCalledTimes(1);
  });

  it('shows a spinner only while the request is in flight', () => {
    const pending = new Subject<PlatformOfferStatistics>();
    setup(['PlatformOffers.View', 'PlatformOffers.ViewUsage'], () => pending);
    openStatistics();
    expect(pane().querySelector('.spinner')).not.toBeNull();
    pending.next(STATS);
    pending.complete();
    fixture.detectChanges();
    expect(pane().querySelector('.spinner')).toBeNull();
    expect(pane().querySelector('.po-stats')).not.toBeNull();
  });

  it('a 500 shows an error with a retry button that requests again', () => {
    let calls = 0;
    setup(['PlatformOffers.View', 'PlatformOffers.ViewUsage'], () => (++calls === 1 ? err(500) : of(STATS)));
    openStatistics();
    expect(pane().querySelector('.spinner')).toBeNull();
    expect(pane().querySelector('[role="alert"]')).not.toBeNull();
    const retry = pane().querySelector<HTMLButtonElement>('[role="alert"] button')!;
    expect(retry.textContent).toContain('d3.platformOffers.retry');
    retry.click();
    fixture.detectChanges();
    expect(stats).toHaveBeenCalledTimes(2);
    expect(pane().querySelector('.po-stats')).not.toBeNull();
  });

  it('a 403 (permission removed on the server) shows the no-permission message, no spinner or retry', () => {
    setup(['PlatformOffers.View', 'PlatformOffers.ViewUsage'], () => err(403));
    openStatistics();
    expect(pane().querySelector('.spinner')).toBeNull();
    expect(pane().textContent).toContain('d3.platformOffers.stats.noPermission');
    expect(pane().querySelector('button')).toBeNull();
  });

  it('a silent reload (after activate/deactivate) refreshes stats already open, keeping them if it fails', () => {
    let calls = 0;
    setup(['PlatformOffers.View', 'PlatformOffers.ViewUsage'], () => (++calls === 1 ? of(STATS) : err(500)));
    openStatistics();
    fixture.componentInstance.load(true);
    fixture.detectChanges();
    expect(get).toHaveBeenCalledTimes(2);
    expect(stats).toHaveBeenCalledTimes(2);
    expect(pane().querySelector('.po-stats')).not.toBeNull();
    expect(pane().querySelector('[role="alert"]')).toBeNull();
  });

  it('a reload never requests stats that were not opened', () => {
    setup(['PlatformOffers.View', 'PlatformOffers.ViewUsage']);
    fixture.componentInstance.load(true);
    fixture.detectChanges();
    expect(stats).not.toHaveBeenCalled();
  });

  it('if ViewUsage is removed while the tab is open, the page falls back to overview', () => {
    setup(['PlatformOffers.View', 'PlatformOffers.ViewUsage']);
    openStatistics();
    permissions.set(['PlatformOffers.View']);
    fixture.detectChanges();
    expect(tabButtons().length).toBe(4);
    expect(pane().querySelector('.po-grid3')).not.toBeNull();
  });
});

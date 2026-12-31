import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject } from 'rxjs';
import { LoginService } from '../../../../../services/login/login.service';
import { RideTripRefundPage } from '../../../interfaces/ride-trip-refunds.model';
import { RideRatingDisputesApi, RideRatingDisputesLocalService } from '../../../services/ride-rating-disputes.service';
import { RideSupportApi, RideSupportLocalService } from '../../../services/ride-support.service';
import { RideTripRefundsApi, RideTripRefundsLocalService } from '../../../services/ride-trip-refunds.service';
import { RideSupportComponent, readSupportSection } from '../ride-support.component';
import { RideTripRefundDetailComponent } from './detail/ride-trip-refund-detail.component';
import { RideTripRefundsComponent, readRefundsState } from './ride-trip-refunds.component';

const WAIT = 300;

describe('readRefundsState (TAS-4090)', () => {
  it('opens "all", no search, page 1 for missing or unknown values; a search needs 4 characters', () => {
    expect(readRefundsState({})).toEqual({ status: 'all', number: '', page: 1 });
    expect(readRefundsState({ status: 'weird', number: 'RF', page: '-1' })).toEqual({ status: 'all', number: '', page: 1 });
    expect(readRefundsState({ status: 'failed', number: 'RF-9FC7', page: '2' })).toEqual({ status: 'failed', number: 'RF-9FC7', page: 2 });
  });

  it('the support page knows the new tab', () => {
    expect(readSupportSection({ tab: 'refunds' })).toBe('refunds');
    expect(readSupportSection({ tab: 'disputes' })).toBe('disputes');
    expect(readSupportSection({})).toBe('cases');
  });
});

describe('RideTripRefundsComponent: the tab (TAS-4090)', () => {
  let fixture: ComponentFixture<RideTripRefundsComponent>;
  let navigate: jasmine.Spy;
  const el = (): HTMLElement => fixture.nativeElement;

  function setup(params = {}) {
    navigate = jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true));
    TestBed.configureTestingModule({
      imports: [RideTripRefundsComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideTripRefundsApi, useValue: new RideTripRefundsLocalService() },
        { provide: ActivatedRoute, useValue: { queryParams: new BehaviorSubject(params) } },
        { provide: Router, useValue: { navigate } },
      ],
    });
    fixture = TestBed.createComponent(RideTripRefundsComponent);
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
  }

  it('opens on "All" (the first tab): the four counts, the oldest line, and every request', fakeAsync(() => {
    setup();
    const values = Array.from(el().querySelectorAll('.rs-kpi-value')).map((v) => v.textContent?.trim());
    expect(values).toEqual(['2', '1', '1', '1']);
    expect(el().querySelector('.rtr-oldest')).not.toBeNull();
    const tabs = Array.from(el().querySelectorAll('.rs-tab'));
    // Untranslated in the test, the filter shows its key ("all").
    expect(tabs[0].textContent?.trim()).toBe('all');
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(el().querySelectorAll('tbody tr').length).toBe(7);
    discardPeriodicTasks();
  }));

  it('"Waiting on support" keeps the new and in-review requests, oldest first', fakeAsync(() => {
    setup({ status: 'active' });
    const rows = Array.from(el().querySelectorAll('tbody tr'));
    expect(rows.map((r) => r.querySelector('.rtr-number')?.textContent?.trim())).toEqual(['RF-9FC794B6', 'RF-2A71C0D3', 'RF-7B3E11A9']);
    discardPeriodicTasks();
  }));

  it('shows the riyal sign after every amount, never "ر.س"', fakeAsync(() => {
    setup();
    const rows = Array.from(el().querySelectorAll('tbody tr'));
    expect(rows.every((r) => !!r.querySelector('.rtr-amount app-ride-riyal'))).toBeTrue();
    expect(el().textContent).not.toContain('ر.س');
    discardPeriodicTasks();
  }));

  it('reports the waiting count (new + in review + second approval + not sent) to the page\'s tab', fakeAsync(() => {
    setup();
    const seen: number[] = [];
    fixture.componentInstance.waitingCount.subscribe((n) => seen.push(n));
    fixture.componentInstance.load(true);
    tick(WAIT);
    expect(seen).toEqual([5]);
    discardPeriodicTasks();
  }));

  it('a filter and a row navigate; the search waits for 4 characters', fakeAsync(() => {
    setup();
    fixture.componentInstance.setFilter('failed');
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { status: 'failed', page: null } }));
    (el().querySelector('tbody tr') as HTMLElement).click();
    expect(navigate).toHaveBeenCalledWith(['refunds', jasmine.any(String)], jasmine.anything());

    navigate.calls.reset();
    fixture.componentInstance.onSearchInput('rf');
    tick(500);
    expect(navigate).not.toHaveBeenCalled();
    fixture.componentInstance.onSearchInput('rf-9fc7');
    tick(500);
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { number: 'RF-9FC7', page: null } }));
    discardPeriodicTasks();
  }));
});

describe('RideTripRefundDetailComponent (TAS-4090)', () => {
  let fixture: ComponentFixture<RideTripRefundDetailComponent>;
  let component: RideTripRefundDetailComponent;
  let api: RideTripRefundsLocalService;
  let toastr: jasmine.SpyObj<ToastrService>;
  let permissions: WritableSignal<string[]>;
  const el = (): HTMLElement => fixture.nativeElement;

  function idOf(number: string): string {
    let page: RideTripRefundPage | undefined;
    api.list({ status: 'all', pageNumber: 1, pageSize: 50 }).subscribe((p) => (page = p));
    tick(WAIT);
    return page!.items.find((r) => r.number === number)!.refundId;
  }

  function setup(number: string, perms = ['RideSupport.View', 'RideRefunds.Approve'], admin = 'سارة') {
    api = new RideTripRefundsLocalService();
    api.adminName = admin;
    const id = idOf(number);
    permissions = signal(perms);
    toastr = jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']);
    TestBed.configureTestingModule({
      imports: [RideTripRefundDetailComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideTripRefundsApi, useValue: api },
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ refundId: id })) } },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true)) } },
        { provide: ToastrService, useValue: toastr },
        { provide: LoginService, useValue: { permissions } },
      ],
    });
    fixture = TestBed.createComponent(RideTripRefundDetailComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
  }

  const buttons = () => Array.from(el().querySelectorAll('.rtrd-buttons button')).map((b) => b.textContent?.trim() ?? '');

  it('a new request: "Take" and "Reject" only, and the three amounts with the riyal sign', fakeAsync(() => {
    setup('RF-9FC794B6');
    expect(buttons().some((t) => t.includes('decide.take'))).toBeTrue();
    expect(buttons().some((t) => t.includes('decide.reject'))).toBeTrue();
    expect(buttons().some((t) => t.includes('decide.approve'))).toBeFalse();
    expect(el().querySelectorAll('.rtrd-figure app-ride-riyal').length).toBe(3);
    discardPeriodicTasks();
  }));

  it('without RideRefunds.Approve the page is view-only: no decision buttons at all', fakeAsync(() => {
    setup('RF-9FC794B6', ['RideSupport.View']);
    expect(el().querySelector('.rtrd-buttons')).toBeNull();
    expect(el().querySelector('.rsd-viewonly')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('take → approve 80 SAR → waits for a second admin (the amount above 50 SAR)', fakeAsync(() => {
    setup('RF-2A71C0D3');
    component.take();
    tick(WAIT);
    fixture.detectChanges();
    expect(component.detail()!.canDecide).toBeTrue();
    component.openForm('approve');
    component.onAmount('80');
    fixture.detectChanges();
    expect(component.needsSecond()).toBeTrue();
    component.submitApprove();
    tick(WAIT);
    fixture.detectChanges();
    expect(component.refund()!.statusKey).toBe('awaiting_approval');
    expect(toastr.success).toHaveBeenCalledWith('d3.ride.support.refunds.detail.done.approvedAwaiting');
    // The same admin can't confirm their own approval.
    expect(component.detail()!.canConfirm).toBeFalse();
    discardPeriodicTasks();
  }));

  it('approve checks the amount and the captain\'s note before sending', fakeAsync(() => {
    setup('RF-7B3E11A9', undefined, 'أحمد الزهراني');
    component.openForm('approve');
    component.onAmount('99');
    component.submitApprove();
    expect(component.amountError()).toBeTruthy();
    component.onAmount('20');
    component.onCaptain('5');
    component.submitApprove();
    expect(component.noteError()).toBeTruthy();
    expect(component.busy()).toBeFalse();
    discardPeriodicTasks();
  }));

  it('the second admin confirms with two clicks, and the refund is sent', fakeAsync(() => {
    setup('RF-C04D5E62', undefined, 'سارة');
    expect(component.detail()!.canConfirm).toBeTrue();
    component.press('confirm');
    expect(component.armed()).toBe('confirm');
    expect(component.refund()!.statusKey).toBe('awaiting_approval');
    component.press('confirm');
    tick(WAIT);
    expect(component.refund()!.statusKey).toBe('refunded');
    discardPeriodicTasks();
  }));

  it('reject needs a reason', fakeAsync(() => {
    setup('RF-9FC794B6');
    component.openForm('reject');
    component.submitReject();
    expect(component.rejectionError()).toBeTruthy();
    component.onReason('amount_correct');
    component.submitReject();
    tick(WAIT);
    expect(component.refund()!.statusKey).toBe('rejected');
    discardPeriodicTasks();
  }));
});

describe('RideSupportComponent: the refunds tab (TAS-4090)', () => {
  function setup(withRefunds: boolean) {
    TestBed.configureTestingModule({
      imports: [RideSupportComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideSupportApi, useValue: new RideSupportLocalService() },
        { provide: RideRatingDisputesApi, useValue: new RideRatingDisputesLocalService() },
        ...(withRefunds ? [{ provide: RideTripRefundsApi, useValue: new RideTripRefundsLocalService() }] : []),
        { provide: ActivatedRoute, useValue: { queryParams: new BehaviorSubject({}) } },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true)) } },
      ],
    });
    const fixture = TestBed.createComponent(RideSupportComponent);
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
    return fixture;
  }

  it('shows the tab with the waiting count when the refunds source is there', fakeAsync(() => {
    const fixture = setup(true);
    const tabs = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.rsp-section'));
    expect(tabs.length).toBe(4);
    expect(tabs[3].textContent).toContain('d3.ride.support.sections.refunds');
    expect(tabs[3].querySelector('.rsp-section-count')?.textContent?.trim()).toBe('5');
    discardPeriodicTasks();
  }));

  it('keeps the page exactly as it was without it (three tabs)', fakeAsync(() => {
    const fixture = setup(false);
    expect((fixture.nativeElement as HTMLElement).querySelectorAll('.rsp-section').length).toBe(3);
    discardPeriodicTasks();
  }));
});

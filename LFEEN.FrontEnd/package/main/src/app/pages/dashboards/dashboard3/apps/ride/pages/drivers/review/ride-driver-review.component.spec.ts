import { HttpErrorResponse } from '@angular/common/http';
import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { LoginService } from '../../../../../services/login/login.service';
import { RideDriversApi, RideDriversLocalService, RideDriversQueue } from '../../../services/ride-drivers.service';
import { RideDriverReviewComponent } from './ride-driver-review.component';

const WAIT = 350;

describe('RideDriverReviewComponent (TAS-3518)', () => {
  let fixture: ComponentFixture<RideDriverReviewComponent>;
  let component: RideDriverReviewComponent;
  let api: RideDriversLocalService;
  let params: BehaviorSubject<ReturnType<typeof convertToParamMap>>;
  let permissions: WritableSignal<string[]>;
  let navigate: jasmine.Spy;

  const el = (): HTMLElement => fixture.nativeElement;
  const doc = () => document;

  function setup(driverId: string, opts: { review?: boolean; queue?: string[]; before?: (api: RideDriversLocalService) => void } = {}) {
    params = new BehaviorSubject(convertToParamMap({ driverId }));
    api = new RideDriversLocalService();
    opts.before?.(api);
    permissions = signal(opts.review === false ? ['RideDrivers.View'] : ['RideDrivers.View', 'RideDrivers.Review']);
    navigate = jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true));

    TestBed.configureTestingModule({
      imports: [RideDriverReviewComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideDriversApi, useValue: api },
        { provide: ActivatedRoute, useValue: { paramMap: params } },
        { provide: Router, useValue: { navigate } },
        { provide: LoginService, useValue: { permissions } },
      ],
    });
    if (opts.queue) TestBed.inject(RideDriversQueue).set(opts.queue, 'pending_review', { status: null });
    fixture = TestBed.createComponent(RideDriverReviewComponent);
    component = fixture.componentInstance;
    // Permissions are what is tested here, whatever RIDE_DRIVERS_LOCAL_DATA is set to.
    (component as any).localData = false;
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
  }

  function settle() {
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
    tick(WAIT); // the silent reload after a decision
    fixture.detectChanges();
  }

  it('shows identity from Nafath, the vehicle and the 9 documents in 3 groups', fakeAsync(() => {
    setup('d-1001');
    expect(component.status()).toBe('ready');
    expect(el().querySelectorAll('.rdr-group').length).toBe(3);
    expect(el().querySelectorAll('.rdr-doc').length).toBe(9);
    expect(el().querySelectorAll('.rdr-group')[2].querySelectorAll('.rdr-doc').length).toBe(4);
    expect(el().querySelector('.rdr-renewal')).not.toBeNull();
    expect(component.readiness().ready).toBeTrue();
    // The decision buttons live in the sticky header; there is no floating footer any more.
    expect(el().querySelector('.rdr-hero .rdr-actions')).not.toBeNull();
    expect(el().querySelector('.rdr-bar')).toBeNull();
    expect(component.stages().map((s) => s.done)).toEqual([true, true, true, false]);
    flush();
  }));

  it('approves after a confirmation, then offers the next request', fakeAsync(() => {
    setup('d-1001', { queue: ['d-1001', 'd-1002'] });
    const spy = spyOn(api, 'approve').and.callThrough();
    component.openConfirm('approve');
    fixture.detectChanges();
    expect(spy).not.toHaveBeenCalled();
    (doc().querySelector('.rd-dialog .rd-dialog-actions .rd-btn:not(.rd-btn-ghost)') as HTMLElement).click();
    expect(component.busy()).toBeTrue();
    settle();
    expect(spy).toHaveBeenCalledWith('d-1001');
    expect(component.confirmDialog()).toBeNull();
    expect(component.success()?.next).toBe('d-1002');
    expect(component.detail()?.statusKey).toBe('approved');
    expect(TestBed.inject(RideDriversQueue).neighbors('d-1001').position).toBe(0); // left the queue
    (el().querySelector('.rdr-success-next') as HTMLElement).click();
    expect(navigate).toHaveBeenCalledWith(['..', 'd-1002'], jasmine.anything());
    flush();
  }));

  it('requires a reason (≤ 500) before rejecting, and keeps a draft', fakeAsync(() => {
    setup('d-1002');
    const spy = spyOn(api, 'reject').and.callThrough();
    component.openReason('reject');
    component.submitReason();
    expect(component.reasonError()).toBe('d3.ride.drivers.errors.reasonRequired');
    component.onReasonInput('x'.repeat(501));
    component.submitReason();
    expect(component.reasonError()).toBe('d3.ride.drivers.errors.reasonTooLong');
    expect(spy).not.toHaveBeenCalled();
    component.onReasonInput('بيانات المركبة لا تطابق الاستمارة.');
    component.closeReason();
    component.openReason('reject');
    expect(component.reasonText()).toBe('بيانات المركبة لا تطابق الاستمارة.');
    component.submitReason();
    settle();
    expect(spy).toHaveBeenCalledWith('d-1002', 'بيانات المركبة لا تطابق الاستمارة.');
    expect(component.detail()?.statusKey).toBe('rejected');
    flush();
  }));

  it('warns that rejecting one document sends the request back, and marks only that document', fakeAsync(() => {
    setup('d-1002');
    component.openReason('rejectDocument', 'vehicle_side');
    fixture.detectChanges();
    expect(doc().querySelector('.rd-dialog .rd-alert.is-warn')).not.toBeNull();
    component.onReasonInput('الصورة غير واضحة');
    component.submitReason();
    settle();
    const d = component.detail()!;
    expect(d.statusKey).toBe('rejected');
    expect(d.documents.filter((x) => x.isRejected).map((x) => x.type)).toEqual(['vehicle_side']);
    flush();
  }));

  it('shows the server message as is when a step is refused (409)', fakeAsync(() => {
    setup('d-1003'); // licence expired while waiting
    component.openConfirm('approve');
    component.submitConfirm();
    settle();
    expect(component.dialogError()).toBe('انتهت صلاحية مستند أثناء الانتظار؛ لا يمكن الاعتماد.');
    expect(component.confirmDialog()).not.toBeNull();
    expect(el().querySelector('.rd-alert.is-warn')).not.toBeNull(); // the expired banner on the page
    flush();
  }));

  it('puts a reason error from the server under the field', fakeAsync(() => {
    setup('d-1002');
    spyOn(api, 'reject').and.returnValue(throwError(() => new HttpErrorResponse({ status: 400, error: { errorCode: 'DRIVER_PROFILE_REASON_REQUIRED', message: 'السبب مطلوب.' } })));
    component.openReason('reject');
    component.onReasonInput('سبب');
    component.submitReason();
    fixture.detectChanges();
    expect(component.reasonError()).toBe('السبب مطلوب.');
    expect(component.reasonDialog()).not.toBeNull();
    flush();
  }));

  it('accepts a waiting renewal from its document card', fakeAsync(() => {
    setup('d-1001');
    const spy = spyOn(api, 'approveRenewal').and.callThrough();
    component.openConfirm('approveRenewal', 'vehicle_insurance');
    component.submitConfirm();
    settle();
    expect(spy).toHaveBeenCalledWith('d-1001', 'vehicle_insurance');
    expect(component.pendingRenewals().length).toBe(0);
    flush();
  }));

  it('offers suspend for an approved captain and reinstate for a suspended one', fakeAsync(() => {
    setup('d-1006');
    expect(component.canSuspend()).toBeTrue();
    expect(component.canApprove()).toBeFalse();
    component.openReason('suspend');
    component.onReasonInput('داخلي');
    component.submitReason();
    settle();
    expect(component.detail()?.statusKey).toBe('suspended');
    expect(component.canReinstate()).toBeTrue();
    flush();
  }));

  it('is view-only without RideDrivers.Review', fakeAsync(() => {
    setup('d-1001', { review: false });
    expect(component.canReview()).toBeFalse();
    expect(el().querySelector('.rdr-actions')).toBeNull();
    expect(el().querySelector('.rdr-doc-reject')).toBeNull();
    expect(el().querySelectorAll('.rdr-doc .rdr-doc-main').length).toBe(9); // view only
    flush();
  }));

  it('keeps a deleted account read-only with its decision log', fakeAsync(() => {
    setup('d-1008');
    expect(component.statusKey()).toBe('closed');
    expect(component.hasDecisions()).toBeFalse();
    expect(el().querySelector('.rd-alert.is-info')).not.toBeNull();
    flush();
  }));

  it('opens the first document by itself in the side viewer', fakeAsync(() => {
    spyOn(URL, 'createObjectURL').and.returnValue('blob:test');
    setup('d-1001');
    expect(component.viewer()?.type).toBe('driving_license');
    expect(el().querySelector('.rdr-viewer .rd-spinner')).not.toBeNull();
    tick(WAIT);
    fixture.detectChanges();
    expect(component.viewer()?.kind).toBe('pdf');
    expect(el().querySelector('.rdr-viewer iframe')).not.toBeNull();
    expect(el().querySelectorAll('.rdr-strip-item').length).toBe(9);
    flush();
  }));

  it('moves between documents with the arrows, the filmstrip and ← → keys', fakeAsync(() => {
    spyOn(URL, 'createObjectURL').and.returnValue('blob:test');
    const revoke = spyOn(URL, 'revokeObjectURL');
    setup('d-1001');
    tick(WAIT);
    component.openRelative(1);
    expect(component.viewer()?.type).toBe('personal_photo');
    expect(revoke).toHaveBeenCalledWith('blob:test'); // the previous file is let go
    tick(WAIT);
    fixture.detectChanges();
    (el().querySelectorAll('.rdr-strip-item')[5] as HTMLElement).click();
    expect(component.viewer()?.type).toBe('vehicle_front');
    tick(WAIT);
    // RTL: ← is the next document, → the previous one.
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(component.viewer()?.type).toBe('vehicle_side');
    tick(WAIT);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowRight' }));
    expect(component.viewer()?.type).toBe('vehicle_front');
    tick(WAIT);
    // Not while a dialog is open.
    component.openReason('reject');
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowLeft' }));
    expect(component.viewer()?.type).toBe('vehicle_front');
    flush();
  }));

  describe('vehicle category (TAS-3536)', () => {
    const cards = () => Array.from(el().querySelectorAll<HTMLElement>('.rdr-cat-card'));

    it('keeps the choice open while the category is missing, with the active categories only', fakeAsync(() => {
      setup('d-1002');
      expect(component.categoryMissing()).toBeTrue();
      expect(component.readiness().ready).toBeFalse();
      expect(component.readiness().category).toBeTrue();
      expect(component.stages()[1]).toEqual(jasmine.objectContaining({ key: 'vehicle', done: false, note: 'd3.ride.drivers.stages.noCategory' }));
      expect(el().querySelector('.rdr-cat-missing')).not.toBeNull();
      // Luxury is switched off, so not offered; nothing is chosen for the reviewer.
      expect(cards().map((c) => c.querySelector('strong')!.textContent!.trim())).toEqual(['اقتصادي', 'كومفورت', 'عائلي XL']);
      expect(el().querySelector('.rdr-cat-card.is-on')).toBeNull();
      expect(el().querySelector('.rdr-cat-picker .rd-btn-ghost')).toBeNull(); // no cancel: it must be set
      flush();
    }));

    it('sends the approve button to the vehicle card instead of the dialog', fakeAsync(() => {
      setup('d-1002');
      const approve = spyOn(api, 'approve').and.callThrough();
      (el().querySelector('.rdr-actions .rdr-primary') as HTMLElement).click();
      fixture.detectChanges();
      expect(component.confirmDialog()).toBeNull();
      expect(component.categoryAttention()).toBeTrue();
      expect(el().querySelector('.rdr-facts.is-attention')).not.toBeNull();
      expect(approve).not.toHaveBeenCalled();
      flush();
    }));

    it('asks for a choice, saves it, logs it, then lets the approval through', fakeAsync(() => {
      setup('d-1002');
      const set = spyOn(api, 'setVehicleCategory').and.callThrough();
      component.saveCategory();
      expect(component.categoryError()).toBe('d3.ride.drivers.errors.categoryPick');
      expect(set).not.toHaveBeenCalled();

      (cards()[1].querySelector('input') as HTMLInputElement).click();
      fixture.detectChanges();
      expect(component.pickedCategory()).toBe('comfort');
      expect(cards()[1].classList).toContain('is-on');
      (el().querySelector('.rdr-cat-picker button[type="submit"]') as HTMLElement).click();
      settle();
      expect(set).toHaveBeenCalledOnceWith('d-1002', 'comfort');
      expect(component.categoryKey()).toBe('comfort');
      expect(component.pickerVisible()).toBeFalse();
      expect(component.success()?.key).toBe('d3.ride.drivers.done.setCategory');
      expect(el().querySelector('.rdr-cat-chip')!.textContent).toContain('كومفورت');
      expect(component.detail()!.decisions[0]).toEqual(jasmine.objectContaining({ action: 'set_vehicle_category', categoryKey: 'comfort' }));
      expect(el().querySelector('.rdr-log')!.textContent).toContain('كومفورت');

      component.requestApprove();
      fixture.detectChanges();
      expect(component.confirmDialog()?.action).toBe('approve');
      expect(document.querySelector('.rd-dialog .rdr-confirm-sum')!.textContent).toContain('كومفورت');
      flush();
    }));

    it('changes a set category from the row, and can cancel', fakeAsync(() => {
      setup('d-1001');
      expect(component.pickerVisible()).toBeFalse();
      expect(el().querySelector('.rdr-cat-chip')!.textContent).toContain('اقتصادي');
      (el().querySelector('.rdr-cat-set') as HTMLElement).click();
      fixture.detectChanges();
      expect(component.pickerVisible()).toBeTrue();
      expect(el().querySelector('.rdr-cat-card.is-on')!.textContent).toContain('اقتصادي');
      (el().querySelector('.rdr-cat-picker .rd-btn-ghost') as HTMLElement).click();
      fixture.detectChanges();
      expect(component.pickerVisible()).toBeFalse();
      flush();
    }));

    it('shows a switched-off category refusal in the picker and refreshes the list', fakeAsync(() => {
      setup('d-1002');
      api.stopCategory('comfort'); // switched off while the page was open
      component.pickCategory('comfort');
      component.saveCategory();
      settle();
      expect(component.categoryError()).toBe('هذه الفئة غير متاحة؛ اختر فئة مفعّلة.');
      expect(component.pickedCategory()).toBeNull();
      expect(component.status()).toBe('ready'); // not the "not found" / error page
      expect(component.activeCategories().map((c) => c.key)).toEqual(['economy', 'family_xl']);
      expect(el().querySelector('.rdr-cat-picker .rd-alert')).not.toBeNull();
      flush();
    }));

    it('approves as before when no category is active, and points to the categories page', fakeAsync(() => {
      setup('d-1002', { before: (a) => ['economy', 'comfort', 'family_xl'].forEach((k) => a.stopCategory(k)) });
      expect(component.categoryMissing()).toBeFalse();
      expect(component.pickerVisible()).toBeFalse();
      expect(el().querySelector('.rdr-cat-note')).not.toBeNull();
      (el().querySelector('.rdr-cat-note button') as HTMLElement).click();
      expect(navigate).toHaveBeenCalledWith(['/d3/ride/zones'], { queryParams: { tab: 'categories' } });
      component.requestApprove();
      component.submitConfirm();
      settle();
      expect(component.detail()?.statusKey).toBe('approved');
      flush();
    }));

    it('uses a drop-down list beyond four active categories', fakeAsync(() => {
      const many = ['a', 'b', 'c', 'd', 'e'].map((key, i) => ({ key, nameAr: `فئة ${key}`, nameEn: key, seats: 4, sortOrder: i, isActive: true, updatedAtUtc: '' }));
      setup('d-1002', { before: (a) => spyOn(a, 'vehicleCategories').and.returnValue(of(many)) });
      expect(component.categoryCards()).toBeFalse();
      expect(el().querySelector('.rdr-cat-cards')).toBeNull();
      const select = el().querySelector('#rdr-cat-select') as HTMLSelectElement;
      expect(select.options.length).toBe(6); // the placeholder + 5
      select.value = 'c';
      select.dispatchEvent(new Event('change'));
      expect(component.pickedCategory()).toBe('c');
      flush();
    }));

    it('shows the category without a way to change it when view-only', fakeAsync(() => {
      setup('d-1001', { review: false });
      expect(el().querySelector('.rdr-cat-chip')).not.toBeNull();
      expect(el().querySelector('.rdr-cat-set')).toBeNull();
      expect(el().querySelector('.rdr-cat-picker')).toBeNull();
      flush();
    }));

    it('says the category comes after the vehicle for a captain without one', fakeAsync(() => {
      setup('d-1009');
      expect(component.categoryMissing()).toBeFalse();
      expect(el().querySelector('.rdr-cat-after')).not.toBeNull();
      expect(el().querySelector('.rdr-cat-picker')).toBeNull();
      flush();
    }));
  });

  it('shows "not found" for an unknown captain', fakeAsync(() => {
    setup('nope');
    expect(component.status()).toBe('notFound');
    expect(el().querySelector('.rd-blocker')).not.toBeNull();
    flush();
  }));
});

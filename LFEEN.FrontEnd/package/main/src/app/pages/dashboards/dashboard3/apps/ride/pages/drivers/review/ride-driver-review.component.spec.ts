import { HttpErrorResponse } from '@angular/common/http';
import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, flush, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BehaviorSubject, of, throwError, timer } from 'rxjs';
import { map, switchMap } from 'rxjs/operators';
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

  function setup(driverId: string, opts: { review?: boolean; queue?: string[]; view?: 'approvals' | 'captains'; before?: (api: RideDriversLocalService) => void } = {}) {
    params = new BehaviorSubject(convertToParamMap({ driverId }));
    api = new RideDriversLocalService();
    opts.before?.(api);
    permissions = signal(opts.review === false ? ['RideDrivers.View'] : ['RideDrivers.View', 'RideDrivers.Review']);
    navigate = jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true));

    TestBed.configureTestingModule({
      imports: [RideDriverReviewComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideDriversApi, useValue: api },
        { provide: ActivatedRoute, useValue: { paramMap: params, snapshot: { data: opts.view ? { driversView: opts.view } : {} } } },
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
    // The waiting renewal is a decision bar at the top, not a block inside the document list.
    expect(el().querySelector('.rdr-todo')).not.toBeNull();
    expect(el().querySelector('.rdr-doc-note')).not.toBeNull();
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

  describe('BUG-5289: a captain whose Lfeen account is blocked / deleted', () => {
    /** d-1006 is approved; the backend answers account_inactive for a Blocked / Deleted account. */
    const inactive = (accountStatus: string) => (a: RideDriversLocalService) => {
      const d = (a as any).drivers.find((x: { driverId: string }) => x.driverId === 'd-1006');
      Object.assign(d, { statusKey: 'account_inactive', accountStatus, canTakeTrips: false });
    };
    /** The header pill shows a translated name (never the raw key), so give it the two names. */
    function withStatusNames() {
      const t = TestBed.inject(TranslateService);
      t.setTranslation('en', { d3: { ride: { drivers: { status: { account_inactive: 'Account blocked', account_deleted: 'Account deleted' } } } } }, true);
      t.use('en');
      fixture.detectChanges();
    }

    it('says the account is blocked, never "can take trips", and offers no suspend', fakeAsync(() => {
      setup('d-1006', { before: inactive('Blocked') });
      withStatusNames();
      expect(component.statusDisplayKey()).toBe('account_inactive');
      const pill = el().querySelector('.rdr-title-row .rd-pill')!;
      expect(pill.textContent!.trim()).toBe('Account blocked');
      expect(pill.classList).toContain('is-bad');
      const facts = el().querySelector('.rdr-hero-facts')!.textContent!;
      expect(facts).toContain('d3.ride.drivers.review.accountBlockedNote');
      expect(facts).not.toContain('d3.ride.drivers.review.canTakeTrips');
      expect(facts).not.toContain('d3.ride.drivers.review.approvedOn');
      expect(component.canSuspend()).toBeFalse();
      expect(component.canReinstate()).toBeFalse();
      expect(component.canApprove()).toBeFalse();
      const buttons = Array.from(el().querySelectorAll('.rdr-hero button')).map((b) => b.textContent!.trim());
      expect(buttons).not.toContain('d3.ride.drivers.review.suspend');
      flush();
    }));

    it('says the account is deleted when Core says Deleted', fakeAsync(() => {
      setup('d-1006', { before: inactive('Deleted') });
      withStatusNames();
      expect(component.statusDisplayKey()).toBe('account_deleted');
      expect(el().querySelector('.rdr-title-row .rd-pill')!.textContent!.trim()).toBe('Account deleted');
      expect(el().querySelector('.rdr-hero-facts')!.textContent).toContain('d3.ride.drivers.review.accountDeletedNote');
      flush();
    }));

    it('leaves an approved captain with an Active account as before', fakeAsync(() => {
      setup('d-1006', { before: (a) => Object.assign((a as any).drivers.find((x: { driverId: string }) => x.driverId === 'd-1006'), { accountStatus: 'Active' }) });
      expect(component.statusDisplayKey()).toBe('approved');
      expect(el().querySelector('.rdr-hero-facts')!.textContent).toContain('d3.ride.drivers.review.canTakeTrips');
      expect(component.canSuspend()).toBeTrue();
      flush();
    }));
  });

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

  it('opens the first document by itself in the viewer beside the data, above the decision log', fakeAsync(() => {
    spyOn(URL, 'createObjectURL').and.returnValue('blob:test');
    setup('d-1001');
    expect(component.viewer()?.type).toBe('driving_license');
    // The left column: the viewer first, the decision log under it.
    const side = Array.from(el().querySelectorAll('.rdr-side > section')).map((s) => s.classList.contains('rdr-viewer') ? 'viewer' : 'log');
    expect(side).toEqual(['viewer', 'log']);
    expect(el().querySelector('.rdr-viewer .rd-spinner')).not.toBeNull();
    tick(WAIT);
    fixture.detectChanges();
    expect(component.viewer()?.kind).toBe('pdf');
    expect(el().querySelector('.rdr-viewer iframe')).not.toBeNull();
    // The document list drives the viewer; there is no separate filmstrip.
    expect(el().querySelector('.rdr-strip-item')).toBeNull();
    expect(el().querySelector('.rdr-doc.is-open')!.textContent).toContain('driving_license');
    flush();
  }));

  it('moves between documents with the arrows, the filmstrip and ← → keys', fakeAsync(() => {
    spyOn(URL, 'createObjectURL').and.returnValue('blob:test');
    const revoke = spyOn(URL, 'revokeObjectURL');
    setup('d-1001');
    component.openDocument(component.docOrder()[0]);
    tick(WAIT);
    component.openRelative(1);
    expect(component.viewer()?.type).toBe('personal_photo');
    expect(revoke).toHaveBeenCalledWith('blob:test'); // the previous file is let go
    tick(WAIT);
    fixture.detectChanges();
    (el().querySelectorAll('.rdr-doc-main')[5] as HTMLElement).click();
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
      expect(el().querySelector('.rdr-vehicle.is-attention')).not.toBeNull();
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

  describe('captain page layout (one place per fact)', () => {
    it('keeps the header to who and what state, and drops the stages once decided', fakeAsync(() => {
      setup('d-1006'); // approved, no renewal
      const facts = el().querySelector('.rdr-hero-facts')!.textContent!;
      expect(facts).toContain('d3.ride.drivers.review.canTakeTrips');
      expect(facts).toContain('d3.ride.drivers.review.approvedOn');
      expect(el().querySelector('.rdr-hero .rd-plate')).toBeNull(); // the plate lives in the vehicle cards
      expect(el().querySelector('.rdr-car-row .rd-plate')).not.toBeNull();
      // The facts row replaces the identity card.
      expect(el().querySelector('.rdr-facts')!.textContent).toContain('d3.ride.drivers.review.verifiedNafath');
      expect(el().querySelector('.rdr-identity')).toBeNull();
      expect(el().querySelector('.rdr-stages')).toBeNull();
      expect(el().querySelector('.rdr-todo')).toBeNull();
      // All valid: one summary line, no pill on any document.
      expect(el().querySelector('.rdr-docs-sum:not(.is-warn)')).not.toBeNull();
      expect(el().querySelectorAll('.rdr-doc .rd-pill').length).toBe(0);
      flush();
    }));

    it('shows the stages while the request is under review', fakeAsync(() => {
      setup('d-1002');
      expect(el().querySelector('.rdr-stages')).not.toBeNull();
      flush();
    }));

    it('puts a pill only on documents that need attention, and sums up the rest', fakeAsync(() => {
      setup('d-1001'); // the insurance expires soon; the rest are valid
      const pills = Array.from(el().querySelectorAll('.rdr-doc .rd-pill'));
      expect(pills.length).toBe(1);
      expect(el().querySelector('.rdr-docs-sum.is-warn')).not.toBeNull();
      // The valid ones show their expiry as plain text instead.
      expect(el().querySelectorAll('.rdr-doc-when').length).toBe(3);
      flush();
    }));

    it('compares the two copies of a waiting renewal and decides from there', fakeAsync(() => {
      spyOn(URL, 'createObjectURL').and.returnValue('blob:test');
      spyOn(URL, 'revokeObjectURL');
      setup('d-1005'); // approved, driving licence renewal waiting
      (el().querySelector('.rdr-todo .rd-btn-ghost') as HTMLElement).click();
      fixture.detectChanges();
      expect(document.querySelectorAll('.rdr-compare .rdr-compare-pane').length).toBe(2);
      tick(WAIT);
      fixture.detectChanges();
      expect(component.compare()!.current.loading).toBeFalse();
      expect(component.compare()!.renewal.loading).toBeFalse();
      expect(document.querySelector('.rdr-compare .rdr-diff')!.textContent).toContain('2031');
      component.decideFromCompare(true);
      fixture.detectChanges();
      expect(component.compare()).toBeNull();
      expect(component.confirmDialog()).toEqual({ action: 'approveRenewal', type: 'driving_license' });
      flush();
    }));

    it('names required documents that were never uploaded instead of saying all is valid', fakeAsync(() => {
      setup('d-1006', {
        before: (a) => spyOn(a, 'get').and.callFake((id: string) =>
          RideDriversLocalService.prototype.get.call(a, id).pipe(map((d) => ({
            ...d,
            documents: d.documents.filter((x) => x.type !== 'vehicle_insurance'),
            steps: d.steps.map((s) => (s.key === 'vehicle_insurance' ? { ...s, done: false, problem: 'missing' as const } : s)),
          })))),
      });
      expect(component.missingDocs()).toEqual(['vehicle_insurance']);
      expect(el().querySelector('.rdr-docs-sum.is-warn')!.textContent).toContain('d3.ride.drivers.review.docsMissing');
      flush();
    }));

    it('BUG-5288: shows the "terms" step by name and never counts it as a missing document', fakeAsync(() => {
      // d-1001 has every document in order; the API adds a "terms" step the captain has not accepted yet.
      setup('d-1001', {
        before: (a) => spyOn(a, 'get').and.callFake((id: string) =>
          RideDriversLocalService.prototype.get.call(a, id).pipe(map((d) => ({
            ...d,
            steps: [...d.steps, { key: 'terms', done: false, problem: 'missing' as const }],
          })))),
      });
      TestBed.inject(TranslateService).setTranslation('en', { d3: { ride: { drivers: { steps: { terms: 'Service terms accepted' } } } } }, true);
      TestBed.inject(TranslateService).use('en');
      fixture.detectChanges();

      expect(component.stepLabel('terms')).toBe('Service terms accepted');
      // Not a document: no "missing documents" line, and the documents stage stays complete.
      expect(component.missingDocs()).toEqual([]);
      expect(el().querySelector('.rdr-docs')!.textContent).not.toContain('d3.ride.drivers.review.docsMissing');
      expect(component.stages()[2]).toEqual(jasmine.objectContaining({ key: 'documents', done: true }));
      // Still listed as an open step, under its name, not the raw key.
      const labels = Array.from(el().querySelectorAll('#rdr-steps .rdr-step-text')).map((s) => s.firstChild?.textContent?.trim());
      expect(labels).toContain('Service terms accepted');
      expect(labels).not.toContain('terms');
      flush();
    }));

    it('shows the newest decisions by day and the rest on request', fakeAsync(() => {
      setup('d-1006');
      for (const r of ['أ', 'ب', 'ج']) {
        component.openReason('suspend');
        component.onReasonInput(`سبب ${r}`);
        component.submitReason();
        settle();
        component.openConfirm('reinstate');
        component.submitConfirm();
        settle();
      }
      expect(component.detail()!.decisions.length).toBe(6);
      const rows = () => el().querySelectorAll('.rdr-log li').length;
      expect(rows()).toBe(4);
      expect(el().querySelector('.rdr-log-day-title')).not.toBeNull();
      (el().querySelector('.rdr-log-more') as HTMLElement).click();
      fixture.detectChanges();
      expect(rows()).toBe(6);
      flush();
    }));

    it('switches the viewer between the current and the renewed copy', fakeAsync(() => {
      spyOn(URL, 'createObjectURL').and.returnValue('blob:test');
      setup('d-1005');
      component.openDocument(component.licenseDoc()!);
      tick(WAIT);
      fixture.detectChanges();
      const tabs = el().querySelectorAll<HTMLElement>('.rdr-tabs button');
      expect(tabs.length).toBe(2);
      tabs[1].click();
      expect(component.viewer()?.source).toBe('renewal');
      flush();
    }));
  });

  it('shows "not found" for an unknown captain', fakeAsync(() => {
    setup('nope');
    expect(component.status()).toBe('notFound');
    expect(el().querySelector('.rd-blocker')).not.toBeNull();
    flush();
  }));

  describe('car change (TAS-3560)', () => {
    /** Opened from the "car requests" tab (the list fills the queue with its filter). */
    function openFromCarRequests(driverId: string, ids: string[]) {
      setup(driverId);
      TestBed.inject(RideDriversQueue).set(ids, 'vehicle_change_pending', { status: 'vehicle_change_pending' });
      fixture.detectChanges();
    }

    it('compares a replacement with the current car, field by field, with every car file', fakeAsync(() => {
      setup('d-1010');
      expect(el().querySelector('#rdr-vc')).not.toBeNull();
      expect(component.vcKind()).toBe('replace');
      expect(component.vcRows().map((r) => [r.key, r.changed])).toEqual([
        ['plateNumber', true], ['make', true], ['model', true], ['color', true], ['year', true],
      ]);
      expect(el().querySelectorAll('.rdr-vc-table tbody tr').length).toBe(6); // 5 fields + the category
      expect(el().querySelectorAll('.rdr-vc-file').length).toBe(7);
      expect(el().querySelectorAll('.rdr-vc-file.is-new').length).toBe(7);
      // The registration is approved: none of its own decisions show, the car request's do.
      expect(el().querySelector('.rdr-hero .rdr-actions .rdr-primary')).toBeNull();
      expect(el().querySelector('.rdr-vc-actions')).not.toBeNull();
      flush();
    }));

    it('marks only what an edit changed and the files it did not send', fakeAsync(() => {
      setup('d-1011');
      expect(component.vcKind()).toBe('edit');
      expect(component.vcRows().filter((r) => r.changed).map((r) => r.key)).toEqual(['color']);
      expect(el().querySelectorAll('.rdr-vc-table tr.is-changed').length).toBe(1);
      expect(el().querySelectorAll('.rdr-vc-file.is-new').length).toBe(2);
      flush();
    }));

    it('opens the request\'s copy in the viewer and switches back to the approved one', fakeAsync(() => {
      spyOn(URL, 'createObjectURL').and.returnValue('blob:test');
      setup('d-1010');
      const spy = spyOn(api, 'vehicleChangeFile').and.callThrough();
      component.openChangeFile('vehicle_insurance');
      tick(WAIT);
      fixture.detectChanges();
      expect(spy).toHaveBeenCalledWith('d-1010', 'vehicle_insurance');
      expect(component.viewer()).toEqual(jasmine.objectContaining({ type: 'vehicle_insurance', source: 'change', loading: false }));
      const tabs = el().querySelectorAll<HTMLElement>('.rdr-tabs button');
      expect(tabs.length).toBe(2);
      tabs[0].click();
      expect(component.viewer()?.source).toBe('document');
      flush();
    }));

    it('a replacement asks for a category in the dialog, then approves and leaves the car requests', fakeAsync(() => {
      openFromCarRequests('d-1010', ['d-1010', 'd-1011']);
      const spy = spyOn(api, 'approveVehicleChange').and.callThrough();
      (el().querySelector('.rdr-vc-actions .rdr-primary') as HTMLElement).click();
      fixture.detectChanges();
      expect(component.confirmDialog()?.action).toBe('approveVehicleChange');
      expect(doc().querySelectorAll('.rdr-vc-cats .rdr-cat-card').length).toBe(3); // the active categories
      component.submitConfirm();
      expect(spy).not.toHaveBeenCalled();
      expect(component.vcCategoryError()).toBe('d3.ride.drivers.errors.categoryPick');

      component.pickVcCategory('comfort');
      component.submitConfirm();
      settle();
      expect(spy).toHaveBeenCalledWith('d-1010', 'comfort');
      expect(component.confirmDialog()).toBeNull();
      expect(component.vehicleChange()).toBeNull();
      expect(el().querySelector('#rdr-vc')).toBeNull();
      expect(component.detail()?.vehicle?.categoryKey).toBe('comfort');
      expect(component.success()).toEqual(jasmine.objectContaining({ key: 'd3.ride.drivers.done.approveVehicleChange', next: 'd-1011' }));
      expect(TestBed.inject(RideDriversQueue).neighbors('d-1010').position).toBe(0);
      flush();
    }));

    it('an edit keeps its category: nothing is sent unless another one is picked', fakeAsync(() => {
      setup('d-1011');
      const spy = spyOn(api, 'approveVehicleChange').and.callThrough();
      component.openVehicleChangeApprove();
      fixture.detectChanges();
      expect(component.vcCategory()).toBe('');
      expect(doc().querySelector('.rdr-vc-cats .rdr-cat-card.is-on')).not.toBeNull(); // "keep" is chosen
      component.submitConfirm();
      settle();
      expect(spy).toHaveBeenCalledWith('d-1011', null);
      expect(component.detail()?.vehicle).toEqual(jasmine.objectContaining({ color: 'رمادي', categoryKey: 'economy' }));
      flush();
    }));

    it('keeps a category refusal in the dialog (not in the vehicle card)', fakeAsync(() => {
      setup('d-1010');
      spyOn(api, 'approveVehicleChange').and.returnValue(throwError(() => new HttpErrorResponse({
        status: 400, error: { errorCode: 'CATEGORY_NOT_AVAILABLE', message: 'هذه الفئة غير متاحة؛ اختر فئة مفعّلة.' },
      })));
      component.openVehicleChangeApprove();
      component.pickVcCategory('comfort');
      component.submitConfirm();
      settle();
      expect(component.confirmDialog()?.action).toBe('approveVehicleChange');
      expect(component.vcCategoryError()).toBe('هذه الفئة غير متاحة؛ اختر فئة مفعّلة.');
      expect(component.vcCategory()).toBeNull();
      expect(component.categoryAttention()).toBeFalse();
      flush();
    }));

    it('shows a taken plate as is in the dialog', fakeAsync(() => {
      setup('d-1010');
      spyOn(api, 'approveVehicleChange').and.returnValue(throwError(() => new HttpErrorResponse({
        status: 409, error: { errorCode: 'DRIVER_VEHICLE_PLATE_TAKEN', message: 'رقم اللوحة مسجّل لكابتن آخر.' },
      })));
      component.openVehicleChangeApprove();
      component.pickVcCategory('economy');
      component.submitConfirm();
      settle();
      expect(component.dialogError()).toBe('رقم اللوحة مسجّل لكابتن آخر.');
      expect(component.confirmDialog()).not.toBeNull();
      flush();
    }));

    it('rejects with a required reason; the car stays', fakeAsync(() => {
      setup('d-1010');
      const spy = spyOn(api, 'rejectVehicleChange').and.callThrough();
      component.openReason('rejectVehicleChange');
      component.submitReason();
      expect(component.reasonError()).toBe('d3.ride.drivers.errors.reasonRequired');
      component.onReasonInput('صورة التأمين غير واضحة');
      component.submitReason();
      settle();
      expect(spy).toHaveBeenCalledWith('d-1010', 'صورة التأمين غير واضحة');
      expect(component.vehicleChange()).toBeNull();
      expect(component.detail()?.vehicle?.plateNumber).toBe('أ ب ح 1234');
      expect(component.detail()?.decisions[0].action).toBe('vehicle_change_rejected');
      flush();
    }));

    it('closes the dialog and says so when the captain cancelled meanwhile', fakeAsync(() => {
      setup('d-1011');
      component.openVehicleChangeApprove();
      api.cancelVehicleChange('d-1011');
      component.submitConfirm();
      settle();
      expect(component.confirmDialog()).toBeNull();
      expect(component.notice()).toBe('لا يوجد طلب سيارة بانتظار المراجعة.');
      expect(el().querySelector('.rdr-notice')).not.toBeNull();
      expect(el().querySelector('#rdr-vc')).toBeNull();
      flush();
    }));

    it('shows the request but no decision without RideDrivers.Review', fakeAsync(() => {
      setup('d-1010', { review: false });
      expect(el().querySelector('#rdr-vc')).not.toBeNull();
      expect(el().querySelector('.rdr-vc-actions')).toBeNull();
      flush();
    }));
  });

  it('keeps previous / next for requests (approvals) but not on a captain\'s page (captains)', fakeAsync(() => {
    setup('d-1001', { queue: ['d-1001', 'd-1002'], view: 'approvals' });
    expect(el().querySelector('.rdr-queue')).not.toBeNull();
    flush();
    TestBed.resetTestingModule();
    setup('d-1006', { queue: ['d-1005', 'd-1006', 'd-1007'], view: 'captains' });
    expect(el().querySelector('.rdr-queue')).toBeNull();
    flush();
  }));

  // ── TAS-3565 (C-020): every car of the captain ──────────────────────────────
  describe('the captain\'s cars (TAS-3565)', () => {
    const nissan = { plateNumber: 'ن ي س 2468', make: 'نيسان', model: 'ألتيما', color: 'أزرق', year: 2024 };
    const cards = () => Array.from(el().querySelectorAll<HTMLElement>('.rdr-car-row'));

    it('keeps a one-car captain exactly as before: no cars section', fakeAsync(() => {
      setup('d-1001');
      expect(component.cars().length).toBe(1);
      expect(el().querySelector('#rdr-cars')).toBeNull();
      expect(el().querySelector('.rdr-vehicle .rd-card-title')?.textContent).toContain('d3.ride.drivers.review.vehicle');
      flush();
    }));

    it('shows one card per car: the active one marked, the others with why they can\'t be chosen', fakeAsync(() => {
      setup('d-1006');
      expect(el().querySelector('#rdr-cars')).not.toBeNull();
      // One place per car: no separate "active vehicle" card any more.
      expect(el().querySelector('.rdr-vehicle')).toBeNull();
      expect(cards().length).toBe(3);
      expect(cards()[0].classList).toContain('is-active');
      expect(cards()[0].querySelector('.rdr-car-active')).not.toBeNull();
      expect(cards()[1].textContent).toContain('d3.ride.drivers.cars.state.documents_expired');
      expect(cards()[1].textContent).toContain('d3.ride.drivers.cars.ins.expired');
      expect(cards()[2].textContent).toContain('d3.ride.drivers.cars.state.category_missing');
      // One row per car; the files stay closed, with how many need attention on the button.
      expect(cards()[0].querySelectorAll('.rdr-car-file').length).toBe(0);
      expect(cards()[1].querySelectorAll('.rdr-car-file').length).toBe(0);
      expect(cards()[0].querySelector('.rdr-car-issues')).toBeNull();
      expect(cards()[1].querySelector('.rdr-car-issues')?.textContent?.trim()).toBe('1');
      const more = cards()[1].querySelector<HTMLElement>('.rdr-car-more')!;
      expect(more.getAttribute('aria-expanded')).toBe('false');
      more.click();
      fixture.detectChanges();
      expect(more.getAttribute('aria-expanded')).toBe('true');
      expect(cards()[1].querySelectorAll('.rdr-car-file').length).toBe(3);
      expect(cards()[1].querySelectorAll('.rdr-car-photo').length).toBe(4);
      more.click();
      fixture.detectChanges();
      expect(cards()[1].querySelectorAll('.rdr-car-photo').length).toBe(0);
      flush();
    }));

    it('opens another car\'s file through its own route, and the arrows stay inside that car', fakeAsync(() => {
      spyOn(URL, 'createObjectURL').and.returnValue('blob:test');
      setup('d-1006');
      const carSpy = spyOn(api, 'vehicleDocumentFile').and.callThrough();
      const docSpy = spyOn(api, 'documentFile').and.callThrough();
      cards()[1].querySelector<HTMLElement>('.rdr-car-more')!.click();
      fixture.detectChanges();
      cards()[1].querySelector<HTMLElement>('.rdr-car-file')!.click();
      tick(WAIT);
      fixture.detectChanges();
      expect(carSpy).toHaveBeenCalledWith('d-1006', 'd-1006-car-2', 'vehicle_insurance');
      expect(docSpy).not.toHaveBeenCalled();
      expect(component.viewer()).toEqual(jasmine.objectContaining({ source: 'car', vehicleId: 'd-1006-car-2', loading: false }));
      expect(component.viewerList().length).toBe(7);
      expect(el().querySelector('.rdr-viewer-meta')?.textContent).toContain('هيونداي سوناتا 2021');
      component.openRelative(1);
      tick(WAIT);
      expect(carSpy).toHaveBeenCalledWith('d-1006', 'd-1006-car-2', 'vehicle_registration');
      // The active car's files are the page's documents (the old route).
      cards()[0].querySelector<HTMLElement>('.rdr-car-more')!.click();
      fixture.detectChanges();
      cards()[0].querySelector<HTMLElement>('.rdr-car-file')!.click();
      tick(WAIT);
      expect(docSpy).toHaveBeenCalledWith('d-1006', 'vehicle_insurance');
      flush();
    }));

    it('sets each car\'s category from its own card, the active one too', fakeAsync(() => {
      setup('d-1006');
      const spy = spyOn(api, 'setCarCategory').and.callThrough();
      const oldSpy = spyOn(api, 'setVehicleCategory').and.callThrough();
      const car3 = component.cars()[2];
      component.openCarPicker(car3);
      fixture.detectChanges();
      expect(cards()[2].querySelector('.rdr-car-picker .rdr-dd-btn')).not.toBeNull();
      component.saveCarCategory(car3);
      expect(spy).not.toHaveBeenCalled();
      expect(component.carCategoryError()).toBe('d3.ride.drivers.errors.categoryPick');

      component.pickCarCategory('family_xl');
      component.saveCarCategory(car3);
      settle();
      expect(spy).toHaveBeenCalledWith('d-1006', 'd-1006-car-3', 'family_xl');
      expect(oldSpy).not.toHaveBeenCalled();
      expect(component.carPicker()).toBeNull();
      expect(component.cars()[2].vehicle.categoryKey).toBe('family_xl');
      expect(component.success()?.key).toBe('d3.ride.drivers.done.setCarCategory');

      // The active car: its own picker too (there is no separate vehicle card with several cars).
      component.openCarPicker(component.cars()[0]);
      fixture.detectChanges();
      expect(component.carPicker()).toBe('d-1006-car-1');
      expect(cards()[0].querySelector('.rdr-car-picker .rdr-dd-btn')).not.toBeNull();
      component.pickCarCategory('comfort');
      component.saveCarCategory(component.cars()[0]);
      settle();
      expect(spy).toHaveBeenCalledWith('d-1006', 'd-1006-car-1', 'comfort');
      expect(component.detail()?.vehicle?.categoryKey).toBe('comfort');
      flush();
    }));

    it('lists what needs attention, each with the button that deals with it', fakeAsync(() => {
      setup('d-1006');
      const lines = () => Array.from(el().querySelectorAll<HTMLElement>('#rdr-attn .rdr-issue'));
      // The Sonata's expired insurance and the K5 without a category.
      expect(component.issues().map((i) => i.key)).toEqual(['car:d-1006-car-2:vehicle_insurance', 'cat:d-1006-car-3']);
      expect(lines().length).toBe(2);
      const carSpy = spyOn(api, 'vehicleDocumentFile').and.callThrough();
      lines()[0].querySelector<HTMLElement>('button')!.click();
      expect(carSpy).toHaveBeenCalledWith('d-1006', 'd-1006-car-2', 'vehicle_insurance');
      component.closeViewer();
      lines()[1].querySelector<HTMLElement>('button')!.click();
      fixture.detectChanges();
      expect(component.carPicker()).toBe('d-1006-car-3');
      flush();
    }));

    it('has no attention section when nothing needs it, and the log is a column beside the content', fakeAsync(() => {
      // d-1002: under review, nothing expired; its missing category is chosen in the vehicle card.
      setup('d-1002');
      expect(el().querySelector('#rdr-attn')).toBeNull();
      // The log sits beside the content (its own column), the documents in their own card: no tabs.
      expect(el().querySelector('.rdr-layout .rdr-main .rdr-docs')).not.toBeNull();
      expect(el().querySelector('.rdr-layout .rdr-side .rdr-log-card')).not.toBeNull();
      expect(el().querySelector('.rdr-records-tabs')).toBeNull();
      flush();
    }));

    it('shows a refused category in the car\'s own picker', fakeAsync(() => {
      setup('d-1006');
      const car3 = component.cars()[2];
      component.openCarPicker(car3);
      api.stopCategory('comfort');
      component.pickCarCategory('comfort');
      component.saveCarCategory(car3);
      settle();
      expect(component.carCategoryError()).toBeTruthy();
      expect(component.carPicker()).toBe('d-1006-car-3');
      expect(component.carPicked()).toBeNull();
      flush();
    }));

    it('chooses a car\'s category from its drop-down, with the mouse or the keyboard', fakeAsync(() => {
      setup('d-1006');
      component.openCarPicker(component.cars()[2]);
      fixture.detectChanges();
      tick();
      const btn = () => cards()[2].querySelector<HTMLElement>('.rdr-dd-btn')!;
      const options = () => Array.from(cards()[2].querySelectorAll<HTMLElement>('.rdr-dd-opt'));
      expect(document.activeElement).toBe(btn());
      expect(options().length).toBe(0);
      // ↓ opens it on the first category, ↓ again moves, Enter chooses and closes.
      btn().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      fixture.detectChanges();
      expect(options().length).toBe(3);
      expect(btn().getAttribute('aria-expanded')).toBe('true');
      btn().dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
      btn().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
      fixture.detectChanges();
      expect(component.carPicked()).toBe('comfort');
      expect(options().length).toBe(0);
      // A click opens it; Escape closes it without choosing.
      btn().click();
      fixture.detectChanges();
      btn().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
      fixture.detectChanges();
      expect(options().length).toBe(0);
      // A click on an option chooses it; a click outside closes the list.
      btn().click();
      fixture.detectChanges();
      options()[2].click();
      fixture.detectChanges();
      expect(component.carPicked()).toBe('family_xl');
      btn().click();
      fixture.detectChanges();
      document.body.click();
      fixture.detectChanges();
      expect(options().length).toBe(0);
      flush();
    }));

    it('hides "Change" on the cars without RideDrivers.Review', fakeAsync(() => {
      setup('d-1006', { review: false });
      expect(cards().length).toBe(3);
      expect(el().querySelector('.rdr-car-row .rdr-car-link')).toBeNull();
      flush();
    }));

    it('a request on another car names that car, compares with it, and keeps the captain online', fakeAsync(() => {
      setup('d-1006', {
        before: (a) => a.startVehicleChange('d-1006', 'edit', 'd-1006-car-2',
          { plateNumber: 'ر س ص 9012', make: 'هيونداي', model: 'سوناتا', color: 'رمادي', year: 2021 }, ['vehicle_insurance']),
      });
      expect(component.vcCar()?.id).toBe('d-1006-car-2');
      expect(component.vcKeepsOnline()).toBeTrue();
      expect(el().querySelector('.rdr-vc-target')?.textContent).toContain('هيونداي سوناتا 2021');
      expect(el().querySelector('#rdr-vc .rd-alert.is-info')).not.toBeNull();
      // Compared with the Sonata, not the active Nissan: only the colour changed.
      expect(component.vcRows().filter((r) => r.changed).map((r) => r.key)).toEqual(['color']);
      expect(cards()[1].classList).toContain('is-target');
      expect(cards()[1].querySelector('.rdr-car-flag')).not.toBeNull();
      // The request's car opens its files by itself; the others stay compact.
      expect(cards()[1].querySelectorAll('.rdr-car-photo').length).toBe(4);
      expect(cards()[2].querySelectorAll('.rdr-car-photo').length).toBe(0);

      // The current copy opens from that car.
      const spy = spyOn(api, 'vehicleDocumentFile').and.callThrough();
      component.openVcCurrent(component.vcFiles()[0].current!);
      tick(WAIT);
      expect(spy).toHaveBeenCalledWith('d-1006', 'd-1006-car-2', 'vehicle_insurance');

      component.openVehicleChangeApprove();
      fixture.detectChanges();
      expect(component.confirmCopy('approveVehicleChange')).toBe('d3.ride.drivers.confirm.approveVehicleChange.editOther');
      component.submitConfirm();
      settle();
      expect(component.success()?.key).toBe('d3.ride.drivers.done.approveVehicleChangeOther');
      expect(component.cars()[1].canChoose).toBeTrue();
      flush();
    }));

    it('an add shows the new car alone (no "current" column) and needs a category', fakeAsync(() => {
      setup('d-1005', { before: (a) => a.startVehicleChange('d-1005', 'add', null, nissan, ['vehicle_insurance', 'vehicle_front']) });
      expect(component.vcKind()).toBe('add');
      expect(component.vcCar()).toBeNull();
      expect(component.vcKeepsOnline()).toBeTrue();
      expect(el().querySelector('.rdr-hero .rd-pill.is-warn')?.textContent).toContain('d3.ride.drivers.vehicleChange.pill.add');
      expect(el().querySelectorAll('.rdr-vc-table thead th').length).toBe(2);
      expect(el().querySelector('.rdr-vc-table .rdr-vc-cur')).toBeNull();
      expect(el().querySelector('.rdr-vc-changed')).toBeNull();
      expect(el().querySelectorAll('.rdr-vc-file .rdr-vc-side').length).toBe(7); // the new copy only

      const spy = spyOn(api, 'approveVehicleChange').and.callThrough();
      component.openVehicleChangeApprove();
      fixture.detectChanges();
      expect(doc().querySelector('.rdr-vc-sum-arrow')).toBeNull();
      component.submitConfirm();
      expect(spy).not.toHaveBeenCalled();
      expect(component.vcCategoryError()).toBe('d3.ride.drivers.errors.categoryPick');
      component.pickVcCategory('comfort');
      component.submitConfirm();
      settle();
      expect(spy).toHaveBeenCalledWith('d-1005', 'comfort');
      expect(component.success()?.key).toBe('d3.ride.drivers.done.approveVehicleChangeAdd');
      // Two cars now: the cars section appears, the new one not active.
      expect(component.cars().length).toBe(2);
      expect(cards()[1].classList).not.toContain('is-active');
      flush();
    }));

    it('shows the 3-car limit refusal in the dialog', fakeAsync(() => {
      setup('d-1006', { before: (a) => a.startVehicleChange('d-1006', 'add', null, nissan, []) });
      component.openVehicleChangeApprove();
      component.pickVcCategory('economy');
      component.submitConfirm();
      settle();
      expect(component.dialogError()).toBeTruthy();
      expect(component.confirmDialog()).not.toBeNull();
      expect(component.cars().length).toBe(3);
      flush();
    }));
  });

  describe('focus and Esc after a failed decision (BUG-5263)', () => {
    const fail500 = () => timer(100).pipe(switchMap(() => throwError(() => new HttpErrorResponse({ status: 500, error: { message: 'QA mock' } }))));
    const escFrom = (target: EventTarget) => target.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    const dialog = () => doc().querySelector<HTMLElement>('.rd-dialog');

    /** Sends the request, drops focus on <body> like the disabled button does, then lets it fail. */
    function submitAndFail(submit: HTMLElement) {
      submit.focus();
      submit.click();
      fixture.detectChanges();
      expect(component.busy()).toBeTrue();
      (doc().activeElement as HTMLElement | null)?.blur();
      expect(doc().activeElement).toBe(doc().body);
      tick(100);
      fixture.detectChanges();
      expect(component.busy()).toBeFalse();
      expect(component.dialogError()).toBe('QA mock');
    }

    it('suspend: focus goes back to the reason field and Esc closes the dialog', fakeAsync(() => {
      setup('d-1006');
      spyOn(api, 'suspend').and.returnValue(fail500());
      component.openReason('suspend');
      component.onReasonInput('سبب اختبار QA');
      fixture.detectChanges();
      submitAndFail(dialog()!.querySelector<HTMLElement>('button[type="submit"]')!);
      expect(doc().activeElement?.id).toBe('rdr-reason');
      expect(component.reasonDialog()).not.toBeNull();
      escFrom(doc().activeElement!);
      fixture.detectChanges();
      expect(component.reasonDialog()).toBeNull();
      flush();
    }));

    it('reject a renewal: Esc closes it even if focus is still on <body>', fakeAsync(() => {
      setup('d-1001');
      spyOn(api, 'rejectRenewal').and.returnValue(fail500());
      component.openReason('rejectRenewal', 'vehicle_insurance');
      component.onReasonInput('سبب اختبار QA');
      fixture.detectChanges();
      submitAndFail(dialog()!.querySelector<HTMLElement>('button[type="submit"]')!);
      (doc().activeElement as HTMLElement | null)?.blur();
      escFrom(doc().body);
      fixture.detectChanges();
      expect(component.reasonDialog()).toBeNull();
      flush();
    }));

    it('confirm: focus goes back to the confirm button and Esc closes the dialog', fakeAsync(() => {
      setup('d-1001');
      spyOn(api, 'approve').and.returnValue(fail500());
      component.openConfirm('approve');
      fixture.detectChanges();
      submitAndFail(dialog()!.querySelector<HTMLElement>('.rdr-confirm-go')!);
      expect(doc().activeElement?.classList.contains('rdr-confirm-go')).toBeTrue();
      escFrom(doc().activeElement!);
      fixture.detectChanges();
      expect(component.confirmDialog()).toBeNull();
      flush();
    }));

    it('Esc does not close the dialog while the request is running', fakeAsync(() => {
      setup('d-1006');
      spyOn(api, 'suspend').and.returnValue(fail500());
      component.openReason('suspend');
      component.onReasonInput('سبب');
      component.submitReason();
      fixture.detectChanges();
      escFrom(doc().body);
      expect(component.reasonDialog()).not.toBeNull();
      tick(100);
      fixture.detectChanges();
      flush();
    }));

    it('Esc inside the dialog closes it once (no double close from the page listener)', fakeAsync(() => {
      setup('d-1006');
      component.openReason('suspend');
      fixture.detectChanges();
      const close = spyOn(component, 'closeReason').and.callThrough();
      escFrom(doc().querySelector('#rdr-reason')!);
      expect(close).toHaveBeenCalledTimes(1);
      expect(component.reasonDialog()).toBeNull();
      flush();
    }));
  });
});

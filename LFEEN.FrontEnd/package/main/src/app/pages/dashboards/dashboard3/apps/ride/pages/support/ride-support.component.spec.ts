import { HttpErrorResponse } from '@angular/common/http';
import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, NEVER, throwError } from 'rxjs';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { LoginService } from '../../../../services/login/login.service';
import { RideSupportPage } from '../../interfaces/ride-support.model';
import { RideSupportApi, RideSupportLocalService } from '../../services/ride-support.service';
import { RideRatingDisputesApi, RideRatingDisputesLocalService } from '../../services/ride-rating-disputes.service';
import { RideTripChatApi } from '../../services/ride-trip-chat.service';
import { RideSupportDetailComponent } from './detail/ride-support-detail.component';
import { RideSupportComponent, readSupportState } from './ride-support.component';

const WAIT = 300;

describe('readSupportState (TAS-3673)', () => {
  it('opens "all", all kinds, page 1 for missing or unknown values', () => {
    expect(readSupportState({})).toEqual({ status: 'all', kind: 'all', page: 1 });
    expect(readSupportState({ status: 'weird', kind: 'x', page: '-3' })).toEqual({ status: 'all', kind: 'all', page: 1 });
    expect(readSupportState({ status: 'in_review', kind: 'complaint', page: '2' })).toEqual({ status: 'in_review', kind: 'complaint', page: 2 });
  });
});

describe('RideSupportComponent: the list (TAS-3673)', () => {
  let fixture: ComponentFixture<RideSupportComponent>;
  let navigate: jasmine.Spy;
  const el = (): HTMLElement => fixture.nativeElement;

  function setup() {
    navigate = jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true));
    TestBed.configureTestingModule({
      imports: [RideSupportComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideSupportApi, useValue: new RideSupportLocalService() },
        { provide: RideRatingDisputesApi, useValue: new RideRatingDisputesLocalService() },
        { provide: ActivatedRoute, useValue: { queryParams: new BehaviorSubject({}) } },
        { provide: Router, useValue: { navigate } },
      ],
    });
    fixture = TestBed.createComponent(RideSupportComponent);
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
  }

  it('opens on "All" (the first tab): the strip, four counts and every case, new rows first', fakeAsync(() => {
    setup();
    const tabs = Array.from(el().querySelectorAll('.rs-tab'));
    expect(tabs[0].getAttribute('aria-selected')).toBe('true');
    expect(tabs[0].textContent).toContain('d3.ride.support.filters.all');
    expect(el().querySelector('.rsp-strip')).not.toBeNull();
    const values = Array.from(el().querySelectorAll('.rs-kpi-value')).map((v) => v.textContent?.trim());
    expect(values).toEqual(['4', '1', '2', '3']);
    const rows = Array.from(el().querySelectorAll('tbody tr'));
    expect(rows.length).toBe(6);
    expect(rows[0].classList).toContain('is-open');
    expect(rows[4].classList).toContain('is-in_review');
    expect(rows[5].classList).toContain('is-resolved');
    discardPeriodicTasks();
  }));

  it('a language switch reads the list again without a page reload, keeping it on screen', fakeAsync(() => {
    setup();
    const api = TestBed.inject(RideSupportApi);
    const list = spyOn(api, 'list').and.callThrough();
    const translate = TestBed.inject(TranslateService);
    translate.use(fixture.componentInstance.lang() === 'en' ? 'ar' : 'en');
    tick(0); // languageSwitches waits one tick
    expect(list).toHaveBeenCalledTimes(1);
    expect(fixture.componentInstance.status()).toBe('ready');
    expect(fixture.componentInstance.lang()).toBe(translate.currentLang);
    tick(WAIT);
    discardPeriodicTasks();
  }));

  it('the trip number opens the trip\'s page, not the case', fakeAsync(() => {
    setup();
    const link = el().querySelector<HTMLButtonElement>('tbody tr .rsp-trip-link')!;
    expect(link.textContent?.trim()).toMatch(/^#[0-9A-F]{8}$/);
    link.click();
    expect(navigate).toHaveBeenCalledTimes(1);
    const [commands] = navigate.calls.mostRecent().args;
    expect(commands[0]).toBe('../trips');
    expect(commands[1]).toMatch(/^[0-9a-f-]{36}$/);
    discardPeriodicTasks();
  }));

  it('"All" stays out of the URL; another tab goes in it', fakeAsync(() => {
    setup();
    el().querySelectorAll<HTMLButtonElement>('.rs-tab')[1].click();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { status: 'active', page: null } }));
    discardPeriodicTasks();
  }));

  it('TAS-3818: "Waiting for reply" shows its count, marks the waiting rows, and goes in the URL as awaiting=1', fakeAsync(() => {
    setup();
    const toggle = el().querySelector<HTMLButtonElement>('.rsp-await-toggle')!;
    expect(toggle).not.toBeNull();
    expect(toggle.getAttribute('aria-pressed')).toBe('false');
    const count = Number(toggle.querySelector('.rsp-await-count')?.textContent);
    expect(count).toBeGreaterThan(0);
    expect(el().querySelectorAll('tbody .rsp-await-pill').length).toBe(count);
    toggle.click();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { awaiting: '1', page: null } }));
    discardPeriodicTasks();
  }));

  it('TAS-3818: ?awaiting=1 asks the relay with awaitingReply and lists only those cases', fakeAsync(() => {
    navigate = jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true));
    const api = new RideSupportLocalService();
    const list = spyOn(api, 'list').and.callThrough();
    TestBed.configureTestingModule({
      imports: [RideSupportComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideSupportApi, useValue: api },
        { provide: RideRatingDisputesApi, useValue: new RideRatingDisputesLocalService() },
        { provide: ActivatedRoute, useValue: { queryParams: new BehaviorSubject({ awaiting: '1' }) } },
        { provide: Router, useValue: { navigate } },
      ],
    });
    fixture = TestBed.createComponent(RideSupportComponent);
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
    expect(list.calls.mostRecent().args[0].awaitingReply).toBeTrue();
    const rows = Array.from(el().querySelectorAll('tbody tr'));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((r) => !!r.querySelector('.rsp-await-pill'))).toBeTrue();
    expect(el().querySelector('.rsp-await-toggle')?.getAttribute('aria-pressed')).toBe('true');
    discardPeriodicTasks();
  }));

  it('the kind filter and a row both navigate', fakeAsync(() => {
    setup();
    el().querySelectorAll<HTMLButtonElement>('.rsp-kind')[2].click();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { kind: 'complaint', page: null } }));
    el().querySelector<HTMLElement>('tbody tr')!.click();
    expect(navigate.calls.mostRecent().args[0].length).toBe(1);
    discardPeriodicTasks();
  }));
});

describe('RideSupportDetailComponent: one case (TAS-3673)', () => {
  let fixture: ComponentFixture<RideSupportDetailComponent>;
  let component: RideSupportDetailComponent;
  let api: RideSupportLocalService;
  let permissions: WritableSignal<string[]>;
  let toastr: jasmine.SpyObj<ToastrService>;
  const el = (): HTMLElement => fixture.nativeElement;

  function idWith(status: string, kind: string): string {
    let page: RideSupportPage | undefined;
    api.list({ status: 'all', kind: 'all', pageNumber: 1, pageSize: 50 }).subscribe((p) => (page = p));
    tick(WAIT);
    return page!.items.find((c) => c.statusKey === status && c.kind === kind)!.caseId;
  }

  function setup(status: string, kind: string, perms = ['RideSupport.View', 'RideSupport.Manage']) {
    api = new RideSupportLocalService();
    const id = idWith(status, kind);
    permissions = signal(perms);
    toastr = jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']);
    TestBed.configureTestingModule({
      imports: [RideSupportDetailComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideSupportApi, useValue: api },
        { provide: RideTripChatApi, useValue: { chat: () => NEVER, photo: () => NEVER, reports: () => NEVER, review: () => NEVER } },
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ caseId: id })) } },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true)) } },
        { provide: ToastrService, useValue: toastr },
        { provide: LoginService, useValue: { permissions } },
        { provide: GoogleMapsLoaderService, useValue: { load: () => new Promise<void>(() => {}) } },
      ],
    });
    fixture = TestBed.createComponent(RideSupportDetailComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
    tick(WAIT); // TAS-3818: the case's conversation loads under it
    fixture.detectChanges();
  }

  it('a new lost item: take, close, chat and the captain\'s answer', fakeAsync(() => {
    setup('open', 'lost_item');
    expect(component.showTake()).toBeTrue();
    expect(component.showResolve()).toBeTrue();
    expect(el().querySelector('.rspd-chat-btn')).not.toBeNull();
    expect(component.hasAnswer()).toBeTrue();
    expect(el().querySelector('.rspd-answer')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('a complaint: no captain answer, and the "the other party doesn\'t know" note', fakeAsync(() => {
    setup('open', 'complaint');
    expect(component.hasAnswer()).toBeFalse();
    expect(el().querySelector('.rspd-answer')).toBeNull();
    expect(el().textContent).toContain('d3.ride.support.detail.complaintPrivate');
    expect(component.detail()!.outcomes).toEqual(['action_taken', 'no_action', 'withdrawn', 'other']);
    discardPeriodicTasks();
  }));

  it('view-only admins see a lock note instead of take / close', fakeAsync(() => {
    setup('open', 'lost_item', ['RideSupport.View']);
    expect(component.showTake()).toBeFalse();
    expect(component.showResolve()).toBeFalse();
    expect(el().querySelector('.rsd-viewonly')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('take moves the case to in review', fakeAsync(() => {
    setup('open', 'complaint');
    component.take();
    tick(WAIT); // take
    tick(WAIT); // reload
    fixture.detectChanges();
    expect(component.supportCase()?.statusKey).toBe('in_review');
    expect(component.showTake()).toBeFalse();
    expect(component.showResolve()).toBeTrue();
    expect(toastr.success).toHaveBeenCalled();
    discardPeriodicTasks();
  }));

  it('close needs an outcome and a note, then shows the case closed with its note', fakeAsync(() => {
    setup('in_review', 'complaint');
    component.openResolve();
    component.submitResolve();
    expect(component.outcomeError()).not.toBeNull();
    expect(component.noteError()).not.toBeNull();

    component.pickOutcome('action_taken');
    component.onNoteInput('أُرسل تنبيه مكتوب للراكب.');
    component.submitResolve();
    tick(WAIT); // resolve
    tick(WAIT); // reload
    fixture.detectChanges();
    expect(component.resolveOpen()).toBeFalse();
    expect(component.supportCase()?.statusKey).toBe('resolved');
    expect(component.detail()?.resolutionNote).toBe('أُرسل تنبيه مكتوب للراكب.');
    expect(component.showResolve()).toBeFalse();
    expect(el().querySelector('.rsd-note')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('a note over 1000 characters is refused before sending', fakeAsync(() => {
    setup('open', 'lost_item');
    const resolve = spyOn(api, 'resolve').and.callThrough();
    component.openResolve();
    component.pickOutcome('returned');
    component.onNoteInput('x'.repeat(1001));
    component.submitResolve();
    expect(resolve).not.toHaveBeenCalled();
    expect(component.noteError()).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('a 409 shows the API message as it is and reloads', fakeAsync(() => {
    setup('open', 'lost_item');
    spyOn(api, 'resolve').and.returnValue(throwError(() => new HttpErrorResponse({
      status: 409, error: { success: false, errorCode: 'TRIP_SUPPORT_CASE_CLOSED', message: 'أُغلق هذا البلاغ من قبل بنتيجة أخرى.' },
    })));
    const get = spyOn(api, 'get').and.callThrough();
    component.openResolve();
    component.pickOutcome('returned');
    component.onNoteInput('سُلِّمت الحقيبة.');
    component.submitResolve();
    expect(toastr.warning).toHaveBeenCalledWith('أُغلق هذا البلاغ من قبل بنتيجة أخرى.');
    expect(component.resolveOpen()).toBeFalse();
    expect(get).toHaveBeenCalled();
    tick(WAIT);
    discardPeriodicTasks();
  }));

  it('a 400 on the outcome shows the API message under the outcomes', fakeAsync(() => {
    setup('open', 'complaint');
    spyOn(api, 'resolve').and.returnValue(throwError(() => new HttpErrorResponse({
      status: 400, error: { success: false, errorCode: 'TRIP_SUPPORT_OUTCOME_INVALID', message: 'النتيجة لا تناسب نوع البلاغ.' },
    })));
    component.openResolve();
    component.pickOutcome('other');
    component.onNoteInput('ملاحظة');
    component.submitResolve();
    expect(component.outcomeError()).toBe('النتيجة لا تناسب نوع البلاغ.');
    expect(component.resolveOpen()).toBeTrue();
    discardPeriodicTasks();
  }));

  it('TAS-3818: the case\'s conversation shows under the report; a reply clears "waiting for your reply"', fakeAsync(() => {
    setup('open', 'lost_item');
    expect(el().querySelector('app-ride-support-thread')).not.toBeNull();
    expect(el().querySelector('.rspd-await')).not.toBeNull();
    const thread = fixture.debugElement.query((d) => d.name === 'app-ride-support-thread').componentInstance;
    thread.onInput('وجد الكابتن الحقيبة.');
    thread.send();
    tick(WAIT); // send
    tick(WAIT); // the thread and the case read again
    fixture.detectChanges();
    expect(component.supportCase()?.awaitingSupportReply).toBeFalse();
    expect(el().querySelector('.rspd-await')).toBeNull();
    discardPeriodicTasks();
  }));

  it('TAS-3818: view-only admins see the conversation without a reply box', fakeAsync(() => {
    setup('open', 'lost_item', ['RideSupport.View']);
    expect(el().querySelector('.rspt-msg')).not.toBeNull();
    expect(el().querySelector('#rspt-reply')).toBeNull();
    discardPeriodicTasks();
  }));

  it('"Chat" opens the trip chat panel', fakeAsync(() => {
    setup('open', 'lost_item');
    el().querySelector<HTMLButtonElement>('.rspd-chat-btn')!.click();
    fixture.detectChanges();
    expect(el().querySelector('app-ride-trip-chat')).not.toBeNull();
    discardPeriodicTasks();
  }));
});

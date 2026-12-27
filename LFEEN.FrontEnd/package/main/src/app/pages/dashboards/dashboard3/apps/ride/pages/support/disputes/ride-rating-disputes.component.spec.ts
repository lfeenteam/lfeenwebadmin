import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject } from 'rxjs';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { LoginService } from '../../../../../services/login/login.service';
import { HttpErrorResponse } from '@angular/common/http';
import { throwError } from 'rxjs';
import { RideRatingDispute, RideRatingDisputePage } from '../../../interfaces/ride-rating-disputes.model';
import { RideRatingDisputesApi, RideRatingDisputesLocalService } from '../../../services/ride-rating-disputes.service';
import { toDisputeDetail } from '../../../utils/ride-rating-disputes-normalize';
import { RideRatingDisputeDetailComponent } from './detail/ride-rating-dispute-detail.component';
import { RideRatingDisputesComponent, readDisputesState } from './ride-rating-disputes.component';

const WAIT = 300;

describe('readDisputesState (TAS-3679)', () => {
  it('opens "open", page 1 for missing or unknown values', () => {
    expect(readDisputesState({})).toEqual({ status: 'open', page: 1 });
    expect(readDisputesState({ status: 'in_review', page: '-2' })).toEqual({ status: 'open', page: 1 });
    expect(readDisputesState({ status: 'decided', page: '3' })).toEqual({ status: 'decided', page: 3 });
  });
});

describe('RideRatingDisputesComponent: the tab (TAS-3679)', () => {
  let fixture: ComponentFixture<RideRatingDisputesComponent>;
  let navigate: jasmine.Spy;
  const el = (): HTMLElement => fixture.nativeElement;

  function setup(params = {}) {
    navigate = jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true));
    TestBed.configureTestingModule({
      imports: [RideRatingDisputesComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideRatingDisputesApi, useValue: new RideRatingDisputesLocalService() },
        { provide: ActivatedRoute, useValue: { queryParams: new BehaviorSubject(params) } },
        { provide: Router, useValue: { navigate } },
      ],
    });
    fixture = TestBed.createComponent(RideRatingDisputesComponent);
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
  }

  it('opens on "Open": the strip, the open rows with the real stars or "not rated", and reports the count', fakeAsync(() => {
    const counts: number[] = [];
    setup();
    fixture.componentInstance.openCount.subscribe((n) => counts.push(n));
    fixture.componentInstance.load(true);
    tick(WAIT);
    fixture.detectChanges();

    // No translations loaded: a fixed value shows as its key.
    expect(el().querySelector('.rs-tab[aria-selected="true"]')!.textContent).toContain('open');
    expect(el().querySelector('.rrd-strip')).not.toBeNull();
    const rows = Array.from(el().querySelectorAll('tbody tr'));
    expect(rows.length).toBe(5);
    expect(rows.every((r) => r.classList.contains('is-open'))).toBeTrue();
    expect(el().querySelectorAll('.rrd-score.is-none').length).toBe(2);
    expect(el().querySelectorAll('.rrd-score.is-low').length).toBe(3);
    expect(el().querySelectorAll('.rrd-excl').length).toBe(1);
    // TAS-3904: only the unrated one still in the rider's window is "awaiting the rider's rating".
    expect(el().querySelectorAll('.rrd-await').length).toBe(1);
    expect(counts).toEqual([5]);
    discardPeriodicTasks();
  }));

  it('a filter and a row go through the router', fakeAsync(() => {
    setup();
    const decided = Array.from(el().querySelectorAll<HTMLButtonElement>('.rs-tab')).find((b) => b.textContent?.trim() === 'decided')!;
    decided.click();
    expect(navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { status: 'decided', page: null } }));
    el().querySelector<HTMLElement>('tbody tr')!.click();
    expect(navigate.calls.mostRecent().args[0][0]).toBe('disputes');
    discardPeriodicTasks();
  }));

  it('"Decided" lists accepted and refused only, without the "doesn\'t count" line', fakeAsync(() => {
    setup({ status: 'decided' });
    const rows = Array.from(el().querySelectorAll('tbody tr'));
    expect(rows.length).toBe(2);
    expect(rows.some((r) => r.classList.contains('is-open'))).toBeFalse();
    expect(el().querySelectorAll('.rrd-excl').length).toBe(0);
    expect(el().querySelectorAll('.rrd-await').length).toBe(0);
    discardPeriodicTasks();
  }));
});

describe('RideRatingDisputeDetailComponent (TAS-3679)', () => {
  let fixture: ComponentFixture<RideRatingDisputeDetailComponent>;
  let component: RideRatingDisputeDetailComponent;
  let api: RideRatingDisputesLocalService;
  let toastr: jasmine.SpyObj<ToastrService>;
  let permissions: WritableSignal<string[]>;
  const el = (): HTMLElement => fixture.nativeElement;

  /** The first open dispute that matches. */
  function idWhere(match: (d: RideRatingDispute) => boolean): string {
    let page: RideRatingDisputePage | undefined;
    api.list({ status: 'open', pageNumber: 1, pageSize: 20 }).subscribe((p) => (page = p));
    tick(WAIT);
    return page!.items.find(match)!.disputeId;
  }

  /** The first open dispute that is (or isn't) rated. */
  function idOf(rated: boolean): string {
    return idWhere((d) => (d.ratingStars !== null) === rated && !d.ratingExclusionKey);
  }

  /** `which`: rated / not rated (the oldest such), or a pick of its own. */
  function setup(which: boolean | ((d: RideRatingDispute) => boolean), perms = ['RideSupport.View', 'RideSupport.Manage']) {
    api = new RideRatingDisputesLocalService();
    const id = typeof which === 'boolean' ? idOf(which) : idWhere(which);
    permissions = signal(perms);
    toastr = jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']);
    TestBed.configureTestingModule({
      imports: [RideRatingDisputeDetailComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideRatingDisputesApi, useValue: api },
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ disputeId: id })) } },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true)) } },
        { provide: ToastrService, useValue: toastr },
        { provide: LoginService, useValue: { permissions } },
        { provide: GoogleMapsLoaderService, useValue: { load: () => new Promise<void>(() => {}) } },
      ],
    });
    fixture = TestBed.createComponent(RideRatingDisputeDetailComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
  }

  it('a rated trip: the real stars and accepting on', fakeAsync(() => {
    setup(true);
    expect(el().querySelector('.rrdd-score-num')!.textContent).toContain('1');
    expect(component.showDecide()).toBeTrue();
    const accept = el().querySelector<HTMLInputElement>('input[value="accept"]')!;
    expect(accept.disabled).toBeFalse();
    discardPeriodicTasks();
  }));

  it('an unrated trip: "not rated" and accepting is off', fakeAsync(() => {
    setup(false);
    expect(el().querySelector('.rrdd-none')).not.toBeNull();
    expect(el().querySelector<HTMLInputElement>('input[value="accept"]')!.disabled).toBeTrue();
    component.pick('accept');
    expect(component.decision()).toBeNull();
    discardPeriodicTasks();
  }));

  it('view-only admins see a lock note instead of the decision', fakeAsync(() => {
    setup(true, ['RideSupport.View']);
    expect(component.showDecide()).toBeFalse();
    expect(el().querySelector('.rrdd-decide')).toBeNull();
    expect(el().querySelector('.rsd-viewonly')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('asks for a choice and a note before sending', fakeAsync(() => {
    setup(true);
    const decide = spyOn(api, 'decide').and.callThrough();
    component.submit();
    expect(component.decisionError()).toBe('d3.ride.support.disputes.errors.decisionRequired');
    expect(component.noteError()).toBe('d3.ride.support.disputes.errors.noteRequired');
    expect(decide).not.toHaveBeenCalled();
    discardPeriodicTasks();
  }));

  it('accepting sends the note, then shows the decision and "doesn\'t count"', fakeAsync(() => {
    setup(true);
    component.pick('accept');
    component.onNoteInput('ثبت أن الراكب أساء التقييم');
    component.submit();
    tick(WAIT);
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
    expect(toastr.success).toHaveBeenCalled();
    expect(component.dispute()!.statusKey).toBe('accepted');
    expect(component.showDecide()).toBeFalse();
    expect(component.exclusionKey()).toBe('dispute');
    expect(el().querySelector('.rrdd-banner.is-excluded')).not.toBeNull();
    expect(el().textContent).toContain('ثبت أن الراكب أساء التقييم');
    discardPeriodicTasks();
  }));

  // ── TAS-3904 (BUG-4889): refusing waits for the rider's rating window ──────────

  const inWindow = (d: RideRatingDispute) => Date.now() < Date.parse(d.refusableFromUtc!);
  const conflict = (errorCode: string, message: string) =>
    throwError(() => new HttpErrorResponse({ status: 409, error: { success: false, errorCode, message } }));

  it('not rated, inside the window: "no decision now" instead of the decision, still open', fakeAsync(() => {
    setup((d) => d.awaitingRating);
    expect(component.isOpen()).toBeTrue();
    expect(component.noDecisionYet()).toBeTrue();
    expect(component.showDecide()).toBeFalse();
    expect(el().querySelector('.rrdd-decide')).toBeNull();
    expect(el().querySelector('.rrdd-wait')!.textContent).toContain('d3.ride.support.disputes.detail.noDecisionYet');
    // Not shown as decided: no "decided by" card, the review step is still now.
    expect(el().querySelector('#rrdd-decided')).toBeNull();
    expect(el().querySelector('.rrdd-step.is-now')!.textContent).toContain('d3.ride.support.disputes.detail.steps.awaitingRating');
    expect(component.refusableFrom()).not.toBe('');
    discardPeriodicTasks();
  }));

  it('view-only admins see "no decision now" too, with the view-only pill', fakeAsync(() => {
    setup((d) => d.awaitingRating, ['RideSupport.View']);
    expect(el().querySelector('.rrdd-wait')).not.toBeNull();
    expect(el().querySelector('.rsd-viewonly')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('rated, inside the window: accepting on, refusing locked with "refusing is possible from"', fakeAsync(() => {
    setup((d) => d.ratingStars !== null && !d.ratingExclusionKey && inWindow(d));
    expect(component.showDecide()).toBeTrue();
    expect(el().querySelector<HTMLInputElement>('input[value="accept"]')!.disabled).toBeFalse();
    expect(el().querySelector<HTMLInputElement>('input[value="refuse"]')!.disabled).toBeTrue();
    expect(el().querySelector('.rrdd-option.is-refuse')!.classList).toContain('is-disabled');
    expect(el().querySelector('.rrdd-refuse-from')!.textContent).toContain('d3.ride.support.disputes.detail.decide.refuseFrom');
    component.pick('refuse');
    expect(component.decision()).toBeNull();
    discardPeriodicTasks();
  }));

  it('rated, after the window: both choices on', fakeAsync(() => {
    setup((d) => d.ratingStars !== null && !d.ratingExclusionKey && !inWindow(d));
    expect(el().querySelector<HTMLInputElement>('input[value="accept"]')!.disabled).toBeFalse();
    expect(el().querySelector<HTMLInputElement>('input[value="refuse"]')!.disabled).toBeFalse();
    expect(el().querySelector('.rrdd-refuse-from')).toBeNull();
    discardPeriodicTasks();
  }));

  it('not rated, after the window: refusing only, and it sends', fakeAsync(() => {
    setup((d) => d.ratingStars === null && !inWindow(d));
    expect(el().querySelector<HTMLInputElement>('input[value="accept"]')!.disabled).toBeTrue();
    expect(el().querySelector<HTMLInputElement>('input[value="refuse"]')!.disabled).toBeFalse();
    component.pick('refuse');
    component.onNoteInput('انتهت مهلة التقييم دون تقييم');
    component.submit();
    tick(WAIT);
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
    expect(component.dispute()!.statusKey).toBe('refused');
    discardPeriodicTasks();
  }));

  it('409 TOO_EARLY_TO_REFUSE: the server\'s words, the choice dropped, the dispute read again', fakeAsync(() => {
    setup((d) => d.ratingStars === null && !inWindow(d));
    component.pick('refuse');
    component.onNoteInput('ملاحظة');
    spyOn(api, 'decide').and.returnValue(conflict('TRIP_RATING_DISPUTE_TOO_EARLY_TO_REFUSE', 'الرفض متاح بعد انتهاء المهلة'));
    const get = spyOn(api, 'get').and.callThrough();
    component.submit();
    tick(WAIT);
    expect(toastr.warning).toHaveBeenCalledWith('الرفض متاح بعد انتهاء المهلة');
    expect(component.decision()).toBeNull();
    expect(component.note()).toBe('ملاحظة');
    expect(get).toHaveBeenCalled();
    discardPeriodicTasks();
  }));

  it('409 NOTHING_TO_EXCLUDE: the server\'s words and a reload, never "choose refuse"', fakeAsync(() => {
    setup((d) => d.ratingStars !== null && !d.ratingExclusionKey && inWindow(d));
    component.pick('accept');
    component.onNoteInput('ملاحظة');
    spyOn(api, 'decide').and.returnValue(conflict('TRIP_RATING_DISPUTE_NOTHING_TO_EXCLUDE', 'لا يوجد تقييم لاستبعاده'));
    const get = spyOn(api, 'get').and.callThrough();
    component.submit();
    tick(WAIT);
    expect(toastr.warning).toHaveBeenCalledWith('لا يوجد تقييم لاستبعاده');
    expect(component.decision()).toBeNull();
    expect(component.decisionError()).toBeNull();
    expect(get).toHaveBeenCalled();
    discardPeriodicTasks();
  }));

  // TAS-3904 (Noor's review of REL-0980): after a 409 the decision note stays in the box.
  for (const [label, body] of [
    ['errorCode', { success: false, errorCode: 'TRIP_RATING_DISPUTE_TOO_EARLY_TO_REFUSE', message: 'الرفض متاح بعد انتهاء المهلة' }],
    ['code', { success: false, code: 'TRIP_RATING_DISPUTE_TOO_EARLY_TO_REFUSE', message: 'الرفض متاح بعد انتهاء المهلة' }],
    ['an unknown 409', { success: false, errorCode: 'SOMETHING_NEW', message: 'تعذّر تنفيذ القرار' }],
  ] as const) {
    it(`a 409 (${label}): the note stays in the box after the reload`, fakeAsync(() => {
      setup((d) => d.ratingStars === null && !inWindow(d));
      component.pick('refuse');
      const box = el().querySelector<HTMLTextAreaElement>('#rrdd-note')!;
      box.value = 'ملاحظة QA';
      box.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      spyOn(api, 'decide').and.returnValue(throwError(() => new HttpErrorResponse({ status: 409, error: body })));
      component.submit();
      fixture.detectChanges();
      tick(WAIT);
      fixture.detectChanges();
      expect(toastr.warning).toHaveBeenCalledWith(body.message);
      expect(component.decision()).toBeNull();
      expect(component.note()).toBe('ملاحظة QA');
      expect(el().querySelector<HTMLTextAreaElement>('#rrdd-note')!.value).toBe('ملاحظة QA');
      discardPeriodicTasks();
    }));
  }

  it('the window ends with the page open: read again once, and refusing turns on', fakeAsync(() => {
    setup((d) => d.ratingStars !== null && !d.ratingExclusionKey && inWindow(d));
    expect(component.detail()!.canRefuse).toBeFalse();
    api.endRatingWindow(component.disputeId());
    // The page still holds the old date; move it past so the 30s tick sees it passed.
    component.detail.set({ ...component.detail()!, dispute: { ...component.dispute()!, refusableFromUtc: new Date(Date.now() - 1000).toISOString() } });
    tick(30_000);
    tick(WAIT);
    fixture.detectChanges();
    expect(component.detail()!.canRefuse).toBeTrue();
    expect(el().querySelector<HTMLInputElement>('input[value="refuse"]')!.disabled).toBeFalse();
    discardPeriodicTasks();
  }));
});

describe('RideRatingDisputeDetailComponent with a relay before Ride\'s deploy (TAS-3904)', () => {
  it('no refusableFromUtc / awaitingRating / canRefuse: the page works as before (refusing follows canDecide)', fakeAsync(() => {
    const old = {
      list: () => throwError(() => new Error('unused')),
      // What the relay sent before BUG-4889: canDecide = open, no canRefuse.
      get: (id: string) => new BehaviorSubject(
        toDisputeDetail({ disputeId: id, tripId: 't1', statusKey: 'open', canDecide: true, canAccept: false }, id),
      ),
      decide: jasmine.createSpy('decide'),
    };
    TestBed.configureTestingModule({
      imports: [RideRatingDisputeDetailComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideRatingDisputesApi, useValue: old },
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ disputeId: 'd-old' })) } },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate') } },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']) },
        { provide: LoginService, useValue: { permissions: signal(['RideSupport.View', 'RideSupport.Manage']) } },
        { provide: GoogleMapsLoaderService, useValue: { load: () => new Promise<void>(() => {}) } },
      ],
    });
    const fixture = TestBed.createComponent(RideRatingDisputeDetailComponent);
    fixture.detectChanges();
    const el: HTMLElement = fixture.nativeElement;
    expect(fixture.componentInstance.showDecide()).toBeTrue();
    expect(el.querySelector('.rrdd-wait')).toBeNull();
    expect(el.querySelector<HTMLInputElement>('input[value="refuse"]')!.disabled).toBeFalse();
    expect(el.querySelector('.rrdd-refuse-from')).toBeNull();
    discardPeriodicTasks();
  }));
});

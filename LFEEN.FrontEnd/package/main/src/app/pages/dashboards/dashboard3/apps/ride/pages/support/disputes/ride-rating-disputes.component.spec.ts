import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject } from 'rxjs';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { LoginService } from '../../../../../services/login/login.service';
import { RideRatingDisputePage } from '../../../interfaces/ride-rating-disputes.model';
import { RideRatingDisputesApi, RideRatingDisputesLocalService } from '../../../services/ride-rating-disputes.service';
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
    expect(rows.length).toBe(4);
    expect(rows.every((r) => r.classList.contains('is-open'))).toBeTrue();
    expect(el().querySelectorAll('.rrd-score.is-none').length).toBe(1);
    expect(el().querySelectorAll('.rrd-score.is-low').length).toBe(3);
    expect(el().querySelectorAll('.rrd-excl').length).toBe(1);
    expect(counts).toEqual([4]);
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

  /** The first open dispute that is (or isn't) rated. */
  function idOf(rated: boolean): string {
    let page: RideRatingDisputePage | undefined;
    api.list({ status: 'open', pageNumber: 1, pageSize: 20 }).subscribe((p) => (page = p));
    tick(WAIT);
    return page!.items.find((d) => (d.ratingStars !== null) === rated && !d.ratingExclusionKey)!.disputeId;
  }

  function setup(rated: boolean, perms = ['RideSupport.View', 'RideSupport.Manage']) {
    api = new RideRatingDisputesLocalService();
    const id = idOf(rated);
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

  it('a rated trip: the real stars and both choices', fakeAsync(() => {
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
});

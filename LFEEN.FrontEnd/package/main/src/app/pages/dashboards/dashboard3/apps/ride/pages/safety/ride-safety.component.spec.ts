import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject } from 'rxjs';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { LoginService } from '../../../../services/login/login.service';
import { RideSafetyPage } from '../../interfaces/ride-safety.model';
import { RideSafetyApi, RideSafetyLocalService } from '../../services/ride-safety.service';
import { RideSosAlertService } from '../../services/ride-sos-alert.service';
import { RideTripsApi, RideTripsLocalService } from '../../services/ride-trips.service';
import { RideSafetyDetailComponent } from './detail/ride-safety-detail.component';
import { RideSafetyComponent, readSafetyState } from './ride-safety.component';

const WAIT = 300;

function alertsStub() {
  return { soundOn: signal(true), reports: signal(0), setSound: jasmine.createSpy('setSound'), reported: () => {}, open: () => {} };
}

describe('readSafetyState (TAS-3659)', () => {
  it('opens "active" page 1 for missing or unknown values', () => {
    expect(readSafetyState({})).toEqual({ status: 'active', page: 1 });
    expect(readSafetyState({ status: 'weird', page: '-3' })).toEqual({ status: 'active', page: 1 });
    expect(readSafetyState({ status: 'resolved', page: '2' })).toEqual({ status: 'resolved', page: 2 });
  });
});

describe('RideSafetyComponent: the SOS list (TAS-3659)', () => {
  let fixture: ComponentFixture<RideSafetyComponent>;
  let api: RideSafetyLocalService;
  let permissions: WritableSignal<string[]>;
  let alerts: ReturnType<typeof alertsStub>;
  let navigate: jasmine.Spy;
  const el = (): HTMLElement => fixture.nativeElement;

  function setup(manage = true) {
    api = new RideSafetyLocalService();
    alerts = alertsStub();
    navigate = jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true));
    permissions = signal(manage ? ['RideSafety.View', 'RideSafety.Manage'] : ['RideSafety.View']);
    TestBed.configureTestingModule({
      imports: [RideSafetyComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideSafetyApi, useValue: api },
        { provide: RideSosAlertService, useValue: alerts },
        { provide: ActivatedRoute, useValue: { queryParams: new BehaviorSubject({}) } },
        { provide: Router, useValue: { navigate } },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']) },
        { provide: LoginService, useValue: { permissions } },
      ],
    });
    fixture = TestBed.createComponent(RideSafetyComponent);
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
  }

  it('shows the waiting strip, the counts and the active reports, open rows first', fakeAsync(() => {
    setup();
    expect(el().querySelector('.rs-strip')).not.toBeNull();
    expect(el().querySelector('.rs-kpi-value')?.textContent?.trim()).toBe('2');
    const rows = Array.from(el().querySelectorAll('tbody tr'));
    expect(rows.length).toBe(3);
    expect(rows[0].classList).toContain('is-open');
    expect(rows[2].classList).toContain('is-acknowledged');
    discardPeriodicTasks();
  }));

  it('acknowledges from the row only with RideSafety.Manage', fakeAsync(() => {
    setup(false);
    expect(el().querySelectorAll('tbody tr .rs-row-actions .rd-btn').length).toBe(0);
    discardPeriodicTasks();
  }));

  it('a row acknowledge turns the report amber after the reload', fakeAsync(() => {
    setup();
    const btn = el().querySelector<HTMLButtonElement>('tbody tr.is-open .rs-row-actions .rd-btn')!;
    btn.click();
    tick(WAIT); // acknowledge
    tick(WAIT); // reload
    fixture.detectChanges();
    expect(el().querySelectorAll('tbody tr.is-open').length).toBe(1);
    expect(navigate).not.toHaveBeenCalled(); // the click did not open the report
    discardPeriodicTasks();
  }));

  it('a new SOS (notifications hub) reloads the list at once', fakeAsync(() => {
    setup();
    const list = spyOn(api, 'list').and.callThrough();
    alerts.reports.set(1);
    fixture.detectChanges();
    expect(list).toHaveBeenCalledTimes(1);
    tick(WAIT);
    discardPeriodicTasks();
  }));

  it('the sound switch flips the saved choice', fakeAsync(() => {
    setup();
    el().querySelector<HTMLButtonElement>('.rs-sound')!.click();
    expect(alerts.setSound).toHaveBeenCalledWith(false);
    discardPeriodicTasks();
  }));
});

describe('RideSafetyDetailComponent: one report (TAS-3659)', () => {
  let fixture: ComponentFixture<RideSafetyDetailComponent>;
  let component: RideSafetyDetailComponent;
  let api: RideSafetyLocalService;
  let permissions: WritableSignal<string[]>;
  const el = (): HTMLElement => fixture.nativeElement;

  function idWith(status: string): string {
    let page: RideSafetyPage | undefined;
    api.list({ status: 'all', pageNumber: 1, pageSize: 50 }).subscribe((p) => (page = p));
    tick(WAIT);
    return page!.items.find((i) => i.statusKey === status)!.incidentId;
  }

  function setup(status: string, perms = ['RideSafety.View', 'RideSafety.Manage', 'RideTrips.Manage']) {
    api = new RideSafetyLocalService();
    const id = idWith(status);
    permissions = signal(perms);
    TestBed.configureTestingModule({
      imports: [RideSafetyDetailComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideSafetyApi, useValue: api },
        { provide: RideTripsApi, useValue: new RideTripsLocalService() },
        { provide: RideSosAlertService, useValue: alertsStub() },
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ incidentId: id })) } },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate').and.returnValue(Promise.resolve(true)) } },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']) },
        { provide: LoginService, useValue: { permissions } },
        { provide: GoogleMapsLoaderService, useValue: { load: () => new Promise<void>(() => {}) } },
      ],
    });
    fixture = TestBed.createComponent(RideSafetyDetailComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    tick(WAIT);
    fixture.detectChanges();
  }

  it('an open report: waiting clock, acknowledge, close and emergency end', fakeAsync(() => {
    setup('open');
    expect(el().querySelector('.rsd-timer')).not.toBeNull();
    expect(component.showAck()).toBeTrue();
    expect(component.showResolve()).toBeTrue();
    expect(component.showEnd()).toBeTrue();
    expect(el().querySelectorAll('.rsd-step').length).toBeGreaterThan(0);
    discardPeriodicTasks();
  }));

  it('view-only admins see a lock note instead of the actions; emergency end follows RideTrips.Manage', fakeAsync(() => {
    setup('open', ['RideSafety.View']);
    expect(component.showAck()).toBeFalse();
    expect(component.showResolve()).toBeFalse();
    expect(component.showEnd()).toBeFalse();
    expect(el().querySelector('.rsd-viewonly')).not.toBeNull();
    discardPeriodicTasks();
  }));

  it('close needs an outcome and a note, then shows the report closed', fakeAsync(() => {
    setup('acknowledged');
    component.openResolve();
    component.submitResolve();
    expect(component.outcomeError()).not.toBeNull();
    expect(component.noteError()).not.toBeNull();

    component.pickOutcome('handled_by_support');
    component.onNoteInput('تواصلنا مع الراكبة وانتهت الحالة.');
    component.submitResolve();
    tick(WAIT); // resolve
    tick(WAIT); // reload
    fixture.detectChanges();
    expect(component.resolveOpen()).toBeFalse();
    expect(component.incident()?.statusKey).toBe('resolved');
    expect(component.detail()?.resolutionNote).toBe('تواصلنا مع الراكبة وانتهت الحالة.');
    expect(component.showResolve()).toBeFalse();
    discardPeriodicTasks();
  }));

  it('BUG-4664: the press count takes its plural form, and the actor tag starts with a capital in English', fakeAsync(() => {
    setup('open');
    const translate = TestBed.inject(TranslateService);
    // As in src/assets/i18n/en.json.
    translate.setTranslation('en', { d3: { ride: { safety: { detail: {
      presses: { one: 'Button pressed once', other: 'Button pressed {{count}} times' },
      event: { reported: 'The {{actor}} sent the report' },
      actor: { rider: 'rider', driver: 'captain', system: 'System', admin: 'Lfeen team' },
      actorLabel: { rider: 'Rider', driver: 'Captain', system: 'System', admin: 'Lfeen team' },
    } } } } });
    translate.use('en');
    component.load();
    tick(WAIT);
    fixture.detectChanges();

    const n = component.incident()!.pressCount;
    expect(el().querySelector('.rsd-meta')?.textContent).toContain(n === 1 ? 'Button pressed once' : `Button pressed ${n} times`);
    // The sentence keeps the lower-case word; the tag beside it is a label.
    const steps = Array.from(el().querySelectorAll('.rsd-step'));
    const reported = steps.find((s) => s.querySelector('strong')?.textContent?.includes('sent the report'))!;
    expect(reported.querySelector('strong')?.textContent?.trim()).toMatch(/^The (rider|captain) sent the report$/);
    const actors = steps.map((s) => s.querySelector('.rsd-actor')?.textContent?.trim()).filter((a): a is string => !!a);
    expect(actors.length).toBeGreaterThan(0);
    for (const a of actors) expect(['Rider', 'Captain', 'System', 'Lfeen team']).toContain(a);
    discardPeriodicTasks();
  }));

  it('a closed report has no actions', fakeAsync(() => {
    setup('resolved');
    expect(component.showAck()).toBeFalse();
    expect(component.showResolve()).toBeFalse();
    expect(component.showEnd()).toBeFalse();
    expect(el().querySelector('.rsd-note')).not.toBeNull();
    discardPeriodicTasks();
  }));
});

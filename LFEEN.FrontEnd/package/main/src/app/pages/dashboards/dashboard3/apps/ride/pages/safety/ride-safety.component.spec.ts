import { WritableSignal, signal } from '@angular/core';
import { ComponentFixture, TestBed, discardPeriodicTasks, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject } from 'rxjs';
import { GoogleMapsLoaderService } from 'src/app/services/google-maps-loader.service';
import { LoginService } from '../../../../services/login/login.service';
import { RideSafetyIncident, RideSafetyPage } from '../../interfaces/ride-safety.model';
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

  describe('BUG-5286: the history and the alert line read what the core sends', () => {
    // As in src/assets/i18n/ar.json.
    function useArabic() {
      const translate = TestBed.inject(TranslateService);
      translate.setTranslation('ar', { d3: { ride: { safety: {
        outcome: { false_alarm: 'إنذار خاطئ', handled_by_support: 'تعامل معه الدعم' },
        driverReason: { vehicle_breakdown: 'عطل في المركبة' },
        alertError: {
          WEBHOOK_NOT_SET: 'لم يُضبط رابط شات فريق التشغيل',
          default: 'تعذّر إرسال آخر تنبيه إلى شات فريق التشغيل، وتُعاد المحاولة تلقائيًا.',
          stopped: 'تعذّر إرسال آخر تنبيه إلى شات فريق التشغيل، وقد توقفت التنبيهات لهذا البلاغ.',
        },
        detail: {
          event: {
            resolved: 'أُغلق البلاغ', crash_detected: 'اكتُشف حادث تلقائيًا', reporter_safe: 'أكّد المبلِّغ أنه بأمان',
            reopened: 'أُعيد فتح البلاغ', alerts_closed: 'أُوقفت التنبيهات', unknown: '{{kind}}',
          },
          eventReason: 'السبب: {{reason}}',
          eventOutcome: 'النتيجة: {{outcome}}',
        },
      } } } });
      translate.use('ar');
    }

    function withEvents(events: { kind: string; actor: string | null; note: string | null }[], incident: Partial<RideSafetyIncident> = {}) {
      const d = component.detail()!;
      component.detail.set({
        ...d,
        incident: { ...d.incident, ...incident },
        events: events.map((e, n) => ({ ...e, occurredAtUtc: new Date(Date.UTC(2026, 11, 29, 10, n)).toISOString() })),
      });
      fixture.detectChanges();
    }

    it('crash_detected, reporter_safe, reopened and alerts_closed have titles; the reopen reason is translated', fakeAsync(() => {
      setup('resolved');
      useArabic();
      withEvents([
        { kind: 'crash_detected', actor: 'system', note: null },
        { kind: 'reporter_safe', actor: 'rider', note: null },
        { kind: 'reopened', actor: 'driver', note: 'vehicle_breakdown' },
        { kind: 'alerts_closed', actor: 'system', note: null },
      ]);
      const [crash, safe, reopened, closed] = component.timeline();
      expect(crash.title).toBe('اكتُشف حادث تلقائيًا');
      expect(safe.title).toBe('أكّد المبلِّغ أنه بأمان');
      expect(safe.tone).toBe('green');
      expect(reopened.title).toBe('أُعيد فتح البلاغ');
      expect(reopened.detail).toBe('السبب: عطل في المركبة');
      expect(closed.title).toBe('أُوقفت التنبيهات');
      const text = el().querySelector('.rsd-timeline')!.textContent!;
      for (const raw of ['crash_detected', 'reporter_safe', 'reopened', 'alerts_closed', 'vehicle_breakdown']) expect(text).not.toContain(raw);
      discardPeriodicTasks();
    }));

    it('"resolved" shows the report outcome and the close note apart, not "Outcome: <note>"', fakeAsync(() => {
      setup('resolved');
      useArabic();
      withEvents([{ kind: 'resolved', actor: 'admin', note: 'اختبار TAS-4109 (QA)' }], { outcome: 'false_alarm' });
      const resolved = component.timeline()[0];
      expect(resolved.detail).toBe('النتيجة: إنذار خاطئ');
      expect(resolved.quote).toBe('اختبار TAS-4109 (QA)');
      expect(el().querySelector('.rsd-step .rsd-quote')?.textContent).toContain('اختبار TAS-4109 (QA)');
      discardPeriodicTasks();
    }));

    it('after a reopen, only the last close carries the report outcome; an outcome-key note still reads as the outcome', fakeAsync(() => {
      setup('resolved');
      useArabic();
      withEvents([
        { kind: 'resolved', actor: 'admin', note: 'QA TAS-3859' },
        { kind: 'reopened', actor: 'driver', note: 'vehicle_breakdown' },
        { kind: 'resolved', actor: 'admin', note: 'handled_by_support' },
      ], { outcome: 'false_alarm' });
      const [first, , last] = component.timeline();
      expect(first.detail).toBeNull();
      expect(first.quote).toBe('QA TAS-3859');
      expect(last.detail).toBe('النتيجة: تعامل معه الدعم');
      expect(last.quote).toBeNull();
      discardPeriodicTasks();
    }));

    it('a closed report does not promise an automatic retry; an open one still does', fakeAsync(() => {
      setup('resolved');
      useArabic();
      withEvents([], { lastAlertError: 'HTTP_500', nextAlertAtUtc: null });
      expect(component.alertsStopped()).toBeTrue();
      const alert = el().querySelector('.rsd-card .rd-alert.is-warn')!.textContent!;
      expect(alert).toContain('توقفت التنبيهات');
      expect(alert).not.toContain('تُعاد المحاولة');

      withEvents([], { statusKey: 'open', lastAlertError: 'HTTP_500', nextAlertAtUtc: new Date(Date.now() + 60_000).toISOString() });
      expect(component.alertsStopped()).toBeFalse();
      expect(el().querySelector('.rsd-card .rd-alert.is-warn')!.textContent).toContain('تُعاد المحاولة تلقائيًا');

      withEvents([], { statusKey: 'resolved', lastAlertError: 'WEBHOOK_NOT_SET', nextAlertAtUtc: null });
      expect(el().querySelector('.rsd-card .rd-alert.is-warn')!.textContent).toContain('لم يُضبط رابط شات فريق التشغيل');
      discardPeriodicTasks();
    }));
  });

  it('a closed report has no actions', fakeAsync(() => {
    setup('resolved');
    expect(component.showAck()).toBeFalse();
    expect(component.showResolve()).toBeFalse();
    expect(component.showEnd()).toBeFalse();
    expect(el().querySelector('.rsd-note')).not.toBeNull();
    discardPeriodicTasks();
  }));
});

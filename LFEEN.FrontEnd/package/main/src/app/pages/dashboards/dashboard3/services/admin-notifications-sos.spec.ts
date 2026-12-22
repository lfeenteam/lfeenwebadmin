import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ToastrService } from 'ngx-toastr';
import { Subject, of } from 'rxjs';
import { CoreService } from 'src/app/services/core.service';
import { RideSosAlertService } from '../apps/ride/services/ride-sos-alert.service';
import { AdminNotificationRealtimeEvent } from '../interfaces/admin-notification.model';
import { iconOf, routeFor, severityOf, typesOf } from '../pages-d3/notifications/notification-presentation';
import { AdminNotificationsService } from './admin-notifications.service';
import { AdminNotificationsStore } from './admin-notifications-store.service';
import { LoginService } from './login/login.service';
import { ActivePlatform } from './platform.service';

/** TAS-3659: a Lfeen Ride SOS notification rings, pops up longer and opens the report; nothing else changes. */
describe('AdminNotificationsStore: Lfeen Ride SOS (TAS-3659)', () => {
  let store: AdminNotificationsStore;
  let toastr: { info: jasmine.Spy };
  let alerts: { reported: jasmine.Spy; open: jasmine.Spy };
  let tap: Subject<void>;

  const event = (type: string, over: Partial<AdminNotificationRealtimeEvent> = {}): AdminNotificationRealtimeEvent => ({
    id: `${type}-1`, type, titleAr: 'عنوان', titleEn: 'Title', bodyAr: 'نص', bodyEn: 'Body', isRead: false,
    createdAt: new Date().toISOString(), referenceId: 'inc-1', referenceType: 'RideSafetyIncident', unreadCount: 1, showBrowserAlert: true,
    ...over,
  });
  const receive = (e: AdminNotificationRealtimeEvent) =>
    (store as unknown as { receive(e: AdminNotificationRealtimeEvent): void }).receive(e);

  beforeEach(() => {
    tap = new Subject<void>();
    toastr = { info: jasmine.createSpy('info').and.returnValue({ onTap: tap }) };
    alerts = { reported: jasmine.createSpy('reported'), open: jasmine.createSpy('open') };
    TestBed.configureTestingModule({
      providers: [
        { provide: AdminNotificationsService, useValue: { getNotifications: () => of({ items: [], totalCount: 0 }), getUnreadCount: () => of({ unreadCount: 0 }) } },
        { provide: LoginService, useValue: { loggingOut$: new Subject<void>(), getToken: () => '' } },
        { provide: CoreService, useValue: { getLanguage: () => 'ar', getOptionsSignal: () => signal({ language: 'ar' }) } },
        { provide: ToastrService, useValue: toastr },
        { provide: RideSosAlertService, useValue: alerts },
      ],
    });
    store = TestBed.inject(AdminNotificationsStore);
  });

  it('an SOS rings and its pop-up opens the report', () => {
    receive(event('RideSosReported'));
    expect(alerts.reported).toHaveBeenCalledTimes(1);
    expect(toastr.info).toHaveBeenCalledWith('نص', 'عنوان', jasmine.objectContaining({ closeButton: true }));
    tap.next();
    expect(alerts.open).toHaveBeenCalledWith('inc-1', 'ar');
  });

  it('an SOS rings even inside the other platform (the pop-up still shows there)', () => {
    TestBed.inject(ActivePlatform).key.set('lfeen');
    store = TestBed.runInInjectionContext(() => new AdminNotificationsStore());
    receive(event('RideSosReported'));
    expect(alerts.reported).toHaveBeenCalledTimes(1);
    expect(toastr.info).toHaveBeenCalled();
  });

  it('the pop-up honours the alert switches; the sound has its own (on the SOS page)', () => {
    receive(event('RideSosReported', { showBrowserAlert: false }));
    expect(toastr.info).not.toHaveBeenCalled();
    expect(alerts.reported).toHaveBeenCalledTimes(1);
  });

  it('other types: no sound and the same pop-up as before (two arguments)', () => {
    receive(event('ComplaintCreated', { referenceType: 'Complaint' }));
    expect(alerts.reported).not.toHaveBeenCalled();
    expect(toastr.info).toHaveBeenCalledOnceWith('نص', 'عنوان');
  });
});

describe('notification presentation: Lfeen Ride SOS (TAS-3659)', () => {
  const sos = { id: 'n1', type: 'RideSosReported', title: '', body: '', isRead: false, readAt: null, createdAt: '', referenceId: 'inc-9', referenceType: 'RideSafetyIncident' };

  it('opens the report page', () => {
    expect(routeFor(sos)).toEqual({ commands: ['ride', 'sos', 'inc-9'] });
  });

  it('has its own icon and the error tone, without joining any tab filter', () => {
    expect(iconOf('RideSosReported')).toBe('shield-exclamation');
    expect(severityOf('RideSosReported')).toBe('error');
    for (const tab of ['complaints', 'reviews', 'inquiries', 'finance', 'system'] as const) {
      expect(typesOf(tab)).not.toContain('RideSosReported');
    }
  });
});

import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subject, of } from 'rxjs';
import { LoginService } from '../../../services/login/login.service';
import { ReleaseConfig } from '../interfaces/control-center.model';
import { ControlCenterService } from '../services/control-center.service';
import { MaintenanceComponent, maintenanceState } from './maintenance.component';

/**
 * BUG-4153: "All" showed one platform's (ended) window as if it were both, and a window that
 * already ended stayed "enabled" with its old dates, so a message-only save was rejected.
 */
describe('MaintenanceComponent – mixed platforms and ended windows (BUG-4153)', () => {
  // 16 Dec 2026, 08:00 Riyadh.
  const NOW = new Date('2026-12-16T05:00:00Z');

  const row = (platform: 'Android' | 'Ios', patch: Partial<ReleaseConfig> = {}): ReleaseConfig => ({
    id: platform, app: 'Host' as ReleaseConfig['app'], platform,
    minSupportedVersion: null, latestVersion: null, storeUrl: null,
    updateMessageAr: null, updateMessageEn: null, enforceMinVersionOnServer: false,
    isMaintenanceEnabled: false, isMaintenanceActiveNow: false,
    maintenanceMessageAr: null, maintenanceMessageEn: null,
    maintenanceStartsAtUtc: null, maintenanceEndsAtUtc: null,
    updatedAtUtc: null, minVersionImpact: null,
    ...patch,
  });

  // Android: 14 Dec 09:00–11:00 Riyadh (ended). iOS: 16 Dec 09:00–11:00 Riyadh (ahead).
  const androidEnded = () => row('Android', {
    isMaintenanceEnabled: true, maintenanceMessageAr: 'رسالة أندرويد',
    maintenanceStartsAtUtc: '2026-12-14T06:00:00Z', maintenanceEndsAtUtc: '2026-12-14T08:00:00Z',
  });
  const iosScheduled = () => row('Ios', {
    isMaintenanceEnabled: true, maintenanceMessageAr: 'رسالة iOS',
    maintenanceStartsAtUtc: '2026-12-16T06:00:00Z', maintenanceEndsAtUtc: '2026-12-16T08:00:00Z',
  });

  let component: MaintenanceComponent;
  let service: jasmine.SpyObj<ControlCenterService>;
  let dialogResult: Subject<boolean>;
  let dialogOpen: jasmine.Spy;

  function setup(rows: ReleaseConfig[]): void {
    service.getReleases.and.returnValue(of(rows));
    component = TestBed.createComponent(MaintenanceComponent).componentInstance;
    component.ngOnInit();
  }

  beforeEach(() => {
    jasmine.clock().install();
    jasmine.clock().mockDate(NOW);

    service = jasmine.createSpyObj<ControlCenterService>('ControlCenterService', ['getReleases', 'saveMaintenance']);
    service.saveMaintenance.and.returnValue(of([]));
    dialogResult = new Subject<boolean>();
    dialogOpen = jasmine.createSpy('open').and.callFake(() => ({ afterClosed: () => dialogResult }));

    TestBed.configureTestingModule({
      imports: [MaintenanceComponent, TranslateModule.forRoot()],
      providers: [
        { provide: ControlCenterService, useValue: service },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error']) },
        { provide: MatDialog, useValue: { open: dialogOpen } },
        { provide: LoginService, useValue: { permissions: () => ['AppRuntime.ManageMaintenance'], sidebar: () => [] } },
      ],
    });
    TestBed.overrideComponent(MaintenanceComponent, { set: { template: '', imports: [] } });
  });

  afterEach(() => jasmine.clock().uninstall());

  describe('maintenanceState', () => {
    it('reads the real state, not just the enabled flag', () => {
      expect(maintenanceState(row('Ios'))).toBe('off');
      expect(maintenanceState(androidEnded())).toBe('expired');
      expect(maintenanceState(iosScheduled())).toBe('scheduled');
      expect(maintenanceState(row('Ios', { isMaintenanceEnabled: true, isMaintenanceActiveNow: true }))).toBe('active');
      expect(maintenanceState(row('Ios', { isMaintenanceEnabled: true }))).withContext('open-ended, no window').toBe('active');
    });
  });

  describe('"All" with different platforms', () => {
    beforeEach(() => setup([androidEnded(), iosScheduled()]));

    it('fills the form from the scheduled platform, not the first enabled one', () => {
      const v = component.form.getRawValue();
      expect(v.target).toBe('All');
      expect(v.enabled).toBeTrue();
      expect(v.startsAt).toBe('2026-12-16T09:00');
      expect(v.endsAt).toBe('2026-12-16T11:00');
      expect(v.messageAr).toBe('رسالة iOS');
    });

    it('shows the "platforms differ" note', () => {
      expect(component.platformsDiffer).toBeTrue();
      expect(component.mixedNote).toBe('d3.controlCenter.maintenance.mixedNote');
      expect(component.expiredNote).withContext('iOS is still scheduled').toBeNull();
    });

    it('asks before overwriting both platforms, and sends nothing if cancelled', () => {
      component.form.controls.messageAr.setValue('رسالة جديدة');
      component.form.markAsDirty();
      component.onSave();

      expect(dialogOpen).toHaveBeenCalledTimes(1);
      expect(dialogOpen.calls.mostRecent().args[1].data.title).toBe('d3.controlCenter.maintenance.confirmUnify.title');
      dialogResult.next(false);
      expect(service.saveMaintenance).not.toHaveBeenCalled();
    });

    it('saves with target All once confirmed', () => {
      component.form.controls.messageAr.setValue('رسالة جديدة');
      component.form.markAsDirty();
      component.onSave();
      dialogResult.next(true);

      expect(service.saveMaintenance).toHaveBeenCalledOnceWith('client', jasmine.objectContaining({
        target: 'All', isEnabled: true, messageAr: 'رسالة جديدة',
        startsAt: '2026-12-16T09:00:00+03:00', endsAt: '2026-12-16T11:00:00+03:00',
      }));
    });
  });

  describe('a window that already ended', () => {
    beforeEach(() => {
      setup([androidEnded(), iosScheduled()]);
      component.setTarget('Android');
    });

    it('is shown as off with no old dates, but keeps the message', () => {
      const v = component.form.getRawValue();
      expect(v.enabled).toBeFalse();
      expect(v.scheduled).toBeFalse();
      expect(v.startsAt).toBeNull();
      expect(v.endsAt).toBeNull();
      expect(v.messageAr).toBe('رسالة أندرويد');
      expect(component.expiredNote).toBe('d3.controlCenter.maintenance.expiredNote');
      expect(component.mixedNote).toBeNull();
    });

    it('lets a message-only edit save without a schedule error or a dialog', () => {
      component.form.controls.messageAr.setValue('نص معدّل');
      component.form.markAsDirty();
      component.onSave();

      expect(dialogOpen).not.toHaveBeenCalled();
      expect(component.scheduleError).toBeNull();
      expect(service.saveMaintenance).toHaveBeenCalledOnceWith('client', {
        target: 'Android', isEnabled: false, messageAr: 'نص معدّل', messageEn: '',
      });
    });

    it('asks for confirmation when switched on again (users will be locked out)', () => {
      component.form.patchValue({ enabled: true });
      component.form.markAsDirty();
      component.onSave();

      expect(dialogOpen).toHaveBeenCalledTimes(1);
      expect(dialogOpen.calls.mostRecent().args[1].data.title).toBe('d3.controlCenter.maintenance.confirm.title');
    });
  });

  describe('unchanged behaviour', () => {
    it('no note and no unify dialog when both platforms are off', () => {
      setup([row('Android'), row('Ios')]);
      expect(component.platformsDiffer).toBeFalse();
      expect(component.mixedNote).toBeNull();
      expect(component.expiredNote).toBeNull();
    });

    it('an ended window next to an off platform is not a difference', () => {
      // Same stored message on both, so only the state is compared (BUG-4528 covers messages).
      setup([androidEnded(), row('Ios', { maintenanceMessageAr: 'رسالة أندرويد' })]);
      expect(component.platformsDiffer).toBeFalse();
      expect(component.mixedNote).toBeNull();
    });

    it('both platforms on the same live window are not a difference', () => {
      const live = { isMaintenanceEnabled: true, isMaintenanceActiveNow: true, maintenanceEndsAtUtc: '2026-12-16T08:00:00Z' };
      setup([row('Android', live), row('Ios', live)]);
      expect(component.platformsDiffer).toBeFalse();
      expect(component.form.getRawValue().enabled).toBeTrue();
      expect(component.form.getRawValue().endsAt).toBe('2026-12-16T11:00');
    });

    it('one platform under maintenance and the other off still shows the note', () => {
      setup([row('Android', { isMaintenanceEnabled: true, isMaintenanceActiveNow: true }), row('Ios')]);
      expect(component.mixedNote).toBe('d3.controlCenter.maintenance.mixedNote');
      expect(component.form.getRawValue().enabled).toBeTrue();
    });
  });
});

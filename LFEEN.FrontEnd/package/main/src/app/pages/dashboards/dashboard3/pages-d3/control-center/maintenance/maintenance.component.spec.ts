import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subject, of, throwError } from 'rxjs';
import { LoginService } from '../../../services/login/login.service';
import { ReleaseConfig } from '../interfaces/control-center.model';
import { ControlCenterService } from '../services/control-center.service';
import { MaintenanceComponent } from './maintenance.component';

/** BUG-3803: the end time passing while the form is open must be caught before (and after) the save. */
describe('MaintenanceComponent – end time passes while the form is open', () => {
  // 12:00 Riyadh (UTC+3).
  const NOW = new Date('2026-12-13T09:00:00Z');
  const AFTER_END = new Date('2026-12-13T09:05:00Z');
  const END_LOCAL = '2026-12-13T12:02';

  const row = (platform: 'Android' | 'Ios'): ReleaseConfig => ({
    id: platform, app: 'Client' as ReleaseConfig['app'], platform,
    minSupportedVersion: null, latestVersion: null, storeUrl: null,
    updateMessageAr: null, updateMessageEn: null, enforceMinVersionOnServer: false,
    isMaintenanceEnabled: false, isMaintenanceActiveNow: false,
    maintenanceMessageAr: null, maintenanceMessageEn: null,
    maintenanceStartsAtUtc: null, maintenanceEndsAtUtc: null,
    updatedAtUtc: null, minVersionImpact: null,
  });

  let component: MaintenanceComponent;
  let service: jasmine.SpyObj<ControlCenterService>;
  let dialogResult: Subject<boolean>;

  beforeEach(() => {
    jasmine.clock().install();
    jasmine.clock().mockDate(NOW);

    service = jasmine.createSpyObj<ControlCenterService>('ControlCenterService', ['getReleases', 'saveMaintenance']);
    service.getReleases.and.returnValue(of([row('Android'), row('Ios')]));
    dialogResult = new Subject<boolean>();

    TestBed.configureTestingModule({
      imports: [MaintenanceComponent, TranslateModule.forRoot()],
      providers: [
        { provide: ControlCenterService, useValue: service },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error']) },
        { provide: MatDialog, useValue: { open: () => ({ afterClosed: () => dialogResult }) } },
        { provide: LoginService, useValue: { permissions: () => ['AppRuntime.ManageMaintenance'], sidebar: () => [] } },
      ],
    });
    // Logic only: the real template pulls in the whole Material/Tabler UI.
    TestBed.overrideComponent(MaintenanceComponent, { set: { template: '', imports: [] } });

    component = TestBed.createComponent(MaintenanceComponent).componentInstance;
    component.ngOnInit();

    // Admin schedules maintenance to end two minutes from now.
    component.form.patchValue({ enabled: true, scheduled: true, endsAt: END_LOCAL });
    component.form.markAsDirty();
  });

  afterEach(() => jasmine.clock().uninstall());

  it('is valid while the end time is still ahead', () => {
    expect(component.form.valid).toBeTrue();
  });

  it('blocks the save and shows the Arabic schedulePast message once the end time passed with no edit', () => {
    jasmine.clock().mockDate(AFTER_END);
    expect(component.form.valid).withContext('stale state before the fix').toBeTrue();

    component.onSave();
    dialogResult.next(true);

    expect(service.saveMaintenance).not.toHaveBeenCalled();
    expect(component.scheduleError).toBe('d3.controlCenter.maintenance.errors.schedulePast');
    expect(component.generalServerError).toBeNull();
  });

  it('re-checks after the confirmation dialog, when the end time passed while it was open', () => {
    component.onSave();
    jasmine.clock().mockDate(AFTER_END);
    dialogResult.next(true);

    expect(service.saveMaintenance).not.toHaveBeenCalled();
    expect(component.scheduleError).toBe('d3.controlCenter.maintenance.errors.schedulePast');
  });

  it('shows our message instead of the raw server text when the end time passes in flight', () => {
    service.saveMaintenance.and.callFake(() => {
      jasmine.clock().mockDate(AFTER_END);
      return throwError(() => new HttpErrorResponse({
        status: 400, error: { message: 'endsAtUtc must be in the future.', errorCode: 'VALIDATION_ERROR' },
      }));
    });

    component.onSave();
    dialogResult.next(true);

    expect(service.saveMaintenance).toHaveBeenCalledTimes(1);
    expect(component.generalServerError).toBeNull();
    expect(component.scheduleError).toBe('d3.controlCenter.maintenance.errors.schedulePast');
  });

  it('still shows other server rejections when the schedule is valid', () => {
    service.saveMaintenance.and.returnValue(throwError(() => new HttpErrorResponse({
      status: 400, error: { message: 'Some other rejection', errorCode: 'VALIDATION_ERROR' },
    })));

    component.onSave();
    dialogResult.next(true);

    expect(component.generalServerError).toBe('Some other rejection');
    expect(component.scheduleError).toBeNull();
  });

  it('saves normally when the end time is still ahead', () => {
    service.saveMaintenance.and.returnValue(of([]));

    component.onSave();
    dialogResult.next(true);

    expect(service.saveMaintenance).toHaveBeenCalledOnceWith('client', jasmine.objectContaining({
      isEnabled: true, endsAt: '2026-12-13T12:02:00+03:00', startsAt: null,
    }));
  });

  it('sends nothing when the confirmation is cancelled', () => {
    component.onSave();
    dialogResult.next(false);
    expect(service.saveMaintenance).not.toHaveBeenCalled();
  });
});

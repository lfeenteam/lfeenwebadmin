import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';
import { LoginService } from '../../../services/login/login.service';
import { ReleaseConfig, VersionImpact, compareVersions, isValidVersion } from '../interfaces/control-center.model';
import { ControlCenterService } from '../services/control-center.service';
import { AppUpdatesComponent } from './app-updates.component';

/**
 * BUG-3954: the version fields accepted "4.9.1.0.2" / "99999999999", the API rejected them
 * (AppVersion.TryParse: 1–4 parts, each an int32, ≤ 32 chars) and the raw message showed
 * in a banner. The form now applies the server's rule and blocks the request.
 */

const row = (overrides: Partial<ReleaseConfig> = {}): ReleaseConfig => ({
  id: 'Ios', app: 'Client' as ReleaseConfig['app'], platform: 'Ios',
  minSupportedVersion: '4.5.0', latestVersion: '4.8.0', storeUrl: null,
  updateMessageAr: null, updateMessageEn: null, enforceMinVersionOnServer: false,
  isMaintenanceEnabled: false, isMaintenanceActiveNow: false,
  maintenanceMessageAr: null, maintenanceMessageEn: null,
  maintenanceStartsAtUtc: null, maintenanceEndsAtUtc: null,
  updatedAtUtc: null, minVersionImpact: null,
  ...overrides,
});

describe('BUG-3954 – isValidVersion matches the server rule', () => {
  it('accepts 1 to 4 numeric parts up to int32', () => {
    for (const v of ['4', '4.8', '4.8.0', '1.2.3.4', '2147483647', '0.0.0.0', '10.0.1.3']) {
      expect(isValidVersion(v)).withContext(v).toBeTrue();
    }
  });

  it('rejects more than 4 parts, int32 overflow, long text and bad shapes', () => {
    for (const v of ['4.9.1.0.2', '99999999999', '2147483648', '1.2147483648', '4.', '.4', '4..8', 'v4.8', '4.8 ', '', '1-2']) {
      expect(isValidVersion(v)).withContext(JSON.stringify(v)).toBeFalse();
    }
  });

  it('rejects text longer than 32 characters', () => {
    const long = '1234567890.1234567890.1234567890.12'; // 4 parts, 35 chars
    expect(long.length).toBeGreaterThan(32);
    expect(isValidVersion(long)).toBeFalse();
  });

  it('compareVersions is unchanged (4.10 > 4.9)', () => {
    expect(compareVersions('4.10', '4.9')).toBeGreaterThan(0);
    expect(compareVersions('4.8', '4.8.0')).toBe(0);
  });
});

describe('BUG-3954 – App updates form blocks versions the server rejects', () => {
  let component: AppUpdatesComponent;
  let service: jasmine.SpyObj<ControlCenterService>;

  function create(release: ReleaseConfig = row()) {
    service = jasmine.createSpyObj<ControlCenterService>('ControlCenterService', ['getReleases', 'saveRelease', 'getVersionImpact']);
    service.getReleases.and.returnValue(of([release]));
    service.saveRelease.and.returnValue(of(release));
    service.getVersionImpact.and.returnValue(of(null as unknown as VersionImpact));
    TestBed.configureTestingModule({
      imports: [AppUpdatesComponent, TranslateModule.forRoot()],
      providers: [
        { provide: ControlCenterService, useValue: service },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error']) },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
        { provide: LoginService, useValue: { permissions: () => ['appruntime.view', 'appruntime.managereleases'], sidebar: () => [], isLoggedIn: () => true } },
      ],
    });
    TestBed.overrideComponent(AppUpdatesComponent, { set: { template: '', imports: [] } });
    component = TestBed.createComponent(AppUpdatesComponent).componentInstance;
    component.ngOnInit();
  }

  function type(name: 'latestVersion' | 'minSupportedVersion', value: string) {
    const control = component.form.controls[name];
    control.setValue(value);
    control.markAsDirty();
    control.markAsTouched();
  }

  for (const bad of ['4.9.1.0.2', '99999999999']) {
    it(`latest version "${bad}": field error under the input, no request`, () => {
      create();
      type('latestVersion', bad);
      component.onSave();
      expect(component.fieldError('latestVersion')).toBe('d3.controlCenter.updates.errors.version');
      expect(service.saveRelease).not.toHaveBeenCalled();
      expect(component.generalError).toBeNull();
    });

    it(`minimum version "${bad}": field error under the input, no request`, () => {
      create();
      type('minSupportedVersion', bad);
      component.onSave();
      expect(component.fieldError('minSupportedVersion')).toBe('d3.controlCenter.updates.errors.version');
      expect(service.saveRelease).not.toHaveBeenCalled();
    });
  }

  it('a valid 4-part version still saves', () => {
    create();
    type('latestVersion', '4.9.1.2');
    component.onSave();
    expect(component.fieldError('latestVersion')).toBeNull();
    expect(service.saveRelease).toHaveBeenCalledTimes(1);
    expect(service.saveRelease.calls.mostRecent().args[2].latestVersion).toBe('4.9.1.2');
  });

  it('min newer than latest still shows the order error without a request', () => {
    create();
    type('latestVersion', '4.9');
    type('minSupportedVersion', '4.10');
    component.onSave();
    expect(component.fieldError('minSupportedVersion')).toBe('d3.controlCenter.updates.errors.versionOrder');
    expect(service.saveRelease).not.toHaveBeenCalled();
  });

  it('an empty minimum is still allowed with the optional policy', () => {
    create();
    type('minSupportedVersion', '');
    expect(component.form.controls.minSupportedVersion.valid).toBeTrue();
  });

  it('an invalid minimum is not shown in the forced-update preview note', () => {
    create();
    type('minSupportedVersion', '4.9.1.0.2');
    expect(component.minVersionLabel).toBe('');
  });
});

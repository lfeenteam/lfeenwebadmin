import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';
import { LoginService } from '../../../services/login/login.service';
import { ReleaseConfig } from '../interfaces/control-center.model';
import { ControlCenterService } from '../services/control-center.service';
import { AppUpdatesComponent } from './app-updates.component';

/**
 * BUG-4527: with no saved message, the "Optional update" preview showed the forced default
 * text ("…required… to continue") under the "Update available" title and the "Later" button.
 */

const row = (overrides: Partial<ReleaseConfig> = {}): ReleaseConfig => ({
  id: 'Ios', app: 'Client' as ReleaseConfig['app'], platform: 'Ios',
  minSupportedVersion: '1.0.0', latestVersion: '1.0.0', storeUrl: null,
  updateMessageAr: null, updateMessageEn: null, enforceMinVersionOnServer: false,
  isMaintenanceEnabled: false, isMaintenanceActiveNow: false,
  maintenanceMessageAr: null, maintenanceMessageEn: null,
  maintenanceStartsAtUtc: null, maintenanceEndsAtUtc: null,
  updatedAtUtc: null, minVersionImpact: null,
  ...overrides,
});

describe('BUG-4527 – App updates preview: default text follows the policy', () => {
  let component: AppUpdatesComponent;

  function create(release: ReleaseConfig) {
    const service = jasmine.createSpyObj<ControlCenterService>('ControlCenterService', ['getReleases', 'saveRelease', 'getVersionImpact']);
    service.getReleases.and.returnValue(of([release]));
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

  it('optional policy with no saved message uses the optional default text', () => {
    create(row());
    component.form.controls.policy.setValue('Optional');
    expect(component.previewMessage).toBe('');
    expect(component.previewFallbackKey).toBe('d3.controlCenter.updates.previewFallbackOptional');
  });

  it('forced policy with no saved message keeps the "required… to continue" text', () => {
    create(row());
    component.form.controls.policy.setValue('Forced');
    expect(component.previewFallbackKey).toBe('d3.controlCenter.updates.previewFallbackForced');
  });

  it('switching the policy switches the default text at once', () => {
    create(row());
    component.form.controls.policy.setValue('Forced');
    expect(component.previewFallbackKey).toContain('Forced');
    component.form.controls.policy.setValue('Optional');
    expect(component.previewFallbackKey).toContain('Optional');
  });

  it('a typed message still wins over the default, whatever the policy', () => {
    create(row());
    component.form.controls.messageAr.setValue('حدّث التطبيق الآن');
    for (const policy of ['Optional', 'Forced'] as const) {
      component.form.controls.policy.setValue(policy);
      expect(component.previewMessage).toBe('حدّث التطبيق الآن');
    }
  });
});

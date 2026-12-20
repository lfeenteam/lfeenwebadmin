import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, ParamMap, Router, convertToParamMap } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, of } from 'rxjs';
import { LoginService } from '../../services/login/login.service';
import { ReleaseConfig } from './interfaces/control-center.model';
import { ControlCenterService } from './services/control-center.service';
import { ControlCenterComponent } from './control-center.component';
import { MaintenanceComponent } from './maintenance/maintenance.component';
import { AppUpdatesComponent } from './app-updates/app-updates.component';
import { HealthSettingsComponent } from './alerts-health/health-settings/health-settings.component';

/**
 * BUG-4245: unsaved edits in «Maintenance», «App updates» and the alert thresholds were dropped
 * without a word on a tab / app / platform / target switch, a side-menu click or a reload.
 */

const PERMISSIONS = ['appruntime.view', 'appruntime.managemaintenance', 'appruntime.managereleases', 'appruntime.managealerts'];

const row = (platform: 'Android' | 'Ios', overrides: Partial<ReleaseConfig> = {}): ReleaseConfig => ({
  id: platform, app: 'Client' as ReleaseConfig['app'], platform,
  minSupportedVersion: '1.0.0', latestVersion: '1.2.0', storeUrl: null,
  updateMessageAr: null, updateMessageEn: null, enforceMinVersionOnServer: false,
  isMaintenanceEnabled: false, isMaintenanceActiveNow: false,
  maintenanceMessageAr: null, maintenanceMessageEn: null,
  maintenanceStartsAtUtc: null, maintenanceEndsAtUtc: null,
  updatedAtUtc: null, minVersionImpact: null,
  ...overrides,
});

/** A MatDialog whose "leave without saving?" answers `answer.value`. */
function dialogStub(answer: { value: boolean }) {
  const open = jasmine.createSpy('open').and.callFake(() => ({
    afterOpened: () => of(undefined),
    afterClosed: () => of(answer.value),
  }));
  return { open };
}

const flush = () => new Promise<void>(resolve => setTimeout(resolve));

function baseProviders(service: Partial<ControlCenterService>, dialog: ReturnType<typeof dialogStub>) {
  return [
    { provide: ControlCenterService, useValue: service },
    { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error']) },
    { provide: MatDialog, useValue: dialog },
    { provide: LoginService, useValue: { permissions: () => PERMISSIONS, sidebar: () => [], isLoggedIn: () => true } },
  ];
}

describe('BUG-4245 – Maintenance tab: unsaved edits', () => {
  let component: MaintenanceComponent;
  let service: jasmine.SpyObj<ControlCenterService>;
  let dialog: ReturnType<typeof dialogStub>;
  const answer = { value: false };

  beforeEach(() => {
    answer.value = false;
    dialog = dialogStub(answer);
    service = jasmine.createSpyObj<ControlCenterService>('ControlCenterService', ['getReleases', 'saveMaintenance']);
    service.getReleases.and.callFake(app => of([
      row('Android', { maintenanceMessageAr: `رسالة ${app}` }),
      row('Ios', { maintenanceMessageAr: `رسالة ${app}` }),
    ]));
    TestBed.configureTestingModule({
      imports: [MaintenanceComponent, TranslateModule.forRoot()],
      providers: baseProviders(service, dialog),
    });
    TestBed.overrideComponent(MaintenanceComponent, { set: { template: '', imports: [] } });
    component = TestBed.createComponent(MaintenanceComponent).componentInstance;
    component.ngOnInit();
  });

  const type = (text: string) => {
    component.form.controls.messageAr.setValue(text);
    component.form.markAsDirty();
  };

  it('reports no unsaved changes for a freshly loaded form', () => {
    expect(component.hasUnsavedChanges()).toBeFalse();
  });

  it('reports unsaved changes once the message is edited', () => {
    type('نص جديد');
    expect(component.hasUnsavedChanges()).toBeTrue();
  });

  it('switches the app at once, without asking, when nothing was edited', () => {
    component.selectApp('host');
    expect(dialog.open).not.toHaveBeenCalled();
    expect(component.selectedApp).toBe('host');
    expect(component.form.controls.messageAr.value).toBe('رسالة host');
  });

  it('keeps the typed message and the app when the admin refuses to discard', async () => {
    type('نص جديد');
    await component.selectApp('host');
    expect(dialog.open).toHaveBeenCalledTimes(1);
    expect(component.selectedApp).toBe('client');
    expect(component.form.controls.messageAr.value).toBe('نص جديد');
    expect(service.getReleases).toHaveBeenCalledTimes(1);
  });

  it('switches the app when the admin agrees to discard', async () => {
    answer.value = true;
    type('نص جديد');
    await component.selectApp('host');
    expect(component.selectedApp).toBe('host');
    expect(component.form.controls.messageAr.value).toBe('رسالة host');
    expect(component.hasUnsavedChanges()).toBeFalse();
  });

  it('asks before switching the target platform, and keeps the edits on refusal', async () => {
    type('نص جديد');
    await component.setTarget('Android');
    expect(dialog.open).toHaveBeenCalledTimes(1);
    expect(component.form.controls.target.value).toBe('All');
    expect(component.form.controls.messageAr.value).toBe('نص جديد');
  });
});

describe('BUG-4245 – App updates tab: unsaved edits', () => {
  let component: AppUpdatesComponent;
  let service: jasmine.SpyObj<ControlCenterService>;
  let dialog: ReturnType<typeof dialogStub>;
  const answer = { value: false };

  beforeEach(() => {
    answer.value = false;
    dialog = dialogStub(answer);
    service = jasmine.createSpyObj<ControlCenterService>('ControlCenterService', ['getReleases', 'saveRelease', 'getVersionImpact']);
    service.getReleases.and.returnValue(of([row('Android', { latestVersion: '2.0.0' }), row('Ios')]));
    TestBed.configureTestingModule({
      imports: [AppUpdatesComponent, TranslateModule.forRoot()],
      providers: baseProviders(service, dialog),
    });
    TestBed.overrideComponent(AppUpdatesComponent, { set: { template: '', imports: [] } });
    component = TestBed.createComponent(AppUpdatesComponent).componentInstance;
    component.ngOnInit();
  });

  const edit = () => {
    component.form.patchValue({ latestVersion: '9.9.9', messageAr: 'حدّث التطبيق' });
    component.form.markAsDirty();
  };

  it('switches platform without asking when nothing was edited', () => {
    component.selectPlatform('android');
    expect(dialog.open).not.toHaveBeenCalled();
    expect(component.form.controls.latestVersion.value).toBe('2.0.0');
  });

  it('keeps 9.9.9 and the message when the admin refuses a platform switch', async () => {
    edit();
    await component.selectPlatform('android');
    expect(dialog.open).toHaveBeenCalledTimes(1);
    expect(component.selectedPlatform).toBe('ios');
    expect(component.form.controls.latestVersion.value).toBe('9.9.9');
    expect(component.form.controls.messageAr.value).toBe('حدّث التطبيق');
  });

  it('keeps the edits when the admin refuses an app switch', async () => {
    edit();
    await component.selectApp('host');
    expect(component.selectedApp).toBe('client');
    expect(component.form.controls.latestVersion.value).toBe('9.9.9');
  });

  it('switches the app once the admin agrees to discard', async () => {
    answer.value = true;
    edit();
    await component.selectApp('host');
    expect(component.selectedApp).toBe('host');
    expect(component.hasUnsavedChanges()).toBeFalse();
  });
});

describe('BUG-4245 – Alert thresholds: unsaved edits', () => {
  it('reports unsaved changes only after a value differs from the stored one', () => {
    const service = jasmine.createSpyObj<ControlCenterService>('ControlCenterService', ['getHealthSettings', 'saveHealthSettings']);
    service.getHealthSettings.and.returnValue(of({ windowMinutes: 5 }));
    TestBed.configureTestingModule({
      imports: [HealthSettingsComponent, TranslateModule.forRoot()],
      providers: baseProviders(service, dialogStub({ value: false })),
    });
    TestBed.overrideComponent(HealthSettingsComponent, { set: { template: '', imports: [] } });
    const component = TestBed.createComponent(HealthSettingsComponent).componentInstance;
    component.ngOnInit();

    expect(component.hasUnsavedChanges()).toBeFalse();
    component.setValue('windowMinutes', 10);
    expect(component.hasUnsavedChanges()).toBeTrue();
    component.reset();
    expect(component.hasUnsavedChanges()).toBeFalse();
  });
});

describe('BUG-4245 – Control Center page: tabs, side menu, leaving and reload', () => {
  let component: ControlCenterComponent;
  let query$: BehaviorSubject<ParamMap>;
  let router: { navigate: jasmine.Spy };
  let dirty: boolean;
  let confirm: jasmine.Spy;

  beforeEach(() => {
    dirty = false;
    query$ = new BehaviorSubject<ParamMap>(convertToParamMap({}));
    router = { navigate: jasmine.createSpy('navigate').and.resolveTo(true) };
    const service = jasmine.createSpyObj<ControlCenterService>('ControlCenterService', ['getSummary']);
    service.getSummary.and.returnValue(of({
      platformsCount: 0, underMaintenanceCount: 0, liveThemesCount: 0, scheduledThemesCount: 0,
      pendingReviewThemesCount: 0, lastUpdatedAtUtc: null, platforms: [],
    }));
    TestBed.configureTestingModule({
      imports: [ControlCenterComponent, TranslateModule.forRoot()],
      providers: [
        ...baseProviders(service, dialogStub({ value: false })),
        { provide: ActivatedRoute, useValue: { queryParamMap: query$ } },
        { provide: Router, useValue: router },
      ],
    });
    TestBed.overrideComponent(ControlCenterComponent, { set: { template: '', imports: [] } });
    component = TestBed.createComponent(ControlCenterComponent).componentInstance;
    // The open tab's form, as the @switch would render it.
    (component as unknown as { maintenanceTab: unknown }).maintenanceTab = { hasUnsavedChanges: () => dirty };
    confirm = spyOn(component, 'confirmDiscard');
    component.ngOnInit();
  });

  it('opens the tab named in the URL', () => {
    query$.next(convertToParamMap({ tab: 'updates' }));
    expect(component.activeTab).toBe('updates');
  });

  it('switches tab without asking when nothing is unsaved', () => {
    component.setActiveTab('updates');
    expect(confirm).not.toHaveBeenCalled();
    expect(component.activeTab).toBe('updates');
    expect(router.navigate).toHaveBeenCalled();
  });

  it('stays on the tab when the admin refuses to discard', async () => {
    dirty = true;
    confirm.and.resolveTo(false);
    await component.setActiveTab('themes');
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(component.activeTab).toBe('maintenance');
    expect(router.navigate).not.toHaveBeenCalled();
  });

  it('switches tab when the admin agrees to discard', async () => {
    dirty = true;
    confirm.and.resolveTo(true);
    await component.setActiveTab('updates');
    expect(component.activeTab).toBe('updates');
  });

  it('does not ask when the already open tab is clicked again', async () => {
    dirty = true;
    await component.setActiveTab('maintenance');
    expect(confirm).not.toHaveBeenCalled();
  });

  it('side menu / URL tab change: asks, and on refusal keeps the tab and restores the URL', async () => {
    dirty = true;
    confirm.and.resolveTo(false);
    query$.next(convertToParamMap({ tab: 'updates' }));
    await flush();
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(component.activeTab).toBe('maintenance');
    expect(router.navigate).toHaveBeenCalledWith([], jasmine.objectContaining({ queryParams: { tab: null }, replaceUrl: true }));
  });

  it('side menu / URL tab change: follows the URL when the admin agrees', async () => {
    dirty = true;
    confirm.and.resolveTo(true);
    query$.next(convertToParamMap({ tab: 'updates' }));
    await flush();
    expect(component.activeTab).toBe('updates');
  });

  it('exposes the open tab\'s state to the route guard', () => {
    expect(component.hasUnsavedChanges()).toBeFalse();
    dirty = true;
    expect(component.hasUnsavedChanges()).toBeTrue();
  });

  it('reload / closing the browser tab: prompts only when something is unsaved', () => {
    const clean = new Event('beforeunload') as BeforeUnloadEvent;
    spyOn(clean, 'preventDefault');
    component.onBeforeUnload(clean);
    expect(clean.preventDefault).not.toHaveBeenCalled();

    dirty = true;
    const unsaved = new Event('beforeunload') as BeforeUnloadEvent;
    spyOn(unsaved, 'preventDefault');
    component.onBeforeUnload(unsaved);
    expect(unsaved.preventDefault).toHaveBeenCalled();
  });
});

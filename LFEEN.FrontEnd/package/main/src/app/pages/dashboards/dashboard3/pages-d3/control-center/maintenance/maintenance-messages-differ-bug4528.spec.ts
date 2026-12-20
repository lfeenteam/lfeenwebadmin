import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subject, of } from 'rxjs';
import { LoginService } from '../../../services/login/login.service';
import { ReleaseConfig } from '../interfaces/control-center.model';
import { ControlCenterService } from '../services/control-center.service';
import { MaintenanceComponent } from './maintenance.component';

/**
 * BUG-4528: the "platforms differ" check compared only state and window, so two platforms with
 * maintenance off but different messages looked the same — "All" showed the iOS message alone
 * and saving copied it over Android's without the unify dialog.
 */
describe('MaintenanceComponent – platforms with different messages (BUG-4528)', () => {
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

  const androidA = (patch: Partial<ReleaseConfig> = {}) => row('Android', { maintenanceMessageAr: 'رسالة أندرويد A', ...patch });
  const iosB = (patch: Partial<ReleaseConfig> = {}) => row('Ios', { maintenanceMessageAr: 'رسالة آيفون B', ...patch });

  let component: MaintenanceComponent;
  let service: jasmine.SpyObj<ControlCenterService>;
  let dialogResult: Subject<boolean>;
  let dialogOpen: jasmine.Spy;
  let instant: jasmine.Spy;

  function setup(rows: ReleaseConfig[]): void {
    service.getReleases.and.returnValue(of(rows));
    component = TestBed.createComponent(MaintenanceComponent).componentInstance;
    instant = spyOn(TestBed.inject(TranslateService), 'instant').and.callFake(((key: string) => key) as never);
    component.ngOnInit();
  }

  /** Marks the form changed and saves, as clicking "Save" after an edit would. */
  function editAndSave(patch: Partial<ReturnType<MaintenanceComponent['form']['getRawValue']>>): void {
    component.form.patchValue(patch);
    component.form.markAsDirty();
    component.onSave();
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

  describe('both off, only the messages differ (the reported case)', () => {
    beforeEach(() => setup([androidA(), iosB()]));

    it('counts as a difference and shows the note, naming the platform whose message is shown', () => {
      expect(component.platformsDiffer).toBeTrue();
      expect(component.mixedNote).toBe('d3.controlCenter.maintenance.mixedNote');
      expect(instant).toHaveBeenCalledWith('d3.controlCenter.maintenance.messagesDiffer', { platform: 'd3.controlCenter.platforms.Ios' });
      // State lines are left out — "Android: off, iOS: off" says nothing useful here.
      expect(instant).not.toHaveBeenCalledWith('d3.controlCenter.maintenance.states.off');
    });

    it('still fills the form from iOS (unchanged pick)', () => {
      expect(component.form.getRawValue().messageAr).toBe('رسالة آيفون B');
      expect(component.form.getRawValue().enabled).toBeFalse();
    });

    it('turning maintenance on asks to unify first, and sends nothing if cancelled', () => {
      editAndSave({ enabled: true });

      expect(dialogOpen).toHaveBeenCalledTimes(1);
      expect(dialogOpen.calls.mostRecent().args[1].data.title).toBe('d3.controlCenter.maintenance.confirmUnify.title');
      dialogResult.next(false);
      expect(service.saveMaintenance).not.toHaveBeenCalled();
    });

    it('saves the shown message for both once the admin agrees', () => {
      editAndSave({ enabled: true });
      dialogResult.next(true);

      expect(service.saveMaintenance).toHaveBeenCalledOnceWith('client', jasmine.objectContaining({
        target: 'All', isEnabled: true, messageAr: 'رسالة آيفون B',
      }));
    });

    it('a message-only edit on "All" also asks first', () => {
      editAndSave({ messageAr: 'نص جديد' });
      expect(dialogOpen.calls.mostRecent().args[1].data.title).toBe('d3.controlCenter.maintenance.confirmUnify.title');
    });

    it('no note and no unify dialog when one platform is picked', () => {
      component.setTarget('Android');
      expect(component.mixedNote).toBeNull();
      expect(component.form.getRawValue().messageAr).toBe('رسالة أندرويد A');

      editAndSave({ messageAr: 'نص أندرويد' });
      expect(dialogOpen).not.toHaveBeenCalled();
      expect(service.saveMaintenance).toHaveBeenCalledOnceWith('client', jasmine.objectContaining({ target: 'Android' }));
    });
  });

  it('only the English message differs → still a difference', () => {
    setup([row('Android', { maintenanceMessageAr: 'نص', maintenanceMessageEn: 'Text A' }),
      row('Ios', { maintenanceMessageAr: 'نص', maintenanceMessageEn: 'Text B' })]);
    expect(component.platformsDiffer).toBeTrue();
  });

  it('same live window, different messages → difference, with no state lines in the note', () => {
    const live = { isMaintenanceEnabled: true, isMaintenanceActiveNow: true, maintenanceEndsAtUtc: '2026-12-16T08:00:00Z' };
    setup([androidA(live), iosB(live)]);
    expect(component.platformsDiffer).toBeTrue();
    void component.mixedNote;
    expect(instant).not.toHaveBeenCalledWith('d3.controlCenter.maintenance.states.activeUntil', jasmine.anything());
  });

  it('state and message both differ → state lines plus the message line', () => {
    setup([androidA({ isMaintenanceEnabled: true, isMaintenanceActiveNow: true }), iosB()]);
    void component.mixedNote;
    expect(instant).toHaveBeenCalledWith('d3.controlCenter.maintenance.states.activeOpen');
    // The form shows the platform under maintenance now, so its message is the one named.
    expect(instant).toHaveBeenCalledWith('d3.controlCenter.maintenance.messagesDiffer', { platform: 'd3.controlCenter.platforms.Android' });
  });

  describe('not a difference (no false alarms)', () => {
    it('null, empty and whitespace-only messages', () => {
      setup([row('Android', { maintenanceMessageAr: null, maintenanceMessageEn: '  ' }),
        row('Ios', { maintenanceMessageAr: '', maintenanceMessageEn: null })]);
      expect(component.platformsDiffer).toBeFalse();
      expect(component.mixedNote).toBeNull();
    });

    it('the same text with surrounding spaces', () => {
      setup([row('Android', { maintenanceMessageAr: ' رسالة واحدة ' }), row('Ios', { maintenanceMessageAr: 'رسالة واحدة' })]);
      expect(component.platformsDiffer).toBeFalse();
    });

    it('same messages, both off → saving on "All" goes straight through (turning on asks the usual confirm)', () => {
      setup([row('Android', { maintenanceMessageAr: 'نص' }), row('Ios', { maintenanceMessageAr: 'نص' })]);
      editAndSave({ enabled: true });
      expect(dialogOpen.calls.mostRecent().args[1].data.title).toBe('d3.controlCenter.maintenance.confirm.title');
    });
  });
});

import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';
import { fieldLabel, settingBounds } from '../../interfaces/health-view.util';
import { ControlCenterService } from '../../services/control-center.service';
import { HealthSettingsComponent } from './health-settings.component';

/** BUG-3805: alert thresholds get Arabic labels for every field and are range-checked before the PUT. */
describe('HealthSettingsComponent – alert threshold labels and ranges', () => {
  // What the real server returns today.
  const STORED = { windowMinutes: 5, minRequests: 100, errorRatePercent: 5, updateRequiredPercent: 20, latencyP95WarningMs: 3000 };

  let component: HealthSettingsComponent;
  let service: jasmine.SpyObj<ControlCenterService>;
  let translate: TranslateService;

  beforeEach(() => {
    service = jasmine.createSpyObj<ControlCenterService>('ControlCenterService', ['getHealthSettings', 'saveHealthSettings']);
    service.getHealthSettings.and.returnValue(of({ ...STORED }));
    service.saveHealthSettings.and.callFake(body => of(body));

    TestBed.configureTestingModule({
      imports: [HealthSettingsComponent, TranslateModule.forRoot()],
      providers: [
        { provide: ControlCenterService, useValue: service },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error']) },
      ],
    });
    // Logic only: the real template pulls in the whole Material/Tabler UI.
    TestBed.overrideComponent(HealthSettingsComponent, { set: { template: '', imports: [] } });

    translate = TestBed.inject(TranslateService);
    translate.setTranslation('ar', {
      d3: { controlCenter: { alerts: {
        fields: { updateRequiredPercent: 'حد التحديث الإجباري (%)', latencyP95WarningMs: 'حد زمن الاستجابة p95 (ملّي ثانية)' },
        settings: { numberRequired: 'أدخل رقمًا صحيحًا', outOfRange: 'أدخل قيمة بين {{min}} و{{max}}' },
      } } },
    });
    translate.use('ar');

    component = TestBed.createComponent(HealthSettingsComponent).componentInstance;
    component.ngOnInit();
  });

  const field = (path: string) => component.fields.find(f => f.path === path)!;

  it('labels updateRequiredPercent and latencyP95WarningMs in Arabic', () => {
    expect(fieldLabel('updateRequiredPercent', translate)).toBe('حد التحديث الإجباري (%)');
    expect(fieldLabel('latencyP95WarningMs', translate)).toBe('حد زمن الاستجابة p95 (ملّي ثانية)');
  });

  it('accepts the stored values and the edges of every range', () => {
    expect(component.fields.some(f => component.invalid(f))).toBeFalse();
    const edges: Record<string, number[]> = {
      windowMinutes: [1, 60], minRequests: [1, 1_000_000], errorRatePercent: [0.1, 100],
      updateRequiredPercent: [0.1, 100], latencyP95WarningMs: [50, 60_000],
    };
    for (const [path, values] of Object.entries(edges)) {
      for (const v of values) {
        component.setValue(path, v);
        expect(component.invalid(field(path))).withContext(`${path}=${v}`).toBeFalse();
      }
    }
  });

  it('blocks windowMinutes 0 with an Arabic message under the field and sends nothing', () => {
    component.setValue('windowMinutes', 0);

    expect(component.invalid(field('windowMinutes'))).toBeTrue();
    expect(component.localError(field('windowMinutes'))).toBe('أدخل قيمة بين 1 و60');
    expect(component.canSave).toBeFalse();

    component.save();
    expect(service.saveHealthSettings).not.toHaveBeenCalled();
  });

  it('blocks errorRatePercent 500 and every other value just past its range', () => {
    const outside: Record<string, number> = {
      windowMinutes: 61, minRequests: 0, errorRatePercent: 500,
      updateRequiredPercent: 0.05, latencyP95WarningMs: 49,
    };
    for (const [path, v] of Object.entries(outside)) {
      component.reset();
      component.setValue(path, v);
      expect(component.canSave).withContext(`${path}=${v}`).toBeFalse();
    }
    component.setValue('minRequests', 2_000_000);
    expect(component.localError(field('minRequests'))).toBe('أدخل قيمة بين 1 و1,000,000');
  });

  it('still shows the required message for an empty field', () => {
    component.setValue('latencyP95WarningMs', null);
    expect(component.localError(field('latencyP95WarningMs'))).toBe('أدخل رقمًا صحيحًا');
    expect(component.canSave).toBeFalse();
  });

  it('saves the whole object once the value is back in range', () => {
    component.setValue('windowMinutes', 0);
    component.setValue('windowMinutes', 10);

    expect(component.canSave).toBeTrue();
    component.save();
    expect(service.saveHealthSettings).toHaveBeenCalledOnceWith({ ...STORED, windowMinutes: 10 });
  });

  it('leaves fields with no known range unchecked (only empty is refused)', () => {
    expect(settingBounds('cooldownMinutes')).toBeNull();
    expect(settingBounds('client.windowMinutes')).toEqual({ min: 1, max: 60 });
  });
});

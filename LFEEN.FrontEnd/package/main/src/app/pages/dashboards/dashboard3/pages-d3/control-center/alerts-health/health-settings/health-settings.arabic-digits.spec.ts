import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconAdjustmentsHorizontal, IconAlertCircle, IconRefresh } from 'angular-tabler-icons/icons';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';
import { ControlCenterService } from '../../services/control-center.service';
import { HealthSettingsComponent } from './health-settings.component';

/**
 * BUG-4146: the alert threshold fields were the last <input type="number"> in the admin
 * screens (missed by BUG-3887). An Arabic keyboard's «١٥» was dropped, the field went empty,
 * «أدخل رقمًا صحيحًا» showed and Save stayed disabled. They now use appNumericInput="decimal".
 */
describe('HealthSettingsComponent – alert thresholds accept Arabic-Indic digits (BUG-4146)', () => {
  const STORED = {
    client: { windowMinutes: 5, minRequests: 100, errorRatePercent: 5, latencyP95WarningMs: 1500, enabled: true },
    host: { windowMinutes: 10, updateRequiredPercent: 20, note: 'x' },
  };

  let fixture: ComponentFixture<HealthSettingsComponent>;
  let service: jasmine.SpyObj<ControlCenterService>;

  beforeEach(async () => {
    service = jasmine.createSpyObj<ControlCenterService>('ControlCenterService', ['getHealthSettings', 'saveHealthSettings']);
    service.getHealthSettings.and.returnValue(of(structuredClone(STORED)));
    service.saveHealthSettings.and.callFake(body => of(body));

    TestBed.configureTestingModule({
      imports: [
        HealthSettingsComponent,
        TranslateModule.forRoot(),
        TablerIconsModule.pick({ IconAdjustmentsHorizontal, IconAlertCircle, IconRefresh }),
      ],
      providers: [
        provideNoopAnimations(),
        { provide: ControlCenterService, useValue: service },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error']) },
      ],
    });

    fixture = TestBed.createComponent(HealthSettingsComponent);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
  });

  afterEach(() => fixture.destroy());

  // `[name]` feeds NgModel's input, not the DOM attribute, so inputs are matched to fields by
  // render order (every non-boolean field renders one input.cc-input, in `fields` order).
  const input = (path: string): HTMLInputElement => {
    const paths = fixture.componentInstance.fields.filter(f => f.kind !== 'boolean').map(f => f.path);
    const inputs = fixture.nativeElement.querySelectorAll('input.cc-input') as NodeListOf<HTMLInputElement>;
    expect(inputs.length).withContext('rendered inputs').toBe(paths.length);
    return inputs[paths.indexOf(path)];
  };
  const saveButton = () =>
    fixture.nativeElement.querySelector('button[type="submit"]') as HTMLButtonElement;
  const errorUnder = (path: string) =>
    input(path).closest('label')!.querySelector('.cc-error') as HTMLElement | null;

  function type(path: string, value: string): HTMLInputElement {
    const el = input(path);
    el.value = value;
    el.dispatchEvent(new Event('input'));
    fixture.detectChanges();
    return el;
  }

  it('renders every number field as a text field (type=number drops «١٥»)', () => {
    const numberPaths = ['client.windowMinutes', 'client.minRequests', 'client.errorRatePercent',
      'client.latencyP95WarningMs', 'host.windowMinutes', 'host.updateRequiredPercent'];
    for (const path of numberPaths) {
      expect(input(path).type).withContext(path).toBe('text');
      expect(input(path).inputMode).withContext(path).toBe('decimal');
    }
    expect(fixture.nativeElement.querySelector('input[type="number"]')).toBeNull();
  });

  it('shows the stored values unchanged and keeps Save disabled until something changes', () => {
    expect(input('client.windowMinutes').value).toBe('5');
    expect(input('client.latencyP95WarningMs').value).toBe('1500');
    expect(input('host.updateRequiredPercent').value).toBe('20');
    expect(saveButton().disabled).toBeTrue();
  });

  it('turns «١٥» into 15, shows no error and enables Save (the bug scenario)', () => {
    type('client.windowMinutes', '');
    expect(errorUnder('client.windowMinutes')).not.toBeNull();
    expect(saveButton().disabled).toBeTrue();

    const el = type('client.windowMinutes', '١٥');
    expect(el.value).toBe('15');
    expect(fixture.componentInstance.values['client.windowMinutes']).toBe(15);
    expect(errorUnder('client.windowMinutes')).toBeNull();
    expect(saveButton().disabled).toBeFalse();
  });

  it('keeps the Arabic decimal mark: «١٢٫٥» becomes 12.5', () => {
    const el = type('client.errorRatePercent', '١٢٫٥');
    expect(el.value).toBe('12.5');
    expect(fixture.componentInstance.values['client.errorRatePercent']).toBe(12.5);
    expect(errorUnder('client.errorRatePercent')).toBeNull();
  });

  it('still range-checks the converted value: «٠» in the window is out of range', () => {
    type('client.windowMinutes', '٠');
    expect(fixture.componentInstance.values['client.windowMinutes']).toBe(0);
    expect(errorUnder('client.windowMinutes')).not.toBeNull();
    expect(saveButton().disabled).toBeTrue();
  });

  it('still accepts Latin digits exactly as before', () => {
    type('host.windowMinutes', '30');
    expect(fixture.componentInstance.values['host.windowMinutes']).toBe(30);
    expect(saveButton().disabled).toBeFalse();
  });

  it('sends a number (not text) for the converted field and keeps the rest of the object', () => {
    type('client.windowMinutes', '١٥');
    saveButton().click();
    fixture.detectChanges();

    expect(service.saveHealthSettings).toHaveBeenCalledTimes(1);
    const body = service.saveHealthSettings.calls.mostRecent().args[0] as typeof STORED;
    expect(body.client.windowMinutes).toBe(15);
    expect(body.client.enabled).toBeTrue();
    expect(body.host).toEqual(STORED.host);
  });

  it('leaves the free-text field alone (Arabic digits stay as typed there)', () => {
    const el = type('host.note', 'ملاحظة ١٥');
    expect(el.value).toBe('ملاحظة ١٥');
    expect(fixture.componentInstance.values['host.note']).toBe('ملاحظة ١٥');
  });
});

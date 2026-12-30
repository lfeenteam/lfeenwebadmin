import { TestBed } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';

import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { SeasonalTheme } from '../../interfaces/control-center.model';
import { ControlCenterService } from '../../services/control-center.service';
import { ThemeFormDrawerComponent } from './theme-form-drawer.component';

/**
 * BUG-5281: «ثيم جديد» accepted a name of spaces only — no «هذا الحقل مطلوب», and
 * POST app-runtime/themes was sent with nameAr "". The name is now checked without the spaces
 * around it, focus goes to the wrong field, and nothing is sent. «تعديل الثيم» shares the form.
 */
const stored: SeasonalTheme = {
  id: 't1', nameAr: 'عيد الفطر', key: 'eid-al-fitr-2027', app: 'Client',
  startDate: '2027-03-20', endDate: '2027-03-25',
  colors: { primary: '#153E36', secondary: '#DDBE74' },
  bannerUrl: 'https://x.com/a.png', isActive: true,
} as SeasonalTheme;

function setup(options: { template?: boolean } = {}) {
  const service = jasmine.createSpyObj<ControlCenterService>('ControlCenterService', ['getTheme', 'createTheme', 'updateTheme']);
  service.getTheme.and.returnValue(of(stored));
  service.createTheme.and.returnValue(of(stored));
  service.updateTheme.and.returnValue(of(stored));
  TestBed.configureTestingModule({
    imports: [ThemeFormDrawerComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
    providers: [
      provideNoopAnimations(),
      { provide: ControlCenterService, useValue: service },
      { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error']) },
      { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
    ],
  });
  if (!options.template) {
    TestBed.overrideComponent(ThemeFormDrawerComponent, { set: { template: '', imports: [] } });
  }
  const fixture = TestBed.createComponent(ThemeFormDrawerComponent);
  return { fixture, component: fixture.componentInstance, service };
}

/** Opens the popup as the page does: `open` flips to true, null = create, an id = edit. */
function open(component: ThemeFormDrawerComponent, themeId: string | null = null) {
  component.themeId = themeId;
  component.open = true;
  component.ngOnChanges({ open: { currentValue: true, previousValue: false, firstChange: false, isFirstChange: () => false } });
}

/** The rest of a valid new theme, as in the report. */
function fillValidExceptName(component: ThemeFormDrawerComponent) {
  component.form.patchValue({ key: 'qa-test-1230', bannerUrl: 'https://x.com/a.png' });
  component.setDate('startDate', '2099-12-31');
  component.setDate('endDate', '2099-12-31');
}

describe('BUG-5281 seasonal theme name made of spaces', () => {
  afterEach(() => { document.body.style.overflow = ''; });

  describe('create («ثيم جديد»)', () => {
    it('spaces only: «required» under the name and no POST', () => {
      const { component, service } = setup();
      open(component);
      fillValidExceptName(component);
      component.form.controls.nameAr.setValue('   ');

      component.onSubmit();

      expect(component.form.controls.nameAr.errors).toEqual({ required: true });
      expect(component.error('nameAr')).toBe('d3.controlCenter.themes.errors.required');
      expect(service.createTheme).not.toHaveBeenCalled();
    });

    it('an empty name is still «required» (unchanged)', () => {
      const { component, service } = setup();
      open(component);
      fillValidExceptName(component);

      component.onSubmit();

      expect(component.form.controls.nameAr.hasError('required')).toBeTrue();
      expect(service.createTheme).not.toHaveBeenCalled();
    });

    it('a real name with spaces around it is valid and sent without them (unchanged)', () => {
      const { component, service } = setup();
      open(component);
      fillValidExceptName(component);
      component.form.controls.nameAr.setValue('  عيد الفطر  ');

      component.onSubmit();

      expect(service.createTheme).toHaveBeenCalledTimes(1);
      expect(service.createTheme.calls.mostRecent().args[0]).toEqual(jasmine.objectContaining({
        nameAr: 'عيد الفطر', key: 'qa-test-1230', startDate: '2099-12-31', endDate: '2099-12-31',
      }));
    });

    it('over 200 characters is still «too long» (unchanged)', () => {
      const { component } = setup();
      open(component);
      component.form.controls.nameAr.setValue('أ'.repeat(201));
      component.form.controls.nameAr.markAsTouched();
      expect(component.error('nameAr')).toBe('d3.controlCenter.themes.errors.tooLong');
    });
  });

  describe('edit («تعديل الثيم»)', () => {
    it('replacing the name with spaces: «required» and no PATCH with nameAr ""', () => {
      const { component, service } = setup();
      open(component, 't1');
      component.form.controls.nameAr.setValue('   ');

      component.onSubmit();

      expect(component.error('nameAr')).toBe('d3.controlCenter.themes.errors.required');
      expect(service.updateTheme).not.toHaveBeenCalled();
    });

    it('a real new name is still saved (unchanged)', () => {
      const { component, service } = setup();
      open(component, 't1');
      component.form.controls.nameAr.setValue(' رمضان ');

      component.onSubmit();

      expect(service.updateTheme).toHaveBeenCalledOnceWith('t1', { nameAr: 'رمضان' });
    });
  });

  describe('focus (rendered popup)', () => {
    it('a rejected save moves focus to the name, which is marked invalid', () => {
      const { fixture, component, service } = setup({ template: true });
      open(component);
      fixture.detectChanges();
      fillValidExceptName(component);
      component.form.controls.nameAr.setValue('   ');
      (document.activeElement as HTMLElement | null)?.blur();

      component.onSubmit();

      const input = (fixture.nativeElement as HTMLElement).querySelector<HTMLInputElement>('input[formcontrolname="nameAr"]')!;
      expect(input.classList).toContain('is-invalid');
      expect(input.getAttribute('aria-invalid')).toBe('true');
      expect(document.activeElement).toBe(input);
      expect(service.createTheme).not.toHaveBeenCalled();
    });
  });
});

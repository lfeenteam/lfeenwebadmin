import { ComponentFixture, TestBed } from '@angular/core/testing';
import { FormControl } from '@angular/forms';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { NEVER, of } from 'rxjs';
import { DepartmentService } from '../../../../services/department.service';
import {
  AddEmployeeDialogComponent,
  normalizeEmployeePhone,
  internationalPhoneValidator
} from './add-employee-dialog.component';

/**
 * BUG-4406: a number pasted from WhatsApp (wrapped in direction marks) or a "tel:" link was shown
 * cleaned ("501234567") but the form kept the raw paste and flagged it invalid.
 */
describe('AddEmployeeDialog phone paste (BUG-4406)', () => {
  const FSI = '⁨', PDI = '⁩', LRE = '‪', PDF = '‬', RLM = '‏';

  describe('normalizeEmployeePhone / internationalPhoneValidator', () => {
    const valid = (v: string) => internationalPhoneValidator(new FormControl(v)) === null;

    it('drops WhatsApp / bidi direction marks', () => {
      expect(normalizeEmployeePhone(`${FSI}+966 50 123 4567${PDI}`)).toBe('+966501234567');
      expect(normalizeEmployeePhone(`${LRE}+966 50 123 4567${PDF}`)).toBe('+966501234567');
      expect(normalizeEmployeePhone(`${RLM}0501234567${RLM}`)).toBe('0501234567');
    });

    it('drops a leading "tel:"', () => {
      expect(normalizeEmployeePhone('tel:+966501234567')).toBe('+966501234567');
      expect(normalizeEmployeePhone(' TEL:0501234567')).toBe('0501234567');
    });

    it('accepts the pasted forms that were rejected', () => {
      expect(valid(`${FSI}+966 50 123 4567${PDI}`)).toBeTrue();
      expect(valid(`${LRE}+966 50 123 4567${PDF}`)).toBeTrue();
      expect(valid(`${RLM}0501234567${RLM}`)).toBeTrue();
      expect(valid('tel:+966501234567')).toBeTrue();
    });

    it('keeps the existing behaviour', () => {
      expect(valid('')).toBeTrue();
      expect(valid('0501234567')).toBeTrue();
      expect(valid('501234567')).toBeTrue();
      expect(valid('+966 50 123 4567')).toBeTrue();
      expect(valid('050-123-4567')).toBeTrue();
      expect(valid('(050) 123 4567')).toBeTrue();
      expect(valid('٠٥٠١٢٣٤٥٦٧')).toBeTrue();
      // BUG-4409: any country, 7-15 digits (same rule as the API).
      expect(valid('+201013561938')).toBeTrue();
      expect(valid('0877667')).toBeTrue();
      expect(valid('123456')).toBeFalse();
      expect(valid('+1234567890123456')).toBeFalse();
      expect(valid('abc')).toBeFalse();
      expect(valid('tel:abc')).toBeFalse();
    });
  });

  describe('dialog', () => {
    let fixture: ComponentFixture<AddEmployeeDialogComponent>;
    let input: HTMLInputElement;

    function create(data: Record<string, unknown> = { departmentId: 'd1' }): void {
      TestBed.configureTestingModule({
        imports: [AddEmployeeDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
        providers: [
          provideNoopAnimations(),
          { provide: MAT_DIALOG_DATA, useValue: data },
          {
            provide: MatDialogRef,
            useValue: { disableClose: false, close: jasmine.createSpy('close'), backdropClick: () => NEVER, keydownEvents: () => NEVER }
          },
          { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
          { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning']) },
          {
            provide: DepartmentService,
            useValue: {
              getDepartmentRoles: () => of([]),
              getAllDepartmentsForDropdown: () => of([]),
              getEmployeeById: () => NEVER,
            }
          },
        ],
      });
      fixture = TestBed.createComponent(AddEmployeeDialogComponent);
      fixture.detectChanges();
      input = fixture.nativeElement.querySelector('input[type="tel"]');
    }

    /** What the browser does on Ctrl+V: paste event, insert the text, then an insertFromPaste input event. */
    function paste(text: string): void {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text', text);
      input.focus();
      input.dispatchEvent(new ClipboardEvent('paste', { clipboardData, bubbles: true, cancelable: true }));
      input.value = text;
      input.dispatchEvent(new InputEvent('input', { inputType: 'insertFromPaste', data: text, bubbles: true }));
      input.dispatchEvent(new Event('blur'));
      fixture.detectChanges();
    }

    function type(text: string): void {
      input.focus();
      input.value = text;
      input.dispatchEvent(new InputEvent('input', { inputType: 'insertText', data: text.slice(-1), bubbles: true }));
      input.dispatchEvent(new Event('blur'));
      fixture.detectChanges();
    }

    const phone = () => fixture.componentInstance.employeeForm.get('phoneNumber')!;
    const errorShown = () => !!fixture.nativeElement.querySelector('.field-error-msg');

    afterEach(() => fixture?.destroy());

    for (const [name, text] of [
      ['WhatsApp (FSI…PDI)', `${FSI}+966 50 123 4567${PDI}`],
      ['LRE…PDF', `${LRE}+966 50 123 4567${PDF}`],
      ['RLM 05…', `${RLM}0501234567${RLM}`],
      ['tel: link', 'tel:+966501234567'],
    ]) {
      it(`paste ${name}: control follows the shown number and is valid`, () => {
        create();
        paste(text);
        expect(phone().value).toBe(input.value);
        expect(normalizeEmployeePhone(phone().value)).toMatch(/^0?501234567$/);
        expect(phone().valid).toBeTrue();
        expect(phone().dirty).toBeTrue();
        expect(errorShown()).toBeFalse();
      });
    }

    it('plain paste and typing still work', () => {
      create();
      paste('+966 50 123 4567');
      expect(phone().valid).toBeTrue();
      type('0501234567');
      expect(phone().valid).toBeTrue();
      expect(errorShown()).toBeFalse();
    });

    it('an invalid number is still rejected', () => {
      create();
      type('12345');
      expect(phone().invalid).toBeTrue();
      expect(errorShown()).toBeTrue();
    });

    it('edit mode: the stored number fills the field and the control as before', () => {
      create({ departmentId: 'd1', employee: { userId: 'u1', fullName: 'Ali', email: 'a@b.co', phoneNumber: '+966501234567', roles: [] } });
      expect(phone().value).toBe(input.value);
      expect(normalizeEmployeePhone(phone().value)).toMatch(/^0?501234567$/);
      expect(phone().valid).toBeTrue();
    });
  });
});

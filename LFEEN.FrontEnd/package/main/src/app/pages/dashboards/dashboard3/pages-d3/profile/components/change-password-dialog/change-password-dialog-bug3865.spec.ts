import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { MatDialogRef } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import * as TablerIcons from 'angular-tabler-icons/icons';
import { ToastrService } from 'ngx-toastr';
import { throwError } from 'rxjs';
import { ChangePasswordDialogComponent } from './change-password-dialog.component';
import { LoginService } from '../../../../services/login/login.service';
import { extractApiFieldErrors, normalizeApiField } from '../../../../utils/api-error.util';

// BUG-3865: the API names the change-password fields "Request.CurrentPassword" /
// "Request.NewPassword"; their errors must show under their own input, not as a toast.
describe('normalizeApiField (BUG-3865)', () => {
  it('drops the "Request." prefix, in any case', () => {
    expect(normalizeApiField('Request.CurrentPassword')).toBe('currentpassword');
    expect(normalizeApiField('request.NewPassword')).toBe('newpassword');
  });

  it('keeps the existing shapes unchanged', () => {
    expect(normalizeApiField('$.displayOrder')).toBe('displayorder');
    expect(normalizeApiField('DisplayOrder')).toBe('displayorder');
    expect(normalizeApiField('$.request.code')).toBe('code');
  });

  it('keeps a bare "request" (whole body failed to bind), still dropped by extractApiFieldErrors', () => {
    expect(normalizeApiField('request')).toBe('request');
    expect(normalizeApiField('Requester')).toBe('requester');
    const err = new HttpErrorResponse({ status: 400, error: { errors: { request: ['x'], '$.order': ['y'] } } });
    expect(extractApiFieldErrors(err)).toEqual([{ field: 'order', message: null }]);
  });
});

describe('ChangePasswordDialogComponent server field errors (BUG-3865)', () => {
  let fixture: ComponentFixture<ChangePasswordDialogComponent>;
  let component: ChangePasswordDialogComponent;
  let login: jasmine.SpyObj<LoginService>;
  let toastr: jasmine.SpyObj<ToastrService>;

  const reject = (body: unknown) =>
    login.changePassword.and.returnValue(throwError(() => new HttpErrorResponse({ status: 400, error: body })));

  const fill = () => {
    component.form.setValue({ currentPassword: 'Wrong@12345', newPassword: 'NewPass@123', confirmPassword: 'NewPass@123' });
    component.save();
    fixture.detectChanges();
  };

  const errorTexts = () =>
    Array.from(fixture.nativeElement.querySelectorAll('.cp-error') as NodeListOf<HTMLElement>).map((e) => e.textContent?.trim());

  beforeEach(() => {
    login = jasmine.createSpyObj<LoginService>('LoginService', ['changePassword']);
    toastr = jasmine.createSpyObj('ToastrService', ['error', 'success']);

    TestBed.configureTestingModule({
      imports: [ChangePasswordDialogComponent, NoopAnimationsModule, TranslateModule.forRoot(), TablerIconsModule.pick(TablerIcons)],
      providers: [
        { provide: LoginService, useValue: login },
        { provide: ToastrService, useValue: toastr },
        { provide: MatDialogRef, useValue: jasmine.createSpyObj('MatDialogRef', ['close']) },
      ],
    });
    fixture = TestBed.createComponent(ChangePasswordDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  it('wrong current password shows under the current-password input, with no toast', () => {
    reject({ success: false, errors: [{ field: 'Request.CurrentPassword', message: 'كلمة المرور الحالية غير صحيحة.' }] });
    fill();

    expect(component.serverErrors('currentPassword')).toEqual(['كلمة المرور الحالية غير صحيحة.']);
    expect(component.form.get('currentPassword')!.touched).toBeTrue();
    expect(errorTexts()).toContain('كلمة المرور الحالية غير صحيحة.');
    expect(toastr.error).not.toHaveBeenCalled();
  });

  it('a new-password rule from the server shows under the new-password input', () => {
    reject({ success: false, errors: [{ field: 'Request.NewPassword', message: 'كلمة المرور ضعيفة.' }] });
    fill();

    expect(component.serverErrors('newPassword')).toEqual(['كلمة المرور ضعيفة.']);
    expect(component.serverErrors('currentPassword')).toEqual([]);
    expect(toastr.error).not.toHaveBeenCalled();
  });

  it('editing the field clears its server error', () => {
    reject({ success: false, errors: [{ field: 'Request.CurrentPassword', message: 'غير صحيحة.' }] });
    fill();
    component.form.get('currentPassword')!.setValue('Other@12345');

    expect(component.serverErrors('currentPassword')).toEqual([]);
  });

  it('an error with no matching field still falls back to a toast', () => {
    reject({ success: false, message: 'تعذّر الحفظ.', errors: [{ field: 'Request.Something', message: 'تعذّر الحفظ.' }] });
    fill();

    expect(toastr.error).toHaveBeenCalledWith('تعذّر الحفظ.');
  });
});

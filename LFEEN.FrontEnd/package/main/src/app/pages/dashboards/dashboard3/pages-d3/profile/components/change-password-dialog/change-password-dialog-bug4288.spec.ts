import { ApplicationRef } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse } from '@angular/common/http';
import { MatDialogRef } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import * as TablerIcons from 'angular-tabler-icons/icons';
import { ToastrService } from 'ngx-toastr';
import { NEVER, Subject, of, throwError } from 'rxjs';
import { ChangePasswordDialogComponent } from './change-password-dialog.component';
import { LoginService } from '../../../../services/login/login.service';

// BUG-4288: after a server error the keyboard focus fell to <body>: the save button became
// disabled while it had focus, and nothing moved focus to the field showing the error.
describe('ChangePasswordDialogComponent keyboard focus after save (BUG-4288)', () => {
  let fixture: ComponentFixture<ChangePasswordDialogComponent>;
  let component: ChangePasswordDialogComponent;
  let login: jasmine.SpyObj<LoginService>;
  let toastr: jasmine.SpyObj<ToastrService>;
  let dialogRef: jasmine.SpyObj<MatDialogRef<ChangePasswordDialogComponent>>;
  let scrollSpy: jasmine.Spy;

  const el = <T extends HTMLElement = HTMLElement>(selector: string): T =>
    fixture.nativeElement.querySelector(selector);
  const saveBtn = () => el<HTMLButtonElement>('.cp-save-btn');

  const reject = (errors: { field: string; message: string }[]) =>
    login.changePassword.and.returnValue(
      throwError(() => new HttpErrorResponse({ status: 400, error: { success: false, errors } }))
    );

  const fillValid = () => {
    component.form.setValue({ currentPassword: 'Wrong@12345', newPassword: 'NewPass@123', confirmPassword: 'NewPass@123' });
    fixture.detectChanges();
  };

  /** Presses the save button from the keyboard (a submit button → the form's ngSubmit). */
  const pressSave = () => {
    saveBtn().focus();
    saveBtn().click();
    fixture.detectChanges();
    // afterNextRender hooks run on the application's render pass.
    TestBed.inject(ApplicationRef).tick();
  };

  beforeEach(() => {
    login = jasmine.createSpyObj<LoginService>('LoginService', ['changePassword']);
    toastr = jasmine.createSpyObj('ToastrService', ['error', 'success']);
    dialogRef = jasmine.createSpyObj('MatDialogRef', ['close']);
    scrollSpy = spyOn(HTMLElement.prototype, 'scrollIntoView');

    TestBed.configureTestingModule({
      imports: [ChangePasswordDialogComponent, NoopAnimationsModule, TranslateModule.forRoot(), TablerIconsModule.pick(TablerIcons)],
      providers: [
        { provide: LoginService, useValue: login },
        { provide: ToastrService, useValue: toastr },
        { provide: MatDialogRef, useValue: dialogRef },
      ],
    });
    fixture = TestBed.createComponent(ChangePasswordDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  });

  afterEach(() => fixture.destroy());

  it('wrong current password: focus goes to the current-password field, which reads its message', () => {
    reject([{ field: 'Request.CurrentPassword', message: 'كلمة المرور الحالية غير صحيحة.' }]);
    fillValid();

    pressSave();

    const input = el<HTMLInputElement>('#cp-current');
    expect(document.activeElement).toBe(input);
    expect(input.getAttribute('aria-invalid')).toBe('true');
    expect(input.getAttribute('aria-describedby')).toContain('cp-current-err');
    expect(el('#cp-current-err').textContent).toContain('كلمة المرور الحالية غير صحيحة.');
    expect(scrollSpy.calls.mostRecent().object as HTMLElement).toBe(el('#cp-current-err'));
    expect(toastr.error).not.toHaveBeenCalled();
  });

  it('an error on the new password only: focus goes to the new-password field', () => {
    reject([{ field: 'Request.NewPassword', message: 'كلمة المرور ضعيفة.' }]);
    fillValid();

    pressSave();

    expect(document.activeElement).toBe(el('#cp-new'));
  });

  it('errors on several fields: focus goes to the first one on screen', () => {
    reject([
      { field: 'Request.NewPassword', message: 'كلمة المرور ضعيفة.' },
      { field: 'Request.CurrentPassword', message: 'كلمة المرور الحالية غير صحيحة.' },
    ]);
    fillValid();

    pressSave();

    expect(document.activeElement).toBe(el('#cp-current'));
  });

  it('while saving, the button keeps focus (aria-disabled, not disabled) and a second press sends nothing', () => {
    login.changePassword.and.returnValue(NEVER);
    fillValid();

    pressSave();

    expect(component.saving).toBeTrue();
    expect(saveBtn().disabled).toBeFalse();
    expect(saveBtn().getAttribute('aria-disabled')).toBe('true');
    expect(document.activeElement).toBe(saveBtn());

    saveBtn().click();
    expect(login.changePassword).toHaveBeenCalledTimes(1);
  });

  it('an error with no matching field: toast, and focus stays on the save button (not <body>)', () => {
    const response = new Subject<never>();
    login.changePassword.and.returnValue(response);
    fillValid();
    pressSave();

    response.error(new HttpErrorResponse({ status: 500, error: { message: 'تعذّر الحفظ.' } }));
    fixture.detectChanges();
    TestBed.inject(ApplicationRef).tick();

    expect(toastr.error).toHaveBeenCalledWith('تعذّر الحفظ.');
    expect(document.activeElement).toBe(saveBtn());
    expect(saveBtn().getAttribute('aria-disabled')).toBeNull();
  });

  it('Enter in a field submits the form (the save button is its submit button)', () => {
    login.changePassword.and.returnValue(of({} as any));
    fillValid();

    const form = el<HTMLFormElement>('#cp-form');
    expect(saveBtn().type).toBe('submit');
    expect(saveBtn().form).toBe(form);

    form.dispatchEvent(new Event('submit', { cancelable: true }));
    fixture.detectChanges();

    expect(login.changePassword).toHaveBeenCalledOnceWith('Wrong@12345', 'NewPass@123');
    expect(dialogRef.close).toHaveBeenCalled();
  });

  it('an invalid form still keeps the button disabled and sends nothing', () => {
    expect(saveBtn().disabled).toBeTrue();

    el<HTMLFormElement>('#cp-form').dispatchEvent(new Event('submit', { cancelable: true }));

    expect(login.changePassword).not.toHaveBeenCalled();
    expect(component.form.get('currentPassword')!.touched).toBeTrue();
  });
});

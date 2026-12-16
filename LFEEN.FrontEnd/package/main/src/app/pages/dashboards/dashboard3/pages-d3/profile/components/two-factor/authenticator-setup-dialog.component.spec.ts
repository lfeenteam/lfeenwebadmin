import { ApplicationRef } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { HttpErrorResponse, HttpHeaders } from '@angular/common/http';
import { MatDialogRef } from '@angular/material/dialog';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import * as TablerIcons from 'angular-tabler-icons/icons';
import { ToastrService } from 'ngx-toastr';
import { NEVER, of, throwError } from 'rxjs';
import { AuthenticatorSetupDialogComponent } from './authenticator-setup-dialog.component';
import { TwoFactorService } from '../../../../services/two-factor.service';
import { CopyService } from '../../../../services/copy.service';

describe('AuthenticatorSetupDialogComponent (BUG-3866)', () => {
  let fixture: ComponentFixture<AuthenticatorSetupDialogComponent>;
  let component: AuthenticatorSetupDialogComponent;
  let api: jasmine.SpyObj<TwoFactorService>;
  let dialogRef: jasmine.SpyObj<MatDialogRef<AuthenticatorSetupDialogComponent>>;
  let scrollSpy: jasmine.Spy;

  const el = (selector: string): HTMLElement | null => fixture.nativeElement.querySelector(selector);

  /** Shows the setup step without drawing a real QR: the code field is what matters here. */
  function createReady(): void {
    fixture = TestBed.createComponent(AuthenticatorSetupDialogComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    component.sharedKey.set('ABCDEFGHIJKLMNOPQRSTUVWXYZ234567');
    component.loading.set(false);
    fixture.detectChanges();
  }

  function submitCode(code = '123456'): void {
    component.code.setValue(code);
    component.enable();
    fixture.detectChanges();
    // afterNextRender hooks run on the application's render pass.
    TestBed.inject(ApplicationRef).tick();
  }

  beforeEach(() => {
    api = jasmine.createSpyObj<TwoFactorService>('TwoFactorService', ['setupAuthenticator', 'enableAuthenticator']);
    api.setupAuthenticator.and.returnValue(NEVER);
    dialogRef = jasmine.createSpyObj('MatDialogRef', ['close']);
    scrollSpy = spyOn(HTMLElement.prototype, 'scrollIntoView');

    TestBed.configureTestingModule({
      imports: [
        AuthenticatorSetupDialogComponent,
        NoopAnimationsModule,
        TranslateModule.forRoot(),
        TablerIconsModule.pick(TablerIcons),
      ],
      providers: [
        { provide: TwoFactorService, useValue: api },
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['error', 'success']) },
        { provide: CopyService, useValue: jasmine.createSpyObj('CopyService', ['copy']) },
      ],
    });
  });

  afterEach(() => fixture?.destroy());

  it('scrolls the wrong-code message into view and puts the cursor back in the field', () => {
    createReady();
    api.enableAuthenticator.and.returnValue(
      throwError(() => new HttpErrorResponse({ status: 400, error: { message: 'الرمز غير صحيح أو منتهي الصلاحية.' } }))
    );

    submitCode();

    const error = el('.tf-error');
    expect(error?.textContent).toContain('الرمز غير صحيح');
    expect(error?.getAttribute('role')).toBe('alert');
    expect(scrollSpy).toHaveBeenCalledWith({ block: 'nearest', behavior: 'smooth' });
    expect(scrollSpy.calls.mostRecent().object as HTMLElement | null).toBe(error);
    expect(document.activeElement).toBe(el('.tf-input--code'));
    expect(component.code.value).toBe('');
  });

  it('does the same for the too-many-attempts message (429)', () => {
    createReady();
    api.enableAuthenticator.and.returnValue(
      throwError(() => new HttpErrorResponse({ status: 429, headers: new HttpHeaders({ 'Retry-After': '60' }) }))
    );

    submitCode();

    expect(el('.tf-error')).not.toBeNull();
    expect(scrollSpy.calls.mostRecent().object as HTMLElement | null).toBe(el('.tf-error'));
  });

  it('does not scroll on success; it closes with the recovery codes', () => {
    createReady();
    const response = { recoveryCodes: ['a'] } as any;
    api.enableAuthenticator.and.returnValue(of(response));

    submitCode();

    expect(dialogRef.close).toHaveBeenCalledWith(response);
    expect(scrollSpy).not.toHaveBeenCalled();
  });

  it('clears the message as soon as a new code is typed', () => {
    createReady();
    api.enableAuthenticator.and.returnValue(throwError(() => new HttpErrorResponse({ status: 400 })));
    submitCode();
    expect(el('.tf-error')).not.toBeNull();

    component.code.setValue('1');
    fixture.detectChanges();

    expect(el('.tf-error')).toBeNull();
  });
});

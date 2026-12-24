import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import * as TablerIcons from 'angular-tabler-icons/icons';
import { ToastrService } from 'ngx-toastr';
import { NEVER, of } from 'rxjs';

import { LoginComponent } from './login.component';
import { LoginService } from '../../services/login/login.service';
import { SidebarService } from '../../services/sidebar.service';
import { PlatformService } from '../../services/platform.service';
import { CoreService } from '../../../../../services/core.service';

describe('LoginComponent', () => {
  let component: LoginComponent;
  let fixture: ComponentFixture<LoginComponent>;
  let login: jasmine.Spy;

  const input = (id: string) => fixture.nativeElement.querySelector(`#${id}`) as HTMLInputElement;
  const fill = (email: string, password: string) => {
    component.loginForm.patchValue({ email, password });
    fixture.detectChanges();
  };
  /** Enter pressed inside the password field, as in the bug report. */
  const submitFromPassword = () => {
    input('login-password').focus();
    component.onSubmit();
    fixture.detectChanges();
    tick();
  };

  beforeEach(async () => {
    localStorage.removeItem('rememberedEmail');
    login = jasmine.createSpy('login').and.returnValue(NEVER);

    await TestBed.configureTestingModule({
      imports: [LoginComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TablerIcons)],
      providers: [
        provideRouter([]),
        { provide: LoginService, useValue: { loading: signal(false), login } },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success']) },
        { provide: SidebarService, useValue: { landingUrl: () => '/' } },
        { provide: PlatformService, useValue: { load: () => of(null) } },
        { provide: CoreService, useValue: { setOptions: () => undefined } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(LoginComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
    document.body.appendChild(fixture.nativeElement); // focus() needs the element in the document
  });

  afterEach(() => {
    fixture.nativeElement.remove();
    fixture.destroy();
  });

  it('should create', () => {
    expect(component).toBeTruthy();
  });

  describe('BUG-3732', () => {
    it('moves focus to the email when the email is invalid', fakeAsync(() => {
      fill('abc', 'secret');
      submitFromPassword();
      expect(document.activeElement).toBe(input('login-email'));
      expect(input('login-email').getAttribute('aria-invalid')).toBe('true');
      expect(login).not.toHaveBeenCalled();
    }));

    it('moves focus to the email when both fields are empty', fakeAsync(() => {
      fill('', '');
      submitFromPassword();
      expect(document.activeElement).toBe(input('login-email'));
    }));

    it('moves focus to the password when only the password is missing', fakeAsync(() => {
      fill('admin@lfeen.sa', '');
      input('login-email').focus();
      component.onSubmit();
      fixture.detectChanges();
      tick();
      expect(document.activeElement).toBe(input('login-password'));
      expect(login).not.toHaveBeenCalled();
    }));

    it('rejects "a@b" without calling the server', fakeAsync(() => {
      fill('a@b', 'secret');
      submitFromPassword();
      expect(component.emailError).toBe('d3.loginPage.form.errors.emailInvalid');
      expect(document.activeElement).toBe(input('login-email'));
      expect(login).not.toHaveBeenCalled();
    }));

    it('still sends a valid form and leaves focus alone', fakeAsync(() => {
      fill('admin@lfeen.sa', 'secret');
      submitFromPassword();
      expect(login).toHaveBeenCalledOnceWith({ email: 'admin@lfeen.sa', password: 'secret' }, false);
      expect(document.activeElement).toBe(input('login-password'));
    }));
  });
});

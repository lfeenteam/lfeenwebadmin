import { TestBed } from '@angular/core/testing';
import {
  HTTP_INTERCEPTORS,
  HttpClient,
  HttpErrorResponse,
  provideHttpClient,
  withInterceptorsFromDi,
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { Router, provideRouter } from '@angular/router';
import { ActiveToast, ToastrService, provideToastr } from 'ngx-toastr';
import { Observable, of, throwError } from 'rxjs';
import { AuthInterceptor } from './auth.interceptor';
import { SESSION_ENDING_QUIET_MS, SessionEndingState } from './session-ending.state';
import { SessionAwareToastrService } from '../services/session-aware-toastr.service';
import { LoginService } from '../pages/dashboards/dashboard3/services/login/login.service';
import { CoreService } from '../services/core.service';

/**
 * BUG-4325 — the session ends while a form is saving (POST 401 → refresh refused, or a
 * 401 that closes the session at once). The admin lands on the login page with its banner;
 * the form's error handler must not add a red toast with the raw server text on top.
 */
describe('Session end during a save: no raw error toast (BUG-4325)', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let router: Router;
  let toastr: ToastrService;
  let shown: jasmine.Spy;
  let login: FakeLogin;

  class FakeLogin {
    loggedIn = true;
    refreshResult: Observable<void> = of(undefined);
    getToken = () => (this.loggedIn ? 'access' : null);
    isLoggedIn = () => this.loggedIn;
    isRefreshRequestUrl = () => false;
    isLogoutRequestUrl = () => false;
    isAnonymousAuthUrl = () => false;
    hasValidRefreshToken = () => true;
    refreshToken = () => this.refreshResult;
    logout = jasmine.createSpy('logout').and.callFake(() => (this.loggedIn = false));
  }

  const err401 = (errorCode: string, message: string) =>
    new HttpErrorResponse({ status: 401, error: { success: false, errorCode, message } });

  /** What every save form does with a failed POST: toast the server's message. */
  const saveRole = () =>
    http.post('/api/roles', { name: 'x' }).subscribe({
      error: (e: HttpErrorResponse) => toastr.error(e.error?.message || 'خطأ في الحفظ'),
    });

  beforeEach(() => {
    login = new FakeLogin();
    TestBed.configureTestingModule({
      providers: [
        provideRouter([]),
        provideHttpClient(withInterceptorsFromDi()),
        provideHttpClientTesting(),
        provideToastr(),
        { provide: HTTP_INTERCEPTORS, useClass: AuthInterceptor, multi: true },
        { provide: LoginService, useValue: login },
        { provide: CoreService, useValue: { getLanguage: () => 'ar' } },
        { provide: ToastrService, useClass: SessionAwareToastrService },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    router = TestBed.inject(Router);
    spyOn(router, 'navigate').and.resolveTo(true);
    toastr = TestBed.inject(ToastrService);
    // The real ngx-toastr calls behind the wrapper: a call here = a toast on screen.
    const fake = {} as ActiveToast<any>;
    shown = spyOn(ToastrService.prototype, 'error').and.returnValue(fake);
    spyOn(ToastrService.prototype, 'success').and.returnValue(fake);
    spyOn(ToastrService.prototype, 'warning').and.returnValue(fake);
  });

  afterEach(() => {
    backend.verify();
    jasmine.clock().uninstall();
  });

  it('uses the session-aware toastr app-wide', () => {
    expect(toastr instanceof SessionAwareToastrService).toBeTrue();
  });

  it('refresh refused (REFRESH_TOKEN_INVALID): login with reason=expired, no toast', () => {
    login.refreshResult = throwError(() => err401('REFRESH_TOKEN_INVALID', 'رمز التحديث غير صالح.'));

    saveRole();
    backend.expectOne('/api/roles').flush(
      { success: false, errorCode: 'UNAUTHORIZED', message: 'Unauthorized' },
      { status: 401, statusText: 'Unauthorized' }
    );

    expect(login.logout).toHaveBeenCalledOnceWith({ revokeOnServer: false });
    expect(router.navigate).toHaveBeenCalledWith(['/', 'ar', 'd3', 'login'], jasmine.objectContaining({
      queryParams: jasmine.objectContaining({ reason: 'expired' }),
    }));
    expect(shown).not.toHaveBeenCalled();
  });

  it('session closed elsewhere (SESSION_ENDED_NEW_LOGIN): no refresh, reason=elsewhere, no toast', () => {
    const refresh = spyOn(login, 'refreshToken').and.callThrough();

    saveRole();
    backend.expectOne('/api/roles').flush(
      { success: false, errorCode: 'SESSION_ENDED_NEW_LOGIN', message: 'تم تسجيل الدخول من جهاز آخر' },
      { status: 401, statusText: 'Unauthorized' }
    );

    expect(refresh).not.toHaveBeenCalled();
    expect(router.navigate).toHaveBeenCalledWith(['/', 'ar', 'd3', 'login'], jasmine.objectContaining({
      queryParams: jasmine.objectContaining({ reason: 'elsewhere' }),
    }));
    expect(shown).not.toHaveBeenCalled();
  });

  it('second 401 after a successful refresh also ends quietly', () => {
    saveRole();
    backend.expectOne('/api/roles').flush({}, { status: 401, statusText: 'Unauthorized' });
    backend.expectOne('/api/roles').flush(
      { success: false, errorCode: 'SESSION_REVOKED', message: 'تم إنهاء الجلسة' },
      { status: 401, statusText: 'Unauthorized' }
    );

    expect(router.navigate).toHaveBeenCalled();
    expect(shown).not.toHaveBeenCalled();
  });

  it('two saves failing together: one redirect, no toast from either', () => {
    login.refreshResult = throwError(() => err401('REFRESH_TOKEN_INVALID', 'رمز التحديث غير صالح.'));

    saveRole();
    saveRole();
    backend.match('/api/roles').forEach((r) => r.flush({}, { status: 401, statusText: 'Unauthorized' }));

    expect(router.navigate).toHaveBeenCalledTimes(1);
    expect(shown).not.toHaveBeenCalled();
  });

  // ── Unchanged behaviour ───────────────────────────────────────────────

  it('refresh fails with 503: session kept, the "busy" toast still shows, form can retry', () => {
    login.refreshResult = throwError(
      () => new HttpErrorResponse({ status: 503, error: { message: 'الخدمة مشغولة حالياً' } })
    );

    saveRole();
    backend.expectOne('/api/roles').flush({}, { status: 401, statusText: 'Unauthorized' });

    expect(login.logout).not.toHaveBeenCalled();
    expect(router.navigate).not.toHaveBeenCalled();
    expect(shown).toHaveBeenCalledOnceWith('الخدمة مشغولة حالياً', undefined, undefined);
  });

  it('a normal save error (400) still shows its toast', () => {
    saveRole();
    backend.expectOne('/api/roles').flush(
      { success: false, message: 'اسم الدور مستخدم' },
      { status: 400, statusText: 'Bad Request' }
    );

    expect(shown).toHaveBeenCalledOnceWith('اسم الدور مستخدم', undefined, undefined);
  });

  it('success and warning toasts are never held back', () => {
    TestBed.inject(SessionEndingState).begin();

    toastr.success('تم');
    toastr.warning('تنبيه');

    expect(ToastrService.prototype.success).toHaveBeenCalled();
    expect(ToastrService.prototype.warning).toHaveBeenCalled();
  });

  it('error toasts come back once the quiet moment is over', () => {
    jasmine.clock().install();
    jasmine.clock().mockDate(new Date(2026, 11, 17, 12, 30));
    const state = TestBed.inject(SessionEndingState);

    state.begin();
    toastr.error('أثناء انتهاء الجلسة');
    expect(shown).not.toHaveBeenCalled();

    jasmine.clock().tick(SESSION_ENDING_QUIET_MS);
    toastr.error('بعدها');
    expect(shown).toHaveBeenCalledOnceWith('بعدها', undefined, undefined);
  });
});

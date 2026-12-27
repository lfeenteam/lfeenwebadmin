import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import {
  HTTP_INTERCEPTORS,
  HttpClient,
  HttpErrorResponse,
  provideHttpClient,
  withInterceptorsFromDi,
} from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { ActiveToast, ToastrService, provideToastr } from 'ngx-toastr';
import { TranslateService } from '@ngx-translate/core';
import { STALE_STATE_MESSAGE_KEY, StaleStateInterceptor } from './stale-state.interceptor';
import { isStaleError, sendableVersion } from './stale-state.util';
import { SessionAwareToastrService } from '../services/session-aware-toastr.service';

const STALE_TEXT = 'تم تحديث هذا العنصر من جلسة أخرى، وأُعيد تحميل البيانات.';

describe('TAS-3308 — isStaleError / sendableVersion', () => {
  it('only a 409 with STALE_STATE (or the settings conflict code) is stale', () => {
    expect(isStaleError({ status: 409, error: { errorCode: 'STALE_STATE' } })).toBeTrue();
    expect(isStaleError({ status: 409, error: { code: 'STALE_STATE' } })).toBeTrue();
    expect(isStaleError({ status: 409, error: { errorCode: 'PLATFORM_SETTINGS_CONFLICT' } })).toBeTrue();
    // Business 409s keep their own messages.
    expect(isStaleError({ status: 409, error: { errorCode: 'KEY_ALREADY_EXISTS' } })).toBeFalse();
    expect(isStaleError({ status: 409, error: { errorCode: 'IBAN_MISMATCH' } })).toBeFalse();
    expect(isStaleError({ status: 409, error: null })).toBeFalse();
    // The code alone, on another status, is not a conflict.
    expect(isStaleError({ status: 400, error: { errorCode: 'STALE_STATE' } })).toBeFalse();
    expect(isStaleError(null)).toBeFalse();
  });

  it('sends a version back exactly as received, never one that lost digits', () => {
    expect(sendableVersion('AAAAAAADg8E=')).toBe('AAAAAAADg8E=');
    expect(sendableVersion('639336869453293914')).toBe('639336869453293914');
    expect(sendableVersion(42)).toBe(42);
    // A JSON number past 2^53 was rounded when parsed: sending it would refuse every save.
    expect(sendableVersion(639336869453293914)).toBeNull();
    expect(sendableVersion('')).toBeNull();
    expect(sendableVersion(null)).toBeNull();
    expect(sendableVersion(undefined)).toBeNull();
  });
});

describe('TAS-3308 — StaleStateInterceptor', () => {
  let http: HttpClient;
  let backend: HttpTestingController;
  let toastr: ToastrService;
  let warning: jasmine.Spy;
  let error: jasmine.Spy;

  /** What a page does with a failed save: toast its own message. */
  const save = () =>
    http.put('/api/call-scripts/1', { version: 'old' }).subscribe({
      error: (e: HttpErrorResponse) => toastr.error(e.error?.message || 'تعذر الحفظ'),
    });

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [
        provideHttpClient(withInterceptorsFromDi()),
        provideHttpClientTesting(),
        provideToastr(),
        { provide: HTTP_INTERCEPTORS, useClass: StaleStateInterceptor, multi: true },
        { provide: ToastrService, useClass: SessionAwareToastrService },
        {
          provide: TranslateService,
          useValue: { instant: (key: string) => (key === STALE_STATE_MESSAGE_KEY ? STALE_TEXT : key) },
        },
      ],
    });
    http = TestBed.inject(HttpClient);
    backend = TestBed.inject(HttpTestingController);
    toastr = TestBed.inject(ToastrService);
    // The real ngx-toastr calls behind the wrapper: a call here = a toast on screen.
    const fake = {} as ActiveToast<any>;
    warning = spyOn(ToastrService.prototype, 'warning').and.returnValue(fake);
    error = spyOn(ToastrService.prototype, 'error').and.returnValue(fake);
  });

  afterEach(() => backend.verify());

  /** One toast on screen, with this text (the wrapper passes title/override through as undefined). */
  const shownOnce = (spy: jasmine.Spy, text: string) => {
    expect(spy).toHaveBeenCalledTimes(1);
    expect(spy.calls.argsFor(0)[0]).toBe(text);
  };

  it('STALE_STATE: one shared message, the page still gets the error but adds no second toast', fakeAsync(() => {
    let received: unknown;
    http.put('/api/call-scripts/1', {}).subscribe({
      error: (e) => {
        received = e;
        toastr.error('رسالة الصفحة');
      },
    });
    backend.expectOne('/api/call-scripts/1').flush(
      { success: false, errorCode: 'STALE_STATE', message: 'server text' },
      { status: 409, statusText: 'Conflict' }
    );
    expect(isStaleError(received)).toBeTrue();
    shownOnce(warning, STALE_TEXT);
    expect(error).not.toHaveBeenCalled();
    tick();
    // Later toasts are not affected.
    toastr.error('later');
    shownOnce(error, 'later');
  }));

  it('settings/general conflict code gets the same handling', fakeAsync(() => {
    save();
    backend.expectOne('/api/call-scripts/1').flush(
      { success: false, errorCode: 'PLATFORM_SETTINGS_CONFLICT', message: 'x' },
      { status: 409, statusText: 'Conflict' }
    );
    shownOnce(warning, STALE_TEXT);
    expect(error).not.toHaveBeenCalled();
    tick();
  }));

  it('a business 409 keeps its own message, untouched', fakeAsync(() => {
    save();
    backend.expectOne('/api/call-scripts/1').flush(
      { success: false, errorCode: 'KEY_ALREADY_EXISTS', message: 'المفتاح موجود مسبقًا' },
      { status: 409, statusText: 'Conflict' }
    );
    expect(warning).not.toHaveBeenCalled();
    shownOnce(error, 'المفتاح موجود مسبقًا');
    tick();
  }));

  it('successful requests and other errors pass through', fakeAsync(() => {
    let ok: unknown;
    http.get('/api/x').subscribe(r => (ok = r));
    backend.expectOne('/api/x').flush({ a: 1 });
    expect(ok).toEqual({ a: 1 });

    save();
    backend.expectOne('/api/call-scripts/1').flush({ message: 'boom' }, { status: 500, statusText: 'Error' });
    expect(warning).not.toHaveBeenCalled();
    shownOnce(error, 'boom');
    tick();
  }));
});

import { TestBed } from '@angular/core/testing';
import { HttpClient, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { FreshTranslateLoader, HttpLoaderFactory } from './fresh-translate.loader';

/** BUG-4020: the translation file must be revalidated with the server, never taken from cache. */
describe('FreshTranslateLoader (BUG-4020)', () => {
  let http: HttpClient;
  let ctrl: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({
      providers: [provideHttpClient(), provideHttpClientTesting()],
    });
    http = TestBed.inject(HttpClient);
    ctrl = TestBed.inject(HttpTestingController);
  });

  afterEach(() => ctrl.verify());

  it('is what the app uses as its translate loader', () => {
    expect(HttpLoaderFactory(http)).toEqual(jasmine.any(FreshTranslateLoader));
  });

  for (const lang of ['ar', 'en']) {
    it(`loads ./assets/i18n/${lang}.json with no-cache headers`, () => {
      let result: Record<string, unknown> | undefined;
      HttpLoaderFactory(http).getTranslation(lang).subscribe((t) => (result = t));

      const req = ctrl.expectOne(`./assets/i18n/${lang}.json`);
      expect(req.request.method).toBe('GET');
      expect(req.request.headers.get('Cache-Control')).toBe('no-cache');
      expect(req.request.headers.get('Pragma')).toBe('no-cache');

      req.flush({ d3: { forecast: { noHistory: 'x' } } });
      expect(result).toEqual({ d3: { forecast: { noHistory: 'x' } } });
    });
  }
});

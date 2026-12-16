import { TestBed, fakeAsync, flush } from '@angular/core/testing';
import { TranslateLoader, TranslateModule, TranslateService } from '@ngx-translate/core';
import { Observable, Subject, config as rxjsConfig, defer, of } from 'rxjs';
import { TranslateLanguageService } from './translate-language.service';

/** Arabic loads at once; English waits until the test sends it (or fails it) — like a slow en.json. */
class SlowEnglishLoader implements TranslateLoader {
  en$ = new Subject<any>();
  calls: string[] = [];
  getTranslation(lang: string): Observable<any> {
    this.calls.push(lang);
    // defer: a retry re-subscribes (as HttpClient re-sends the request) and gets the current subject.
    return lang === 'en' ? defer(() => this.en$) : of({ hello: 'مرحبا' });
  }
  sendEnglish(): void {
    this.en$.next({ hello: 'Hello' });
    this.en$.complete();
  }
  failEnglish(): void {
    this.en$.error(new Error('offline'));
    this.en$ = new Subject<any>();
  }
}

describe('TranslateLanguageService (BUG-4154)', () => {
  let loader: SlowEnglishLoader;
  let translate: TranslateService;
  let service: TranslateLanguageService;
  let emitted: string[];

  beforeEach(() => {
    loader = new SlowEnglishLoader();
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot({ loader: { provide: TranslateLoader, useValue: loader } })],
    });
    translate = TestBed.inject(TranslateService);
    service = TestBed.inject(TranslateLanguageService);
    translate.use('ar');
    emitted = [];
    translate.onLangChange.subscribe(e => emitted.push(e.lang));
  });

  it('switches once when one switch asks five times before en.json arrives', () => {
    // Three route levels + ':lang' itself + the header, as on /en/d3/bookings.
    for (let i = 0; i < 5; i++) service.use('en');
    expect(translate.currentLang).toBe('ar');
    expect(emitted).toEqual([]);

    loader.sendEnglish();

    expect(translate.currentLang).toBe('en');
    expect(emitted).toEqual(['en']);
    expect(loader.calls.filter(l => l === 'en').length).toBe(1);
  });

  it('switches back and forth once each time once both files are loaded', () => {
    service.use('en');
    loader.sendEnglish();
    emitted = [];

    service.use('ar');
    service.use('ar');
    service.use('en');
    service.use('en');

    expect(emitted).toEqual(['ar', 'en']);
    expect(translate.currentLang).toBe('en');
  });

  it('does nothing for the language already in use', () => {
    service.use('ar');
    expect(emitted).toEqual([]);
  });

  it('can switch to a language again after its file failed to load', fakeAsync(() => {
    // ngx-translate's own use() subscribes without an error handler, so RxJS reports the failed
    // load as unhandled on a timer (the app does the same today) — keep it out of the test run.
    const previous = rxjsConfig.onUnhandledError;
    rxjsConfig.onUnhandledError = () => {};
    try {
      service.use('en');
      loader.failEnglish();
      flush();
      expect(translate.currentLang).toBe('ar');

      service.use('en');
      loader.sendEnglish();

      expect(translate.currentLang).toBe('en');
      expect(emitted).toEqual(['en']);
    } finally {
      rxjsConfig.onUnhandledError = previous;
    }
  }));
});

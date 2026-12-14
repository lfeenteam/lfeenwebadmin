import { TestBed } from '@angular/core/testing';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { GoogleMapsLoaderService } from './google-maps-loader.service';

const SCRIPT_ID = 'google-maps-js-sdk';

describe('GoogleMapsLoaderService', () => {
  let service: GoogleMapsLoaderService;
  let translate: TranslateService;
  let appendSpy: jasmine.Spy;
  let savedGoogle: any;

  const scripts = () => document.querySelectorAll(`#${SCRIPT_ID}`);
  const lastScript = () => appendSpy.calls.mostRecent().args[0] as HTMLScriptElement;

  beforeEach(() => {
    savedGoogle = (window as any).google;
    delete (window as any).google;

    TestBed.configureTestingModule({ imports: [TranslateModule.forRoot()] });
    service = TestBed.inject(GoogleMapsLoaderService);
    translate = TestBed.inject(TranslateService);
    translate.use('ar');

    // Keep the real append (so getElementById sees the tag) but stop the browser
    // from actually fetching Google Maps: tests fire load/error themselves.
    const realAppend = document.head.appendChild.bind(document.head);
    appendSpy = spyOn(document.head, 'appendChild').and.callFake(<T extends Node>(node: T): T => {
      if (node instanceof HTMLScriptElement && node.id === SCRIPT_ID) {
        node.removeAttribute('src');
      }
      return realAppend(node);
    });
  });

  afterEach(() => {
    scripts().forEach(s => s.remove());
    (window as any).google = savedGoogle;
  });

  it('resolves at once when google.maps is already loaded', async () => {
    (window as any).google = { maps: {} };
    await expectAsync(service.load()).toBeResolved();
    expect(appendSpy).not.toHaveBeenCalled();
  });

  it('shares one script between concurrent callers', async () => {
    const a = service.load();
    const b = service.load();
    expect(a).toBe(b);
    expect(appendSpy).toHaveBeenCalledTimes(1);
    lastScript().onload!(new Event('load'));
    await expectAsync(a).toBeResolved();
  });

  it('removes the failed script and loads a fresh one on the next call (BUG-4072)', async () => {
    const first = service.load();
    const failed = lastScript();
    failed.onerror!(new Event('error'));
    await expectAsync(first).toBeRejected();
    expect(failed.isConnected).toBeFalse();
    expect(scripts().length).toBe(0);

    const second = service.load();
    expect(appendSpy).toHaveBeenCalledTimes(2);
    const fresh = lastScript();
    expect(fresh).not.toBe(failed);
    fresh.onload!(new Event('load'));
    await expectAsync(second).toBeResolved();
  });

  it('replaces a leftover script tag instead of waiting on it forever', async () => {
    const stale = document.createElement('script');
    stale.id = SCRIPT_ID;
    document.body.appendChild(stale);

    const p = service.load();
    expect(stale.isConnected).toBeFalse();
    expect(scripts().length).toBe(1);
    lastScript().onload!(new Event('load'));
    await expectAsync(p).toBeResolved();
  });

  it('asks for Arabic UI and Saudi region in /ar', () => {
    const src = (service as any).buildSrc() as string;
    const url = new URL(src);
    expect(url.origin + url.pathname).toBe('https://maps.googleapis.com/maps/api/js');
    expect(url.searchParams.get('language')).toBe('ar');
    expect(url.searchParams.get('region')).toBe('SA');
    expect(url.searchParams.has('key')).toBeTrue();
  });

  it('asks for English UI in /en', () => {
    translate.use('en');
    const url = new URL((service as any).buildSrc());
    expect(url.searchParams.get('language')).toBe('en');
  });
});

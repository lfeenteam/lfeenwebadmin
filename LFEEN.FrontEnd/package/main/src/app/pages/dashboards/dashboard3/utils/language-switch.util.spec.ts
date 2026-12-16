import { EventEmitter } from '@angular/core';
import { fakeAsync, tick } from '@angular/core/testing';
import { LangChangeEvent, TranslateService } from '@ngx-translate/core';
import { languageSwitches } from './language-switch.util';

describe('languageSwitches (BUG-4155)', () => {
  let onLangChange: EventEmitter<LangChangeEvent>;
  let seen: string[];
  const emit = (lang: string) => onLangChange.emit({ lang, translations: {} });

  beforeEach(() => {
    onLangChange = new EventEmitter<LangChangeEvent>();
    seen = [];
    languageSwitches({ onLangChange } as unknown as TranslateService, 'ar').subscribe(l => seen.push(l));
  });

  it('emits one tick after the switch, not synchronously', fakeAsync(() => {
    emit('en');
    expect(seen).toEqual([]);
    tick(0);
    expect(seen).toEqual(['en']);
  }));

  it('a switch that emits onLangChange twice (header + guard) reloads once', fakeAsync(() => {
    emit('en');
    emit('en');
    tick(0);
    expect(seen).toEqual(['en']);
  }));

  it('nothing for the language the page was loaded in', fakeAsync(() => {
    emit('ar');
    tick(0);
    expect(seen).toEqual([]);
  }));

  it('every real switch back and forth', fakeAsync(() => {
    emit('en');
    tick(0);
    emit('ar');
    tick(0);
    emit('en');
    tick(0);
    expect(seen).toEqual(['en', 'ar', 'en']);
  }));
});

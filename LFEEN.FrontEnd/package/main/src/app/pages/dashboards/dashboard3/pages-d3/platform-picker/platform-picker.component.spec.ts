import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed, fakeAsync, tick } from '@angular/core/testing';
import { ActivatedRouteSnapshot, Router, provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import * as TablerIcons from 'angular-tabler-icons/icons';
import { Subject, of } from 'rxjs';

import { PlatformPickerComponent } from './platform-picker.component';
import { CoreService } from 'src/app/services/core.service';
import { TranslateLanguageService } from 'src/app/services/translate-language.service';
import { LoginService } from '../../services/login/login.service';
import { SidebarService } from '../../services/sidebar.service';
import { PlatformService, PlatformSummary } from '../../services/platform.service';

@Component({ standalone: true, template: '' })
class BlankPage {}

const LABELS = {
  ar: ['تسويات معلّقة', 'شكاوى مفتوحة', 'مباني للمراجعة'],
  en: ['Pending settlements', 'Open complaints', 'Properties to review'],
};

/** What GET admin/platforms/summary answers in the given language. */
function summaryIn(lang: 'ar' | 'en'): PlatformSummary {
  const [a, b, c] = LABELS[lang];
  return {
    platforms: [
      {
        key: 'lfeen',
        name: 'Lfeen',
        description: '',
        items: [
          { key: 'pendingSettlements', label: a, count: 36, severity: 'critical' },
          { key: 'openComplaints', label: b, count: 7, severity: 'normal' },
          { key: 'propertiesReview', label: c, count: 6, severity: 'normal' },
        ],
      },
    ],
  };
}

describe('PlatformPickerComponent', () => {
  let fixture: ComponentFixture<PlatformPickerComponent>;
  let component: PlatformPickerComponent;
  let router: Router;
  /** The language the AuthInterceptor would send as Accept-Language. */
  let language: string;
  let requests: { lang: string; reply: Subject<PlatformSummary> }[];

  const labels = () =>
    Array.from(fixture.nativeElement.querySelectorAll('.pp-stat-label') as NodeListOf<HTMLElement>).map((el) =>
      el.textContent!.trim()
    );

  async function setup(startLang: 'ar' | 'en'): Promise<void> {
    language = startLang;
    requests = [];

    await TestBed.configureTestingModule({
      imports: [PlatformPickerComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TablerIcons)],
      providers: [
        provideRouter([
          {
            path: ':lang/d3/platforms',
            component: BlankPage,
            // Stands in for languageSyncGuard: applies the URL language before NavigationEnd.
            canActivate: [
              (route: ActivatedRouteSnapshot) => {
                language = route.paramMap.get('lang')!;
                return true;
              },
            ],
          },
          { path: ':lang/d3/other', component: BlankPage },
        ]),
        {
          provide: PlatformService,
          useValue: {
            available: signal(['lfeen', 'ride']),
            lastUsed: signal(null),
            autoOpen: signal(false),
            load: () => of(null),
            summary: jasmine.createSpy('summary').and.callFake(() => {
              const reply = new Subject<PlatformSummary>();
              requests.push({ lang: language, reply });
              return reply;
            }),
            remember: () => undefined,
            setAutoOpen: () => undefined,
          },
        },
        {
          provide: CoreService,
          useValue: {
            getLanguage: () => language,
            setOptions: (o: { language?: string }) => (language = o.language ?? language),
          },
        },
        { provide: TranslateLanguageService, useValue: { use: () => undefined } },
        { provide: LoginService, useValue: { currentUser: signal(null), logout: () => undefined } },
        { provide: SidebarService, useValue: { rideLandingUrl: () => '/', adminLandingUrl: () => '/' } },
      ],
    }).compileComponents();

    router = TestBed.inject(Router);
    await router.navigateByUrl(`/${startLang}/d3/platforms`);
    fixture = TestBed.createComponent(PlatformPickerComponent);
    component = fixture.componentInstance;
    fixture.detectChanges();
  }

  const answer = (index: number, lang: 'ar' | 'en') => {
    requests[index].reply.next(summaryIn(lang));
    requests[index].reply.complete();
    fixture.detectChanges();
  };

  describe('BUG-4588: the count labels follow the language switch', () => {
    it('reads the summary once on open, in the page language', async () => {
      await setup('ar');
      expect(requests.length).toBe(1);
      expect(requests[0].lang).toBe('ar');
      answer(0, 'ar');
      expect(labels()).toEqual(LABELS.ar);
    });

    it('ar → English: reads the summary again in English and shows English labels', fakeAsync(() => {
      setup('ar');
      tick();
      answer(0, 'ar');

      component.switchLanguage();
      tick();
      fixture.detectChanges();

      expect(requests.length).toBe(2);
      expect(requests[1].lang).toBe('en');
      expect(component.summaryState()).toBe('loading');

      answer(1, 'en');
      expect(labels()).toEqual(LABELS.en);
      expect(component.lang()).toBe('en');
    }));

    it('en → العربية: reads the summary again in Arabic', fakeAsync(() => {
      setup('en');
      tick();
      answer(0, 'en');

      component.switchLanguage();
      tick();
      fixture.detectChanges();

      expect(requests.length).toBe(2);
      expect(requests[1].lang).toBe('ar');
      answer(1, 'ar');
      expect(labels()).toEqual(LABELS.ar);
    }));

    it('a late answer from the old language never overwrites the new one', fakeAsync(() => {
      setup('ar');
      tick();

      component.switchLanguage(); // the Arabic request is still in flight
      tick();
      answer(1, 'en');
      answer(0, 'ar'); // arrives late: cancelled, ignored

      expect(labels()).toEqual(LABELS.en);
    }));

    it('a navigation that keeps the language does not read the summary again', fakeAsync(() => {
      setup('ar');
      tick();
      answer(0, 'ar');

      router.navigateByUrl('/ar/d3/other');
      tick();

      expect(requests.length).toBe(1);
      expect(labels()).toEqual(LABELS.ar);
    }));

    it('a failed re-read shows no counts and keeps the page usable', fakeAsync(() => {
      setup('ar');
      tick();
      answer(0, 'ar');

      component.switchLanguage();
      tick();
      requests[1].reply.error(new Error('500'));
      fixture.detectChanges();

      expect(component.summaryState()).toBe('failed');
      expect(labels()).toEqual([]); // no Arabic labels left on the English page
      expect(component.cards().length).toBe(2); // the cards still open their platform
    }));
  });
});

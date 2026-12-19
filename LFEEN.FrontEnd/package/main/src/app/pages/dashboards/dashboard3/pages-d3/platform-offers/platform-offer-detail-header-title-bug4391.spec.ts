import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, ParamMap, Router, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, Observable, of, throwError } from 'rxjs';

import { PlatformOfferDetailComponent } from './platform-offer-detail.component';
import { PlatformOffersService } from './services/platform-offers.service';
import { PlatformOfferDetail } from './interfaces/platform-offer.model';
import { LoginService } from '../../services/login/login.service';
import { CoreService } from 'src/app/services/core.service';
import { CopyService } from '../../services/copy.service';
import { PageTitleOverrideService } from '../../services/page-title-override.service';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { routes } from 'src/app/app.routes';

const offer = (id: number, ar: string, en: string) =>
  ({
    id,
    internalNameAr: ar,
    internalNameEn: en,
    triggerType: 'Automatic',
    discountType: 'Percentage',
    discountValue: 10,
    appliedTo: 'AllUnits',
    isActive: true,
    isExpired: false,
    statusEn: 'Active',
    offerUnits: [],
    exclusionPeriods: [],
    offerTerms: [],
    customMessages: [],
  }) as unknown as PlatformOfferDetail;

const OFFERS: Record<number, PlatformOfferDetail> = {
  2: offer(2, 'خصم الصيف', 'Summer discount'),
  3: offer(3, 'عرض نهاية الأسبوع', 'Weekend offer'),
  4: offer(4, '', 'English only'),
};

describe('PlatformOfferDetailComponent header title (BUG-4391)', () => {
  let fixture: ComponentFixture<PlatformOfferDetailComponent>;
  let titles: PageTitleOverrideService;
  let params: BehaviorSubject<ParamMap>;

  function setup(id: string, get: (id: number) => Observable<PlatformOfferDetail> = (i) => of(OFFERS[i])) {
    params = new BehaviorSubject(convertToParamMap({ id }));
    TestBed.configureTestingModule({
      imports: [PlatformOfferDetailComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: ActivatedRoute, useValue: { paramMap: params } },
        { provide: PlatformOffersService, useValue: { get: jasmine.createSpy('get').and.callFake(get) } },
        { provide: LoginService, useValue: { permissions: signal(['PlatformOffers.View']), sidebar: signal([]) } },
        { provide: CoreService, useValue: { getOptionsSignal: () => signal({ dir: 'rtl' }) } },
        { provide: MatDialog, useValue: {} },
        { provide: ToastrService, useValue: { success: () => {}, error: () => {} } },
        { provide: CopyService, useValue: { copy: () => {} } },
      ],
    });
    titles = TestBed.inject(PageTitleOverrideService);
    titles.clear();
    fixture = TestBed.createComponent(PlatformOfferDetailComponent);
    fixture.detectChanges();
  }

  it('the detail route has its own title, not the list title it links back to', () => {
    const find = (path: string): any => {
      const walk = (rs: any[]): any => {
        for (const r of rs ?? []) {
          if (r.path === path) return r;
          const hit = walk(r.children);
          if (hit) return hit;
        }
        return null;
      };
      return walk(routes as any[]);
    };
    const detail = find('platform-offers/:id');
    expect(detail.data.titleKey).toBe('d3.platformOffers.detailTitle');
    expect(detail.data.breadcrumbKey).toBe('d3.platformOffers.title');
    expect(detail.data.titleKey).not.toBe(detail.data.breadcrumbKey);
    // The list and the form pages are left as they were.
    expect(find('platform-offers').data.titleKey).toBe('d3.platformOffers.title');
    expect(find('platform-offers/:id/edit').data.titleKey).toBe('d3.platformOffers.form.editTitle');
    expect(find('platform-offers/create').data.titleKey).toBe('d3.platformOffers.form.createTitle');
  });

  it('puts the offer name in the header once it loads (Arabic URL → Arabic name)', () => {
    setup('2');
    expect(titles.title()).toBe('خصم الصيف');
  });

  it('uses the English name under /en', () => {
    setup('2');
    spyOnProperty(TestBed.inject(Router), 'url', 'get').and.returnValue('/en/d3/platform-offers/2');
    titles.clear(); // what dashboard3 does on NavigationEnd
    (fixture.componentInstance as any).applyHeaderTitle();
    expect(titles.title()).toBe('Summer discount');
  });

  it('falls back to the other language when this one has no name', () => {
    setup('4');
    expect(titles.title()).toBe('English only');
  });

  it('moving to another offer (/2 → /3) replaces the name, never keeps the old one', () => {
    setup('2');
    params.next(convertToParamMap({ id: '3' }));
    fixture.detectChanges();
    expect(titles.title()).toBe('عرض نهاية الأسبوع');
  });

  it('re-applies the name after dashboard3 clears it on a navigation that keeps the page', async () => {
    setup('2');
    titles.clear();
    await TestBed.inject(Router).navigateByUrl('/');
    expect(titles.title()).toBe('خصم الصيف');
  });

  it('a 404 / bad id / server error leaves the route title (no override)', () => {
    setup('999', () => throwError(() => new HttpErrorResponse({ status: 404 })));
    expect(titles.title()).toBeNull();
    TestBed.resetTestingModule();

    setup('abc');
    expect(titles.title()).toBeNull();
    TestBed.resetTestingModule();

    setup('2', () => throwError(() => new HttpErrorResponse({ status: 500 })));
    expect(titles.title()).toBeNull();
  });

  it('clears the name when the page is left', () => {
    setup('2');
    fixture.destroy();
    expect(titles.title()).toBeNull();
  });
});

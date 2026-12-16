import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Type } from '@angular/core';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { NEVER, of } from 'rxjs';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { ListingBanDialogsService } from 'src/app/components/dashboard3/ban-listing/listing-ban-dialogs.service';
import { LoginService } from '../services/login/login.service';
import { SubscriptionsService } from '../services/subscriptions.service';
import { BuildingReviewService } from '../services/building-review.service';
import { BuildingCardItem } from '../interfaces/building-card.model';
import { CardsBuildsComponent } from './all-builds/cards-builds/cards-builds.component';
import { EsimComponent } from './esim/esim.component';
import { EsimService } from './esim/services/esim.service';
import { EsimListItem } from './esim/interfaces/esim.model';
import { SubscriptionRequestsComponent } from './subscriptions/subscription-requests/subscription-requests.component';
import { SubscriptionDiscountCodesComponent } from './subscriptions/subscription-discount-codes/subscription-discount-codes.component';
import { SubscriptionDiscountCode, SubscriptionOrder } from './subscriptions/interfaces/subscription.model';

/**
 * BUG-3822: on a 390px phone the row actions of the buildings, eSIM, subscription requests and
 * discount codes tables sat past the edge of an overflow-x box with no scrollbar or shadow.
 * Each list now turns into cards from its own box width (BUG-3929); these tests render the real
 * components (their styles included) with long Arabic/English data and measure the result.
 */

/** What a 390px phone leaves for the list box (QA measured 352–364px). */
const PHONE = 364;
/** 1280 with the sidebar open: the list box is ~958px — still a table there. */
const DESKTOP = 958;

const LONG_AR = 'مبنى الواحة السكني الفاخر للشقق المفروشة بحي النرجس شمال مدينة الرياض';
const LONG_EN = 'Al Waha Luxury Furnished Apartments Residential Building, An Narjis District, North Riyadh';

const translations: Record<string, object> = {};

async function loadTranslations(): Promise<void> {
  for (const lang of ['ar', 'en']) {
    if (translations[lang]) continue;
    const res = await fetch(`/assets/i18n/${lang}.json`);
    translations[lang] = res.ok ? await res.json() : {};
  }
}

function building(i: number, lang: string): BuildingCardItem {
  const text = lang === 'en' ? LONG_EN : LONG_AR;
  return {
    id: `b${i}`, title: text, host: text, location: text, status: 'active', typeLabel: 'Apartment',
    units: 1234, occupancy: 87, bookings: 4321, lastUpdate: '2026-12-10', tab: 'published',
    mainPhotoUrl: null, canBan: true, banReason: null, bannedAt: null,
  } as BuildingCardItem;
}

function esim(i: number, lang: string): EsimListItem {
  return {
    esimId: `e${i}`, orderId: `o${i}`, userId: `u${i}`,
    userName: lang === 'en' ? LONG_EN : LONG_AR,
    userEmail: 'a.very.long.customer.email.address.for.testing@subdomain.example-company.com',
    destinationCode: 'SA', destinationName: lang === 'en' ? 'Kingdom of Saudi Arabia and the Gulf region' : 'المملكة العربية السعودية ودول الخليج',
    destinationType: 'Regional', destinationFlagUrl: null, networkType: '5G/LTE',
    operatorsSummary: 'STC / Mobily / Zain', priceSar: 123456.78, packageName: 'pkg',
    totalVolumeBytes: 0, totalVolumeText: '100 GB', totalDuration: 30, durationUnit: 'Day',
    dataPlanLabel: 'Unlimited', statusBucket: i % 2 ? 'Active' : 'Expired', rawStatus: 'x',
    needsSupportAttention: true, createdAtUtc: '2026-12-01T10:00:00', expiresAtUtc: '2027-01-01T10:00:00',
  } as EsimListItem;
}

function order(i: number, lang: string): SubscriptionOrder {
  const item = (id: number) => ({
    subscriptionServiceId: id, serviceKey: 'smsGateway', serviceName: lang === 'en' ? LONG_EN : LONG_AR,
    requestTypeLabel: 'x', period: 'None', periodLabel: null, amount: 100, setupFeeAmount: 0, discountAmount: 0,
    discountCode: null, propertyId: null, propertyName: null, tierKey: null, tierName: null,
    billingModel: 'Paid', lineStatus: null,
  });
  return {
    orderId: `3f2b8c1a-0000-0000-0000-00000000000${i}`, accountId: 'a', merchantName: lang === 'en' ? LONG_EN : LONG_AR,
    subtotalAmount: 987654.32, totalAmount: 987654.32, currencyCode: 'SAR', status: 'Pending', statusLabel: 'x',
    requestedAt: '2026-12-10T10:00:00', processedAt: null, items: [item(1), item(2), item(3), item(4)],
  } as SubscriptionOrder;
}

function code(i: number): SubscriptionDiscountCode {
  return {
    id: i, code: 'SUMMER2026-SUPER-LONG-DISCOUNT-CODE-FOR-TESTING-' + i, subscriptionServiceId: null,
    serviceName: null, discountType: 'FixedAmount', discountValue: 99999, maxDiscountAmount: null,
    appliesToSubscriptionFee: true, appliesToSetupFee: true, maxRedemptions: 1000, redemptionCount: 0,
    validFrom: '2026-01-01T00:00:00', validTo: '2027-12-31T00:00:00', isActive: true,
  };
}

interface Page<T> {
  name: string;
  component: Type<T>;
  scroll: string;
  head: string;
  /** Buttons every row must keep in view. */
  actions: string;
  setup?: (c: T, lang: string) => void;
}

const PAGES: Page<any>[] = [
  {
    name: 'buildings', component: CardsBuildsComponent, scroll: '.cb-table-wrap', head: '.cb-table thead',
    actions: '.cb-acts button',
    setup: (c: CardsBuildsComponent, lang) => {
      c.viewMode = 'list';
      c.activeTab = 'published';
      c.buildings = [0, 1, 2].map(i => building(i, lang));
    },
  },
  { name: 'esim', component: EsimComponent, scroll: '.ez-scroll', head: '.ez-table thead', actions: '.ez-acts button' },
  { name: 'subscriptions/requests', component: SubscriptionRequestsComponent, scroll: '.rq-scroll', head: '.rq-table thead', actions: '.rq-col-act button' },
  { name: 'subscriptions/discount-codes', component: SubscriptionDiscountCodesComponent, scroll: '.dc-scroll', head: '.dc-table thead', actions: '.dc-acts button' },
];

describe('Row actions stay on screen on a phone (BUG-3822)', () => {
  let lang = 'ar';
  const prevDir = document.documentElement.getAttribute('dir');

  beforeAll(async () => { await loadTranslations(); });
  afterAll(() => {
    if (prevDir === null) document.documentElement.removeAttribute('dir');
    else document.documentElement.setAttribute('dir', prevDir);
  });

  beforeEach(async () => {
    await TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['error', 'success', 'info', 'warning']) },
        { provide: LoginService, useValue: { permissions: () => ['esim.managestate', 'subscriptions.managediscounts'] } },
        { provide: ListingBanDialogsService, useValue: { canManage: () => true, openAction: () => NEVER } },
        { provide: BuildingReviewService, useValue: { reload: () => {} } },
        {
          provide: EsimService,
          useValue: {
            getSummary: () => NEVER,
            getList: () => of({ items: [0, 1, 2, 3].map(i => esim(i, lang)), total: 4, page: 1, pageSize: 10, globalCount: 0, regionalCount: 4, localCount: 0 }),
            getDetail: () => NEVER,
          },
        },
        {
          provide: SubscriptionsService,
          useValue: {
            getCatalog: () => of([]),
            getPeriodOptions: () => of([]),
            getDiscountCodes: () => of([0, 1, 2, 3].map(code)),
            getRequests: (q: { pageSize?: number }) => of({
              data: q.pageSize === 1 ? [] : [0, 1, 2].map(i => order(i, lang)),
              totalCount: 3, page: 1, nextpage: null, totalPages: 1,
            }),
          },
        },
      ],
    }).compileComponents();
  });

  async function render<T>(page: Page<T>, width: number): Promise<{ fixture: ComponentFixture<T>; el: HTMLElement }> {
    document.documentElement.setAttribute('dir', lang === 'en' ? 'ltr' : 'rtl');
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation(lang, translations[lang]);
    translate.use(lang);

    const fixture = TestBed.createComponent(page.component);
    const el = fixture.nativeElement as HTMLElement;
    el.setAttribute('dir', lang === 'en' ? 'ltr' : 'rtl');
    el.style.cssText = `display:block;width:${width}px;padding:0;margin:0`;
    document.body.appendChild(el);
    page.setup?.(fixture.componentInstance, lang);
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    // Let row entrance animations settle so rects are final.
    el.querySelectorAll<HTMLElement>('*').forEach(n => (n.style.animation = 'none'));
    await new Promise(r => requestAnimationFrame(() => r(null)));
    return { fixture, el };
  }

  for (const l of ['ar', 'en']) {
    for (const page of PAGES) {
      describe(`${page.name} (${l})`, () => {
        beforeEach(() => (lang = l));

        it(`shows every row action inside the ${PHONE}px box with no sideways scroll`, async () => {
          const { fixture, el } = await render(page, PHONE);
          const box = el.querySelector<HTMLElement>(page.scroll)!;
          expect(box).withContext('scroll box rendered').not.toBeNull();

          expect(box.scrollWidth).withContext('no horizontal overflow').toBeLessThanOrEqual(box.clientWidth + 1);
          expect(getComputedStyle(el.querySelector(page.head)!).display).withContext('cards: header hidden').toBe('none');

          const buttons = Array.from(box.querySelectorAll<HTMLElement>(page.actions));
          expect(buttons.length).withContext('row actions rendered').toBeGreaterThan(0);
          const visible = box.getBoundingClientRect();
          const hidden = buttons.filter(b => {
            const r = b.getBoundingClientRect();
            return r.left < visible.left - 1 || r.right > visible.right + 1;
          });
          expect(hidden.length).withContext(`buttons outside the box: ${hidden.map(b => b.getAttribute('aria-label')).join(', ')}`).toBe(0);
          fixture.destroy();
        });

        it(`keeps the table layout at ${DESKTOP}px (no regression)`, async () => {
          const { fixture, el } = await render(page, DESKTOP);
          const box = el.querySelector<HTMLElement>(page.scroll)!;
          expect(getComputedStyle(el.querySelector(page.head)!).display).withContext('table header shown').not.toBe('none');
          expect(box.scrollWidth).withContext('no horizontal overflow').toBeLessThanOrEqual(box.clientWidth + 1);
          fixture.destroy();
        });
      });
    }
  }
});

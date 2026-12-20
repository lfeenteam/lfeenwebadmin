import { ComponentFixture, TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { of } from 'rxjs';

import { CardsTopComponent } from './cards-top.component';
import { DashboardService } from '../../../pages/dashboards/dashboard3/services/dashboard.service';
import {
  DASHBOARD_WIDGETS,
  DashboardAccessService,
  DashboardWidgetId,
} from '../../../pages/dashboards/dashboard3/services/dashboard-widgets';
import { LoginService } from '../../../pages/dashboards/dashboard3/services/login/login.service';
import { DashboardSummary } from '../../../pages/dashboards/dashboard3/pages-d3/ceo-page/interfaces/dashboard.model';

const metric = (value: number) => ({ value, previousValue: value, changePercentage: 0 });
const SUMMARY = {
  asOfUtc: '', currency: 'SAR',
  period: { fromUtc: '', toUtc: '', comparisonFromUtc: '', comparisonToUtc: '', timeZone: 'Asia/Riyadh' },
  platform: {
    revenue: metric(1000), completedBookings: metric(10), averageBookingValue: metric(100),
    cancellationRate: { value: 5, previousValue: 5, changePercentagePoints: 0 },
  },
  guestApp: {
    registeredGuests: 50, returningGuestRate: 20, averageAppRating: 4.5, openComplaints: 0,
    malePercentage: 50, femalePercentage: 50, downloads: { value: null, availability: 'notConfigured', requiredSource: 'stores' },
  },
  merchantApp: {
    activeMerchants: 5, listedUnits: 30, occupancyRate: 40, merchantRetentionRate: 60, openComplaints: 0,
    averageAppRating: { value: null, availability: 'notConfigured', requiredSource: 'stores' },
  },
  revenueSources: [], dataQuality: [],
} as DashboardSummary;

function setup(
  allowed: DashboardWidgetId[], part: 'platform' | 'apps', summary: DashboardSummary = SUMMARY,
  i18n?: { lang: string; translations: object },
) {
  const widgets = DASHBOARD_WIDGETS.filter((w) => allowed.includes(w.id));
  const access: Partial<DashboardAccessService> = {
    visible: computed(() => widgets),
    can: (id) => allowed.includes(id),
    inSection: (s) => widgets.filter((w) => w.section === s),
  };
  TestBed.configureTestingModule({
    imports: [CardsTopComponent, TranslateModule.forRoot()],
    providers: [
      provideRouter([]),
      { provide: DashboardAccessService, useValue: access },
      { provide: DashboardService, useValue: { filters: signal({}), getSummary: () => of(summary) } },
      { provide: LoginService, useValue: { permissions: signal([]), sidebar: signal([]) } },
    ],
  });
  // `part` is a static host attribute, read at construction.
  TestBed.overrideComponent(CardsTopComponent, { set: { host: { part } } });
  if (i18n) {
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation(i18n.lang, i18n.translations);
    translate.use(i18n.lang);
  }
  const fixture: ComponentFixture<CardsTopComponent> = TestBed.createComponent(CardsTopComponent);
  fixture.detectChanges();
  return fixture;
}

describe('CardsTopComponent (permission-aware cards)', () => {
  it('keeps only the allowed KPIs, sized for their count, without the hero when revenue is hidden', () => {
    const fixture = setup(['completedBookings', 'cancellationRate'], 'platform');
    const c = fixture.componentInstance;
    expect(c.platformCards().map((k) => k.id)).toEqual(['completedBookings', 'cancellationRate']);
    expect(c.hasHero()).toBeFalse();
    const grid = (fixture.nativeElement as HTMLElement).querySelector('[data-role=kpi-grid]')!;
    expect(grid.getAttribute('data-count')).toBe('2');
    expect(grid.querySelectorAll('.d3-kpi').length).toBe(2);
  });

  it('never renders a metric the server withheld (null), and never as zero', () => {
    const scoped = { ...SUMMARY, platform: { ...SUMMARY.platform!, revenue: null } } as DashboardSummary;
    const fixture = setup(['revenue', 'completedBookings'], 'platform', scoped);
    expect(fixture.componentInstance.platformCards().map((k) => k.id)).toEqual(['completedBookings']);
  });

  it('a null value shows an em dash without currency or trend chip, and keeps the previous period (BUG-3245)', () => {
    const s = {
      ...SUMMARY,
      platform: { ...SUMMARY.platform!, averageBookingValue: { value: null, previousValue: 660, changePercentage: null } },
    } as DashboardSummary;
    const fixture = setup(['averageBookingValue'], 'platform', s);
    const card = fixture.componentInstance.platformCards()[0];
    expect(card.trend).toBeUndefined();
    const el = (fixture.nativeElement as HTMLElement).querySelector('.d3-kpi')!;
    expect(el.textContent).toContain('—');
    expect(el.querySelector('img')).toBeNull();
    expect(el.textContent).toContain('660');
  });

  it('a rate with no previous period shows no trend chip, never "0.0 pts" (BUG-3245)', () => {
    const s = {
      ...SUMMARY,
      platform: { ...SUMMARY.platform!, cancellationRate: { value: 61, previousValue: null, changePercentagePoints: null } },
    } as DashboardSummary;
    const fixture = setup(['cancellationRate'], 'platform', s);
    expect(fixture.componentInstance.platformCards()[0].trend).toBeUndefined();
    const el = (fixture.nativeElement as HTMLElement).querySelector('.d3-kpi')!;
    expect(el.textContent).not.toContain('d3.cards.points');
    expect(el.textContent).not.toContain('d3.cards.previousPeriod');
  });

  it('a withheld app group builds no tiles at all', () => {
    const fixture = setup(['activeHosts', 'registeredGuests'], 'apps', { ...SUMMARY, merchantApp: null } as DashboardSummary);
    const hosts = fixture.componentInstance.appPanels().find((p) => p.key === 'hosts')!;
    expect(hosts.cards).toEqual([]);
  });

  it('a single panel (hosts only) spans the row with its tiles side by side', () => {
    const fixture = setup(['activeHosts', 'listedUnits', 'occupancyRate'], 'apps');
    const panels = fixture.componentInstance.appPanels();
    expect(panels.map((p) => p.key)).toEqual(['hosts']);
    expect(panels[0].cols).toBe(3);
    expect(panels[0].cards.map((k) => k.id)).toEqual(['activeHosts', 'listedUnits', 'occupancyRate']);
  });

  describe('unavailable downloads tooltip (BUG-4398)', () => {
    const withSource = (requiredSource: string) => ({
      ...SUMMARY,
      guestApp: { ...SUMMARY.guestApp!, downloads: { value: null, availability: 'notConfigured', requiredSource } },
    } as DashboardSummary);
    const downloadsHint = (fixture: ComponentFixture<CardsTopComponent>) =>
      fixture.componentInstance.appPanels()
        .find((p) => p.key === 'guests')!.cards.find((c) => c.id === 'appDownloads')!.unavailableHint;
    const titles = (fixture: ComponentFixture<CardsTopComponent>) =>
      Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('[title]')).map((e) => e.getAttribute('title'));

    it('shows the translated source message, never the raw code', () => {
      const fixture = setup(['registeredGuests', 'appDownloads'], 'apps', withSource('AppStoreAndGooglePlayAnalytics'), {
        lang: 'ar',
        translations: { d3: { cards: { sources: {
          AppStoreAndGooglePlayAnalytics: 'يتطلب ربط إحصائيات App Store وGoogle Play', unknown: 'عام',
        } } } },
      });
      expect(downloadsHint(fixture)).toBe('يتطلب ربط إحصائيات App Store وGoogle Play');
      expect(titles(fixture)).toContain('يتطلب ربط إحصائيات App Store وGoogle Play');
      expect((fixture.nativeElement as HTMLElement).innerHTML).not.toContain('AppStoreAndGooglePlayAnalytics');
    });

    it('an unknown code falls back to the generic message', () => {
      const fixture = setup(['registeredGuests', 'appDownloads'], 'apps', withSource('stores'), {
        lang: 'en', translations: { d3: { cards: { sources: { unknown: 'Not connected yet' } } } },
      });
      expect(downloadsHint(fixture)).toBe('Not connected yet');
      expect(titles(fixture)).toContain('Not connected yet');
      expect(titles(fixture).some((t) => t?.includes('stores'))).toBeFalse();
    });

    it('a loaded downloads value has no tooltip', () => {
      const s = { ...SUMMARY, guestApp: { ...SUMMARY.guestApp!, downloads: { value: 120, availability: 'available', requiredSource: 'x' } } } as DashboardSummary;
      const fixture = setup(['registeredGuests', 'appDownloads'], 'apps', s);
      const card = fixture.componentInstance.appPanels()[0].cards.find((c) => c.id === 'appDownloads')!;
      expect(card.unavailableHint).toBeUndefined();
    });
  });

  it('beside the other panel, an odd last tile spans its row instead of leaving a gap', () => {
    const fixture = setup(['activeHosts', 'listedUnits', 'occupancyRate', 'registeredGuests', 'returningGuests'], 'apps');
    const c = fixture.componentInstance;
    const [hosts, guests] = c.appPanels();
    expect(hosts.cols).toBe(2);
    expect(c.tileSpans(hosts, 2, 3)).toBeTrue();
    expect(c.tileSpans(guests, 1, 2)).toBeFalse();
  });
});

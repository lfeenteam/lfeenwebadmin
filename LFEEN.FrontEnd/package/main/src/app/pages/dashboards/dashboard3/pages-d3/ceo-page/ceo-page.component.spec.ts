import { ComponentFixture, TestBed } from '@angular/core/testing';
import { computed, signal } from '@angular/core';
import { provideRouter } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { IconInbox, IconLock } from 'angular-tabler-icons/icons';

import { CeoPageComponent } from './ceo-page.component';
import { DashboardAccessService, DashboardWidget } from '../../services/dashboard-widgets';
import { NavItem, SidebarService } from '../../services/sidebar.service';

describe('CeoPageComponent', () => {
  let fixture: ComponentFixture<CeoPageComponent>;
  const visible = signal<DashboardWidget[]>([]);
  const nav = signal<NavItem[]>([]);

  const accessStub: Partial<DashboardAccessService> = {
    visible: computed(() => visible()),
    can: (id) => visible().some((w) => w.id === id),
    inSection: (s) => visible().filter((w) => w.section === s),
  };

  beforeEach(async () => {
    visible.set([]);
    nav.set([
      { title: 'Units', link: '/d3/units' },
      { title: 'Group', children: [{ title: 'Bookings', link: '/d3/bookings' }] },
      { title: 'Dashboard', link: '/d3/ceo' },
    ]);
    await TestBed.configureTestingModule({
      imports: [CeoPageComponent, TranslateModule.forRoot(), TablerIconsModule.pick({ IconLock, IconInbox })],
      providers: [
        provideRouter([]),
        { provide: DashboardAccessService, useValue: accessStub },
        { provide: SidebarService, useValue: { sidebarItems: nav } },
      ],
    }).compileComponents();

    fixture = TestBed.createComponent(CeoPageComponent);
    fixture.detectChanges();
  });

  const el = () => fixture.nativeElement as HTMLElement;

  it('with no statistic allowed, shows the no-permission state and the admin\'s own pages', () => {
    expect(el().querySelector('app-dashboard-empty')).not.toBeNull();
    const links = Array.from(el().querySelectorAll('[data-role=shortcut]')).map((a) => a.getAttribute('href'));
    expect(links).toEqual(['/ar/d3/units', '/ar/d3/bookings']); // the dashboard itself is not offered
  });

  describe('shortcuts (BUG-3853)', () => {
    const cards = () =>
      Array.from(el().querySelectorAll('[data-role=shortcut]')).map((a) => ({
        href: a.getAttribute('href'),
        section: a.querySelector('[data-role=shortcut-section]')?.firstChild?.textContent?.trim() ?? null,
        text: a.textContent!.replace(/\s+/g, ' ').trim(),
      }));

    const render = (items: NavItem[]) => {
      nav.set(items);
      fixture.detectChanges();
    };

    it('names the section above a nested page, and not above a standalone one', () => {
      // `text` is what a screen reader announces: the hidden «›» keeps section and page apart.
      expect(cards()).toEqual([
        { href: '/ar/d3/units', section: null, text: 'Units' },
        { href: '/ar/d3/bookings', section: 'Group', text: 'Group › Bookings' },
      ]);
    });

    it('offers standalone pages before a section\'s children, even when the section comes first', () => {
      render([
        { title: 'Features', link: '/d3/features' },
        {
          title: 'Lfeen Pay',
          children: ['merchants', 'systems', 'payments', 'refunds', 'settlements'].map((p) => ({ title: p, link: `/d3/pay/${p}` })),
        },
        { divider: true },
        { title: 'Complaints', link: '/d3/complaints' },
        { title: 'Bookings', link: '/d3/bookings' },
        { title: 'Contact us', link: '/d3/contact-us' },
        { title: 'Dashboard', link: '/d3/ceo' },
      ]);
      expect(cards().map((c) => c.href)).toEqual([
        '/ar/d3/features', '/ar/d3/complaints', '/ar/d3/bookings', '/ar/d3/contact-us',
        '/ar/d3/pay/merchants', '/ar/d3/pay/systems',
      ]);
      expect(cards()[4].section).toBe('Lfeen Pay');
    });

    it('takes the nearest titled section for a page nested deeper, skipping an untitled wrapper', () => {
      render([
        { title: 'Lfeen Pay', children: [{ children: [{ title: 'Refunds', link: '/d3/pay/refunds' }] }] },
        { title: 'Cancellations', children: [{ title: 'Refunds', link: '/d3/cancel-refunds' }] },
      ]);
      expect(cards().map((c) => c.section)).toEqual(['Lfeen Pay', 'Cancellations']);
    });

    it('translates the section name when the sidebar gives a translation key', () => {
      render([{ translationKey: 'nav.pay', children: [{ title: 'Refunds', link: '/d3/pay/refunds' }] }]);
      // No translations loaded in the test, so the pipe echoes the key: the key was used, not a blank title.
      expect(cards()[0].section).toBe('nav.pay');
    });
  });

  it('never creates a dashboard widget component (so never fetches) when nothing is allowed', () => {
    for (const tag of ['app-cards-top', 'app-dashboard3-chart', 'app-dashboard3-insights', 'app-dashboard3-forecast', 'app-dashboard3-period-filter']) {
      expect(el().querySelector(tag)).withContext(tag).toBeNull();
    }
  });
});

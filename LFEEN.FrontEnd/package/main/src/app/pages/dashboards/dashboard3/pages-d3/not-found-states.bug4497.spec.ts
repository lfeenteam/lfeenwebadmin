import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ActivatedRoute, Route, Router, Routes, convertToParamMap, provideRouter } from '@angular/router';
import { RouterTestingHarness } from '@angular/router/testing';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BehaviorSubject, of, throwError } from 'rxjs';

import { routes } from 'src/app/app.routes';
import { WalletComponent } from './wallet/wallet.component';
import { WalletService } from './wallet/services/wallet.service';
import { SubscriptionServiceSettingsComponent } from './subscriptions/subscription-service-settings/subscription-service-settings.component';
import { SubscriptionsService } from '../services/subscriptions.service';
import { LoginService } from '../services/login/login.service';
import { AccountService } from '../services/account.service';
import { PageTitleOverrideService } from '../services/page-title-override.service';

/**
 * BUG-4497: three admin detail pages didn't show the shared «not found» state the other 16 do.
 *  - wallet/:id — icon + title + description, but no way back.
 *  - subscriptions/settings/:id — only a faint «Service not found.» line in an empty card.
 *  - complaints/:id/assign — the route was removed, so any id fell through to the generic 404.
 */

const paramMapOf = (id: string) => ({ paramMap: new BehaviorSubject(convertToParamMap({ id })) });

function baseProviders(extra: unknown[]) {
  return [
    provideRouter([]),
    provideNoopAnimations(),
    { provide: ToastrService, useValue: { success: () => {}, error: () => {} } },
    ...(extra as never[]),
  ];
}

function emptyState(root: HTMLElement) {
  const el = root.querySelector('app-dashboard-empty');
  return {
    el,
    button: el?.querySelector<HTMLButtonElement>('button.d3-empty-state__action') ?? null,
  };
}

describe('Not-found states (BUG-4497)', () => {
  describe('merchant wallet — wallet/:id', () => {
    function render(id: string, accountLookup = () => of(null)) {
      TestBed.configureTestingModule({
        imports: [TranslateModule.forRoot(), TablerIconsModule.pick({})],
        providers: baseProviders([
          { provide: ActivatedRoute, useValue: paramMapOf(id) },
          {
            provide: WalletService,
            useValue: {
              getCategories: () => of([]),
              getPendingAdjustments: () => of([]),
              getBalance: () => of({ balance: 0, currencyCode: 'SAR' }),
              getLedger: () => of([]),
            },
          },
          { provide: LoginService, useValue: { permissions: signal(['Wallet.View']) } },
          { provide: AccountService, useValue: { getAccountById: accountLookup } },
          { provide: PageTitleOverrideService, useValue: { set: () => {}, clear: () => {} } },
        ]),
      });
      TestBed.inject(TranslateService).use('ar');
      const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
      const fixture = TestBed.createComponent(WalletComponent);
      fixture.detectChanges();
      return { fixture, navigate };
    }

    it('an id that is not a GUID shows the not-found state with a back button', () => {
      const { fixture } = render('abc');
      const state = emptyState(fixture.nativeElement);
      expect(state.el).withContext('not-found state').not.toBeNull();
      expect(state.button).withContext('back button').not.toBeNull();
      expect(state.button!.textContent).toContain('d3.wallet.errors.backToAccounts');
    });

    it('the back button opens account management in the page language', () => {
      const { fixture, navigate } = render('abc');
      emptyState(fixture.nativeElement).button!.click();
      expect(navigate).toHaveBeenCalledWith(['/', 'ar', 'd3', 'account-management']);
    });

    it('a GUID the server answers 404 for shows the same state and button', () => {
      const { fixture } = render('00000000-0000-0000-0000-000000000000',
        () => throwError(() => ({ status: 404 })) as never);
      expect(emptyState(fixture.nativeElement).button).not.toBeNull();
    });

    it('an existing account still shows the wallet, not the not-found state', () => {
      const { fixture } = render('e8fac444-6936-4d5d-ae28-08bb2681409b');
      expect(fixture.nativeElement.querySelector('.balance-card')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('app-dashboard-empty[icon="user-off"]')).toBeNull();
    });
  });

  describe('service settings — subscriptions/settings/:id', () => {
    function render(id: string, catalog: unknown[] = []) {
      TestBed.configureTestingModule({
        imports: [TranslateModule.forRoot(), TablerIconsModule.pick({})],
        providers: baseProviders([
          { provide: ActivatedRoute, useValue: paramMapOf(id) },
          {
            provide: SubscriptionsService,
            useValue: {
              getCatalog: () => of(catalog),
              getPricing: () => of([]),
            },
          },
          { provide: LoginService, useValue: { permissions: signal(['Subscriptions.View']) } },
        ]),
      });
      TestBed.inject(TranslateService).use('en');
      const navigate = spyOn(TestBed.inject(Router), 'navigate').and.resolveTo(true);
      const fixture = TestBed.createComponent(SubscriptionServiceSettingsComponent);
      fixture.detectChanges();
      return { fixture, navigate };
    }

    it('an unknown service key shows the shared state: title, description and a back button', () => {
      const { fixture } = render('zzz');
      const root: HTMLElement = fixture.nativeElement;
      const state = emptyState(root);
      expect(state.el).withContext('not-found state').not.toBeNull();
      expect(root.textContent).toContain('d3.subscriptions.serviceSettings.notFoundTitle');
      expect(root.textContent).toContain('d3.subscriptions.serviceSettings.notFoundDesc');
      expect(state.button!.textContent).toContain('d3.subscriptions.serviceSettings.backToSettings');
      // The old faint one-liner is gone.
      expect(root.querySelector('.empty-cell')).toBeNull();
    });

    it('the back button opens the subscription settings list without an unsaved-changes prompt', () => {
      const { fixture, navigate } = render('zzz');
      expect(fixture.componentInstance.hasUnsavedChanges()).toBeFalse();
      emptyState(fixture.nativeElement).button!.click();
      expect(navigate).toHaveBeenCalledWith(jasmine.arrayContaining(['d3', 'subscriptions', 'settings']));
    });
  });

  describe('old assign link — complaints/:id/assign', () => {
    /** Finds a route by path anywhere in the real app config. */
    function findRoute(list: Routes, path: string): Route | undefined {
      for (const r of list) {
        if (r.path === path) return r;
        const inner = r.children && findRoute(r.children, path);
        if (inner) return inner;
      }
      return undefined;
    }

    @Component({ standalone: true, template: 'ticket page' })
    class TicketStub {}

    it('is declared in the app routes as a redirect to the ticket page', () => {
      const assign = findRoute(routes, 'complaints/:id/assign');
      expect(assign).withContext('complaints/:id/assign route').toBeDefined();
      expect(assign!.redirectTo).toBe('complaints/:id');
      expect(findRoute(routes, 'complaints/:id')).toBeDefined();
    });

    for (const id of ['999999', 'abc', 'TCK-1042']) {
      it(`/ar/d3/complaints/${id}/assign lands on the ticket page, not the 404 page`, async () => {
        const assign = findRoute(routes, 'complaints/:id/assign')!;
        TestBed.configureTestingModule({
          providers: [provideRouter([{
            path: ':lang/d3',
            children: [
              assign,
              { path: 'complaints/:id', component: TicketStub },
              { path: '**', redirectTo: '/error' },
            ],
          }, { path: 'error', component: TicketStub }])],
        });
        const harness = await RouterTestingHarness.create();
        await harness.navigateByUrl(`/ar/d3/complaints/${id}/assign`);
        expect(TestBed.inject(Router).url).toBe(`/ar/d3/complaints/${id}`);
      });
    }
  });
});

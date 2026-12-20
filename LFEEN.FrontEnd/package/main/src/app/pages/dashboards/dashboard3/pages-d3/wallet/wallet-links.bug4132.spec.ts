import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BehaviorSubject, of } from 'rxjs';

import { WalletPendingAdjustment } from './interfaces/wallet.model';
import { WalletService } from './services/wallet.service';
import { WalletComponent } from './wallet.component';
import { WalletApprovalsComponent } from './wallet-approvals/wallet-approvals.component';
import { LoginService } from '../../services/login/login.service';
import { AccountService } from '../../services/account.service';
import { PageTitleOverrideService } from '../../services/page-title-override.service';

/**
 * BUG-4132 retest: the «Wallet Adjustment Approvals ›» link on the wallet page pointed at
 * `/d3/wallet-approvals` — no language segment, so the router read «d3» as the language and
 * showed the 404 page. The merchant link on the approvals page had the same shape.
 * Every route lives under `/:lang/…`, so both links must carry the page's language.
 */
const ACCOUNT_ID = 'e8fac444-6936-4d5d-ae28-08bb2681409b';

const pending: WalletPendingAdjustment = {
  id: 'p1',
  accountId: ACCOUNT_ID,
  amount: -4500,
  merchantNameAr: 'شركة الاختبار للضيافة',
  merchantNameEn: 'Test Hospitality Co',
  currentBalance: 350,
  balanceAfter: -4150,
  insufficientBalance: true,
  attachments: [],
  createdAt: '2026-12-15T09:10:00',
};

const walletService = {
  getCategories: () => of([]),
  getPendingAdjustments: () => of([pending]),
  getBalance: () => of({ balance: 350, currencyCode: 'SAR' }),
  getLedger: () => of([]),
};

function setup(lang: string, extraProviders: unknown[] = []) {
  TestBed.configureTestingModule({
    imports: [TranslateModule.forRoot(), TablerIconsModule.pick({})],
    providers: [
      provideRouter([]),
      provideNoopAnimations(),
      { provide: WalletService, useValue: walletService },
      { provide: ToastrService, useValue: { success: () => {}, error: () => {} } },
      { provide: LoginService, useValue: { permissions: signal(['Wallet.View', 'Wallet.Adjust']) } },
      { provide: AccountService, useValue: { getAccountById: () => of(null) } },
      { provide: PageTitleOverrideService, useValue: { set: () => {}, clear: () => {} } },
      ...(extraProviders as never[]),
    ],
  });
  const translate = TestBed.inject(TranslateService);
  translate.use(lang);
  return translate;
}

function hrefOf(root: HTMLElement, selector: string): string | null {
  return root.querySelector<HTMLAnchorElement>(selector)?.getAttribute('href') ?? null;
}

describe('Wallet links keep the language (BUG-4132)', () => {
  describe('wallet page → approvals queue', () => {
    function render(lang: string) {
      const translate = setup(lang, [{
        provide: ActivatedRoute,
        useValue: { paramMap: new BehaviorSubject(convertToParamMap({ id: ACCOUNT_ID })) },
      }]);
      const fixture = TestBed.createComponent(WalletComponent);
      fixture.detectChanges();
      return { fixture, translate };
    }

    it('links to /ar/d3/wallet-approvals on the Arabic page', () => {
      const { fixture } = render('ar');
      expect(hrefOf(fixture.nativeElement, 'a.pending-link')).toBe('/ar/d3/wallet-approvals');
    });

    it('links to /en/d3/wallet-approvals on the English page', () => {
      const { fixture } = render('en');
      expect(hrefOf(fixture.nativeElement, 'a.pending-link')).toBe('/en/d3/wallet-approvals');
    });

    it('follows a language switch without reloading the page', () => {
      const { fixture, translate } = render('ar');
      translate.use('en');
      fixture.detectChanges();
      expect(hrefOf(fixture.nativeElement, 'a.pending-link')).toBe('/en/d3/wallet-approvals');
    });
  });

  describe('approvals queue → merchant wallet', () => {
    function render(lang: string) {
      const translate = setup(lang);
      const fixture = TestBed.createComponent(WalletApprovalsComponent);
      fixture.detectChanges();
      return { fixture, translate };
    }

    it('links the merchant name to /ar/d3/wallet/:id', () => {
      const { fixture } = render('ar');
      expect(hrefOf(fixture.nativeElement, 'a.merchant-link')).toBe(`/ar/d3/wallet/${ACCOUNT_ID}`);
    });

    it('links the merchant name to /en/d3/wallet/:id, and follows a language switch', () => {
      const { fixture, translate } = render('en');
      expect(hrefOf(fixture.nativeElement, 'a.merchant-link')).toBe(`/en/d3/wallet/${ACCOUNT_ID}`);
      translate.use('ar');
      fixture.detectChanges();
      expect(hrefOf(fixture.nativeElement, 'a.merchant-link')).toBe(`/ar/d3/wallet/${ACCOUNT_ID}`);
    });
  });
});

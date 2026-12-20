import { ComponentFixture, TestBed } from '@angular/core/testing';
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
import { LoginService } from '../../services/login/login.service';
import { AccountService } from '../../services/account.service';
import { PageTitleOverrideService } from '../../services/page-title-override.service';

/**
 * BUG-4132 retest: on a 390px phone the pending request row on the wallet page squeezed the
 * category + reason next to the date — the category ran over the date and the reason had zero
 * width. The row must wrap instead, at every width, and keep one line on a wide screen.
 * Measured in the real browser layout (Karma's Chrome), inside a box as wide as the page body.
 */
const ACCOUNT_ID = 'e8fac444-6936-4d5d-ae28-08bb2681409b';

const pending: WalletPendingAdjustment = {
  id: 'p1',
  accountId: ACCOUNT_ID,
  amount: 250,
  category: 'Compensation',
  reason: 'تعويض عن إلغاء الحجز بسبب عطل في الوحدة',
  // A short name, like the retest's «By QA»: the date line is then narrow enough to share the
  // first line, which is exactly when the old `flex: 1` squeezed the category and reason.
  requestedByAdminName: 'QA',
  attachments: [{ fileName: 'fine.pdf', url: 'https://cdn/x/fine.pdf?sig=1', contentType: 'application/pdf', size: 2048 }],
  createdAt: '2026-12-17T08:50:00',
};

function render(lang: string, width: number): ComponentFixture<WalletComponent> {
  TestBed.configureTestingModule({
    imports: [TranslateModule.forRoot(), TablerIconsModule.pick({})],
    providers: [
      provideRouter([]),
      provideNoopAnimations(),
      {
        provide: WalletService,
        useValue: {
          getCategories: () => of([]),
          getPendingAdjustments: () => of([pending]),
          getBalance: () => of({ balance: 350, currencyCode: 'SAR' }),
          getLedger: () => of([]),
        },
      },
      { provide: ToastrService, useValue: { success: () => {}, error: () => {} } },
      { provide: LoginService, useValue: { permissions: signal(['Wallet.View', 'Wallet.Adjust']) } },
      { provide: AccountService, useValue: { getAccountById: () => of(null) } },
      { provide: PageTitleOverrideService, useValue: { set: () => {}, clear: () => {} } },
      { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ id: ACCOUNT_ID })) } },
    ],
  });
  const translate = TestBed.inject(TranslateService);
  // The real word, not the key — the key is much wider and would hide the bug.
  translate.setTranslation(lang, { d3: { wallet: { table: { by: lang === 'en' ? 'By' : 'بواسطة' } } } });
  translate.use(lang);
  const fixture = TestBed.createComponent(WalletComponent);
  const host = fixture.nativeElement as HTMLElement;
  host.style.display = 'block';
  host.style.width = `${width}px`;
  document.body.appendChild(host);
  fixture.detectChanges();
  return fixture;
}

function rect(root: HTMLElement, selector: string): DOMRect {
  const el = root.querySelector<HTMLElement>(selector);
  expect(el).withContext(selector).not.toBeNull();
  return el!.getBoundingClientRect();
}

function overlaps(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
}

// Page-body widths: phones from 360 to 430, then 768 tablet and 1440 desktop (minus the sidebar).
const WIDTHS = [320, 340, 358, 380, 400, 728, 1100];

describe('Wallet page — pending request row layout (BUG-4132)', () => {
  afterEach(() => {
    document.querySelectorAll('app-wallet, [ng-version]').forEach(el => el.parentElement === document.body && el.remove());
  });

  for (const lang of ['ar', 'en']) {
    for (const width of WIDTHS) {
      it(`${lang} at ${width}px: nothing overlaps and the reason is visible`, () => {
        const root = render(lang, width).nativeElement as HTMLElement;
        const category = rect(root, '.pending-category');
        const reason = rect(root, '.pending-reason');
        const by = rect(root, '.pending-by');
        const amount = rect(root, '.pending-amount');
        const item = rect(root, '.pending-item');

        expect(overlaps(category, by)).withContext('category over the date').toBeFalse();
        expect(overlaps(reason, by)).withContext('reason over the date').toBeFalse();
        expect(overlaps(category, amount)).withContext('category over the amount').toBeFalse();
        expect(reason.width).withContext('reason width').toBeGreaterThan(40);
        // Nothing sticks out of the row.
        expect(category.left).toBeGreaterThanOrEqual(item.left - 1);
        expect(category.right).toBeLessThanOrEqual(item.right + 1);
      });
    }

    it(`${lang} on a wide screen keeps amount, category and date on one line (unchanged look)`, () => {
      const root = render(lang, 1100).nativeElement as HTMLElement;
      const amount = rect(root, '.pending-amount');
      const category = rect(root, '.pending-category');
      const by = rect(root, '.pending-by');
      const mid = (r: DOMRect) => r.top + r.height / 2;
      expect(Math.abs(mid(category) - mid(amount))).toBeLessThan(12);
      expect(Math.abs(mid(by) - mid(amount))).toBeLessThan(12);
    });
  }
});

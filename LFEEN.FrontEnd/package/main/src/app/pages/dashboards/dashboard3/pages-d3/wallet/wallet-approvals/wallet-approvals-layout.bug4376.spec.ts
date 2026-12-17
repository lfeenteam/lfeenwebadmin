import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { TablerIconsModule } from 'angular-tabler-icons';
import { of } from 'rxjs';

import { WalletPendingAdjustment } from '../interfaces/wallet.model';
import { WalletService } from '../services/wallet.service';
import { WalletApprovalsComponent } from './wallet-approvals.component';

/**
 * BUG-4376: on 768–1024 the «Pending approval» table squeezed its columns (fixed layout, 14% / 15%)
 * while the global `.table-responsive td { white-space: nowrap }` kept the date
 * («17 ديسمبر 2026 | 10:30 ص», 166px in a 101px cell) and the merchant name (146px in 108px) on
 * one line, so they ran over the merchant and the amount. Each must stay inside its own column.
 * Measured in the real browser layout (Karma's Chrome), inside a box as wide as the page body.
 */
const ACCOUNT_ID = 'e8fac444-6936-4d5d-ae28-08bb2681409b';

// The same shape as the mock in the report.
const pending: WalletPendingAdjustment = {
  id: 'p1',
  accountId: ACCOUNT_ID,
  amount: -50.2,
  category: 'Penalty',
  reason: 'كسور',
  merchantNameAr: 'شركة الاختبار للضيافة',
  merchantNameEn: 'Test Hospitality Company LLC',
  requestedByAdminName: 'أحمد علي',
  currentBalance: 100.1,
  balanceAfter: 49.9,
  attachments: [],
  createdAt: '2026-12-17T10:30:00',
};

/**
 * The test build loads only src/styles.scss, not src/assets/scss/style.scss, so the two global
 * rules behind the bug are added here exactly as the app has them (_container.scss and the
 * `p-24` spacing helper) — without them the bug would not show at all.
 */
const GLOBAL_TABLE_RULES = `
  .table-responsive { overflow-x: auto; }
  .table-responsive td { white-space: nowrap; padding: 16px; }
  .p-24 { padding: 24px !important; }
`;

let globalStyle: HTMLStyleElement | null = null;

function render(lang: string, width: number): ComponentFixture<WalletApprovalsComponent> {
  TestBed.configureTestingModule({
    imports: [TranslateModule.forRoot(), TablerIconsModule.pick({})],
    providers: [
      provideRouter([]),
      provideNoopAnimations(),
      { provide: WalletService, useValue: { getCategories: () => of([]), getPendingAdjustments: () => of([pending]) } },
      { provide: ToastrService, useValue: { success: () => {}, error: () => {} } },
    ],
  });
  const translate = TestBed.inject(TranslateService);
  // The real word, not the key — the key would change the widths being measured.
  translate.setTranslation(lang, { d3: { wallet: { table: { by: lang === 'en' ? 'By' : 'بواسطة' } } } });
  translate.use(lang);
  const fixture = TestBed.createComponent(WalletApprovalsComponent);
  const host = fixture.nativeElement as HTMLElement;
  host.style.display = 'block';
  host.style.width = `${width}px`;
  document.body.appendChild(host);
  fixture.detectChanges();
  return fixture;
}

function cell(root: HTMLElement, column: number): HTMLTableCellElement {
  const td = root.querySelector<HTMLTableCellElement>(`tr.approval-row td:nth-child(${column})`);
  expect(td).withContext(`column ${column}`).not.toBeNull();
  return td!;
}

function rect(root: HTMLElement, selector: string): DOMRect {
  const el = root.querySelector<HTMLElement>(selector);
  expect(el).withContext(selector).not.toBeNull();
  return el!.getBoundingClientRect();
}

function overlaps(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
}

/** Every child of the cell is drawn inside the cell, and the cell has nothing to scroll. */
function expectInside(td: HTMLTableCellElement, what: string): void {
  const box = td.getBoundingClientRect();
  td.querySelectorAll<HTMLElement>(':scope > *').forEach(child => {
    if (getComputedStyle(child).display === 'none') return;
    const r = child.getBoundingClientRect();
    expect(r.left).withContext(`${what}: .${child.className} left`).toBeGreaterThanOrEqual(box.left - 1);
    expect(r.right).withContext(`${what}: .${child.className} right`).toBeLessThanOrEqual(box.right + 1);
  });
  expect(td.scrollWidth).withContext(`${what}: scrollWidth`).toBeLessThanOrEqual(td.clientWidth + 1);
}

// Page-body widths: 768 (no sidebar), 1024 with and without the sidebar, 1440 with the sidebar.
const NARROW_WIDTHS = [720, 760, 980, 1100];

describe('Wallet approvals — date and merchant stay in their columns (BUG-4376)', () => {
  beforeAll(() => {
    globalStyle = document.createElement('style');
    globalStyle.textContent = GLOBAL_TABLE_RULES;
    document.head.appendChild(globalStyle);
  });

  afterAll(() => globalStyle?.remove());

  afterEach(() => {
    document.querySelectorAll('app-wallet-approvals, [ng-version]').forEach(el => el.parentElement === document.body && el.remove());
  });

  for (const lang of ['ar', 'en']) {
    for (const width of NARROW_WIDTHS) {
      it(`${lang} at ${width}px: the date and the merchant don't run over their neighbours`, () => {
        const root = render(lang, width).nativeElement as HTMLElement;

        expectInside(cell(root, 1), 'date cell');
        expectInside(cell(root, 2), 'merchant cell');

        const date = rect(root, '.entry-date');
        const merchant = rect(root, '.merchant-link');
        const amount = rect(root, '.amount-value');
        expect(overlaps(date, merchant)).withContext('date over the merchant').toBeFalse();
        expect(overlaps(merchant, amount)).withContext('merchant over the amount').toBeFalse();

        // The room the amount gets is taken from the actions column: both stay intact.
        expectInside(cell(root, 3), 'amount cell');
        expectInside(cell(root, 7), 'actions cell');
      });
    }

    it(`${lang}: the amount keeps its sign, number and currency on one line`, () => {
      const root = render(lang, 720).nativeElement as HTMLElement;
      const amount = root.querySelector<HTMLElement>('.amount-value')!;
      expect(getComputedStyle(amount).whiteSpace).toBe('nowrap');
      expectInside(cell(root, 3), 'amount cell');
    });

    it(`${lang} on a wide table keeps the 24px cell padding (unchanged look)`, () => {
      const root = render(lang, 1600).nativeElement as HTMLElement;
      const td = cell(root, 1);
      expect(getComputedStyle(td).paddingInlineStart).toBe('24px');
      expect(getComputedStyle(td).paddingInlineEnd).toBe('24px');
      expectInside(td, 'date cell');
      expectInside(cell(root, 2), 'merchant cell');
    });

    it(`${lang} on a narrow table uses 12px cell padding`, () => {
      const root = render(lang, 720).nativeElement as HTMLElement;
      const td = cell(root, 1);
      expect(getComputedStyle(td).paddingInlineStart).toBe('12px');
      expect(getComputedStyle(td).paddingInlineEnd).toBe('12px');
      // The vertical padding is the helper's 24px, as before.
      expect(getComputedStyle(td).paddingTop).toBe('24px');
    });
  }
});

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

/** The line tops (rounded) that the characters [start, end) of the date text are drawn on. */
function lineTops(dateEl: HTMLElement, start: number, end: number): number[] {
  const range = document.createRange();
  range.setStart(dateEl.firstChild!, start);
  range.setEnd(dateEl.firstChild!, end);
  return [...new Set(Array.from(range.getClientRects()).filter(r => r.width > 0).map(r => Math.round(r.top)))];
}

/**
 * BUG-4377: since BUG-4376 the date cell wraps, and at 1280–1440 the narrowest break point left
 * was the space before «م», so «م» fell alone under «17 ديسمبر 2026 | 10:30». The time and its
 * ص/م must stay together, and the only break is after «|» (date line, then time line).
 */
describe('Wallet approvals — the request time keeps «ص/م» with the hour (BUG-4377)', () => {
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
    it(`${lang}: no breakable space inside «2026 |» or the time`, () => {
      const fixture = render(lang, 1280);
      const text = fixture.componentInstance.formatDate(new Date('2026-12-17T15:50:00'));
      expect(text).toMatch(/^17 \S+ 2026\u00A0\| 03:50\u00A0\S+$/);
      expect(text.endsWith(lang === 'en' ? 'PM' : 'م')).toBeTrue();
      // Only the date words and the one after «|» may break.
      expect(text.split(' ').length).toBe(4);
    });

    for (const width of [720, 760, 980, 1100, 1180, 1280, 1366, 1440, 1600, 1920]) {
      it(`${lang} at ${width}px: the time and its AM/PM are on one line, «|» stays with the year`, () => {
        const root = render(lang, width).nativeElement as HTMLElement;
        const dateEl = root.querySelector<HTMLElement>('.entry-date')!;
        const text = dateEl.textContent!;
        const bar = text.indexOf('|');
        const time = bar + 2; // «| » then the time

        expect(lineTops(dateEl, time, text.length).length).withContext(`time «${text.slice(time)}» split over lines`).toBe(1);
        expect(lineTops(dateEl, bar - 4, bar + 1).length).withContext('«2026 |» split over lines').toBe(1);
        // The date cell still stays inside its column (BUG-4376).
        expectInside(cell(root, 1), 'date cell');
      });
    }
  }

  // The exact width where the reported wrap starts depends on the font (Cairo on test, a fallback
  // in headless Chrome), so look for the widths where the date really wraps. When the date part
  // fits on one line (1280–1440 on test), the time must be the whole second line. In a very
  // narrow column the date words themselves may wrap («17 ديسمبر» / «2026 | 10:30 ص») — fine,
  // as long as the time stays whole (checked above).
  it('ar: when the date wraps, it breaks right after «|» (date line, then time line)', () => {
    let wrapped = 0;
    for (let width = 700; width <= 1600; width += 20) {
      const root = render('ar', width).nativeElement as HTMLElement;
      const dateEl = root.querySelector<HTMLElement>('.entry-date')!;
      const text = dateEl.textContent!;
      const bar = text.indexOf('|');
      const dateLine = lineTops(dateEl, 0, bar + 1);
      const timeLine = lineTops(dateEl, bar + 2, text.length);
      root.remove();
      TestBed.resetTestingModule();

      if (dateLine.length !== 1 || timeLine[0] === dateLine[0]) continue; // one line, or date words wrap
      wrapped++;
      expect(timeLine.length).withContext(`${width}px: time on one line`).toBe(1);
      expect(timeLine[0]).withContext(`${width}px: the time starts a new line`).toBeGreaterThan(dateLine[dateLine.length - 1]);
    }
    expect(wrapped).withContext('at least one width wraps the date').toBeGreaterThan(0);
  });
});

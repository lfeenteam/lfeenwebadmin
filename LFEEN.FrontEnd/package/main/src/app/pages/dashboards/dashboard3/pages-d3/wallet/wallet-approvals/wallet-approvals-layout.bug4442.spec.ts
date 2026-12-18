import { ComponentFixture, TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { TablerIconsModule } from 'angular-tabler-icons';
import { of } from 'rxjs';

import { WalletCategory, WalletPendingAdjustment } from '../interfaces/wallet.model';
import { WalletService } from '../services/wallet.service';
import { WalletApprovalsComponent } from './wallet-approvals.component';

/**
 * BUG-4442: on 768–1024 the balance numbers (with the riyal icon), the amount and the category
 * («Compensation») were wider than their columns in the fixed-layout table, so they ran over the
 * next column (the riyal icon of the balance over «Penalty», «Compensation» into the reason).
 * Same data as the report. Measured in the real browser layout (Karma's Chrome).
 */
const ACCOUNT_ID = 'e8fac444-6936-4d5d-ae28-08bb2681409b';

const pending: WalletPendingAdjustment[] = [
  {
    id: 'p1',
    accountId: ACCOUNT_ID,
    amount: -1250.75,
    category: 'Penalty',
    reason: 'غرامة',
    merchantNameAr: 'شركة الاختبار للضيافة والفنادق',
    merchantNameEn: 'Test Hospitality & Hotels Co',
    requestedByAdminName: 'أحمد علي',
    currentBalance: 10000.5,
    balanceAfter: 8749.75,
    attachments: [],
    createdAt: '2026-12-17T10:30:00',
  },
  {
    id: 'p2',
    accountId: ACCOUNT_ID,
    amount: 200000,
    category: 'Compensation',
    reason: 'تعويض عن إلغاء الحجز بسبب عطل في الوحدة',
    merchantNameAr: 'مؤسسة الريان للشقق المخدومة',
    merchantNameEn: 'Al Rayan Serviced Apartments Est',
    requestedByAdminName: 'Super Admin',
    currentBalance: 150.75,
    balanceAfter: 200150.75,
    attachments: [],
    createdAt: '2026-12-17T11:00:00',
  },
];

const categories = [
  { value: 'Penalty', nameAr: 'غرامة', nameEn: 'Penalty' },
  { value: 'Compensation', nameAr: 'تعويض', nameEn: 'Compensation' },
] as unknown as WalletCategory[];

/** The two global rules behind the bug, as in _container.scss and the `p-24` helper (see BUG-4376 spec). */
const GLOBAL_TABLE_RULES = `
  .table-responsive { overflow-x: auto; }
  .table-responsive td { white-space: nowrap; padding: 16px; }
  .p-24 { padding: 24px !important; }
`;

const TRANSLATIONS: Record<string, object> = {
  en: { d3: { wallet: { table: { by: 'By' }, approvals: {
    currentBalance: 'Current balance', balanceAfter: 'After approval', approve: 'Approve', reject: 'Reject',
  } } } },
  ar: { d3: { wallet: { table: { by: 'بواسطة' }, approvals: {
    currentBalance: 'الرصيد الحالي', balanceAfter: 'بعد التنفيذ', approve: 'موافقة', reject: 'رفض',
  } } } },
};

let globalStyle: HTMLStyleElement | null = null;

async function render(lang: string, width: number): Promise<HTMLElement> {
  TestBed.configureTestingModule({
    imports: [TranslateModule.forRoot(), TablerIconsModule.pick({})],
    providers: [
      provideRouter([]),
      provideNoopAnimations(),
      { provide: WalletService, useValue: { getCategories: () => of(categories), getPendingAdjustments: () => of(pending) } },
      { provide: ToastrService, useValue: { success: () => {}, error: () => {} } },
    ],
  });
  const translate = TestBed.inject(TranslateService);
  // The real words, not the keys — the keys would change the widths being measured.
  translate.setTranslation(lang, TRANSLATIONS[lang]);
  translate.use(lang);
  const fixture: ComponentFixture<WalletApprovalsComponent> = TestBed.createComponent(WalletApprovalsComponent);
  const host = fixture.nativeElement as HTMLElement;
  host.style.display = 'block';
  host.style.width = `${width}px`;
  document.body.appendChild(host);
  fixture.detectChanges();
  // The riyal icon has a fixed CSS size, but wait for it anyway so nothing moves after measuring.
  await Promise.all(Array.from(host.querySelectorAll('img')).map(img => img.decode().catch(() => undefined)));
  return host;
}

function cells(root: HTMLElement, column: number): HTMLTableCellElement[] {
  const tds = Array.from(root.querySelectorAll<HTMLTableCellElement>(`tr.approval-row td:nth-child(${column})`));
  expect(tds.length).withContext(`column ${column}`).toBe(pending.length);
  return tds;
}

/** Everything drawn in the cell (the icons included, at any depth) stays inside the cell. */
function expectAllInside(td: HTMLTableCellElement, what: string): void {
  const box = td.getBoundingClientRect();
  td.querySelectorAll<HTMLElement>('*').forEach(el => {
    if (getComputedStyle(el).display === 'none') return;
    const r = el.getBoundingClientRect();
    if (!r.width) return;
    const name = `${what}: <${el.tagName.toLowerCase()} class="${el.getAttribute('class') ?? ''}">`;
    expect(r.left).withContext(`${name} left`).toBeGreaterThanOrEqual(box.left - 1);
    expect(r.right).withContext(`${name} right`).toBeLessThanOrEqual(box.right + 1);
  });
  expect(td.scrollWidth).withContext(`${what}: scrollWidth`).toBeLessThanOrEqual(td.clientWidth + 1);
}

/**
 * The lines of the element's own text, one {top, bottom} per line. In RTL a number like «−1,250.75»
 * is several bidi runs (several rects) on the same line, so the rects are grouped by their top.
 */
function textLines(el: HTMLElement): { top: number; bottom: number }[] {
  const node = Array.from(el.childNodes).find(n => n.nodeType === Node.TEXT_NODE && n.textContent?.trim());
  if (!node) return [];
  const range = document.createRange();
  range.selectNodeContents(node);
  const lines: { top: number; bottom: number }[] = [];
  Array.from(range.getClientRects()).filter(r => r.width > 0).forEach(r => {
    const line = lines.find(l => Math.abs(l.top - r.top) < 2);
    if (line) line.bottom = Math.max(line.bottom, r.bottom);
    else lines.push({ top: r.top, bottom: r.bottom });
  });
  return lines;
}

/** The element's text on one line, in its own computed font. */
function naturalWidth(el: HTMLElement): number {
  const probe = document.createElement('span');
  probe.style.font = getComputedStyle(el).font;
  probe.style.whiteSpace = 'nowrap';
  probe.style.position = 'absolute';
  probe.textContent = el.textContent?.trim() ?? '';
  document.body.appendChild(probe);
  const width = probe.getBoundingClientRect().width;
  probe.remove();
  return width;
}

function overlaps(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
}

// Page-body widths: 1024 with the sidebar (704), 768 (720), 1024 without the sidebar, 1440 with it.
const NARROW_WIDTHS = [704, 720, 760, 980, 1100];

describe('Wallet approvals — amount, balance and category stay in their columns (BUG-4442)', () => {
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
      it(`${lang} at ${width}px: amount, balance, category and reason don't run over their neighbours`, async () => {
        const root = await render(lang, width);

        for (const column of [1, 2, 3, 4, 5, 6, 7]) {
          cells(root, column).forEach((td, i) => expectAllInside(td, `row ${i + 1} column ${column}`));
        }

        root.querySelectorAll<HTMLElement>('tr.approval-row').forEach((tr, i) => {
          const category = tr.querySelector<HTMLElement>('.entry-category')!.getBoundingClientRect();
          const reason = tr.querySelector<HTMLElement>('.entry-description')!.getBoundingClientRect();
          tr.querySelectorAll<HTMLElement>('td:nth-child(4) .balance-value').forEach(value => {
            expect(overlaps(value.getBoundingClientRect(), category)).withContext(`row ${i + 1}: balance over the category`).toBeFalse();
          });
          expect(overlaps(category, reason)).withContext(`row ${i + 1}: category over the reason`).toBeFalse();
        });
      });
    }

    it(`${lang} at 704px: each number stays whole and on one line with its riyal icon`, async () => {
      const root = await render(lang, 704);
      root.querySelectorAll<HTMLElement>('.amount-value, .balance-value').forEach(value => {
        const name = value.textContent?.trim();
        expect(getComputedStyle(value).whiteSpace).toBe('nowrap');
        const text = textLines(value);
        expect(text.length).withContext(`${name}: lines of the number`).toBe(1);
        // The icon is on the number's line (the wrap fallback is only for numbers in the millions).
        const icon = value.querySelector('img')!.getBoundingClientRect();
        const iconMiddle = icon.top + icon.height / 2;
        expect(iconMiddle).withContext(`${name}: icon on the number's line`).toBeGreaterThan(text[0].top);
        expect(iconMiddle).withContext(`${name}: icon on the number's line`).toBeLessThan(text[0].bottom);
      });
      // A category that fits its column is not broken mid-word. Compared with its own width in the
      // font actually used: Karma has no Cairo, and the fallback is wider (in Cairo, measured while
      // fixing this, «Compensation» is ~73px in a 78px column, so it stays whole in the app).
      root.querySelectorAll<HTMLElement>('.entry-category').forEach(category => {
        const td = category.closest('td')!;
        const tdStyle = getComputedStyle(td);
        const room = td.clientWidth - parseFloat(tdStyle.paddingLeft) - parseFloat(tdStyle.paddingRight);
        if (naturalWidth(category) <= room) {
          expect(textLines(category).length).withContext(`${category.textContent?.trim()}: lines`).toBe(1);
        }
      });
    });

    it(`${lang} on a narrow table: the balance label sits above its value, the reason gets up to three lines`, async () => {
      const root = await render(lang, 720);
      const line = root.querySelector<HTMLElement>('.balance-line')!;
      expect(getComputedStyle(line).flexDirection).toBe('column');
      const label = line.querySelector<HTMLElement>('.balance-label')!.getBoundingClientRect();
      const value = line.querySelector<HTMLElement>('.balance-value')!.getBoundingClientRect();
      expect(value.top).withContext('value under its label').toBeGreaterThanOrEqual(label.bottom - 1);
      expect(getComputedStyle(root.querySelector<HTMLElement>('.amount-value')!).fontSize).toBe('13px');
      // Measured, not just the declared clamp: a later base rule (`display: block; nowrap`)
      // once silently kept it on one line.
      const [short, long] = Array.from(root.querySelectorAll<HTMLElement>('.entry-description'));
      const oneLine = short.getBoundingClientRect().height;
      const clamped = long.getBoundingClientRect().height;
      expect(clamped).withContext('long reason on more than one line').toBeGreaterThan(oneLine * 1.5);
      expect(clamped).withContext('long reason at most three lines').toBeLessThanOrEqual(oneLine * 3 + 1);
      expect(long.scrollHeight).withContext('the rest is cut (ellipsis)').toBeGreaterThan(long.clientHeight);
      // The full reason stays in the tooltip.
      expect(long.title).toBe(pending[1].reason as string);
    });

    it(`${lang} on a wide table keeps the old look: label and value side by side, one-line reason`, async () => {
      const root = await render(lang, 1600);
      const line = root.querySelector<HTMLElement>('.balance-line')!;
      expect(getComputedStyle(line).flexDirection).toBe('row');
      const label = line.querySelector<HTMLElement>('.balance-label')!.getBoundingClientRect();
      const value = line.querySelector<HTMLElement>('.balance-value')!.getBoundingClientRect();
      expect(Math.abs(label.top + label.height / 2 - (value.top + value.height / 2))).toBeLessThan(4);
      expect(getComputedStyle(root.querySelector<HTMLElement>('.entry-description')!).whiteSpace).toBe('nowrap');
      expect(getComputedStyle(root.querySelector<HTMLElement>('.entry-description')!).display).toBe('block');
      expect(getComputedStyle(root.querySelector<HTMLElement>('.amount-value')!).fontSize).toBe('14px');
      expect(getComputedStyle(cells(root, 1)[0]).paddingInlineStart).toBe('24px');
      for (const column of [1, 2, 3, 4, 5, 6, 7]) {
        cells(root, column).forEach((td, i) => expectAllInside(td, `row ${i + 1} column ${column}`));
      }
    });
  }
});

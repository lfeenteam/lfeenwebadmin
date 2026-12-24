import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { TablerIconsModule } from 'angular-tabler-icons';
import { BehaviorSubject, of } from 'rxjs';

import { WalletLedgerEntry } from './interfaces/wallet.model';
import { WalletService } from './services/wallet.service';
import { WalletComponent } from './wallet.component';
import { LoginService } from '../../services/login/login.service';
import { AccountService } from '../../services/account.service';
import { PageTitleOverrideService } from '../../services/page-title-override.service';

/**
 * BUG-4646: on 768–1440 the description column of the merchant wallet table is ~84–106px of
 * text and the description was one nowrap line with an ellipsis, so both subscription payments
 * read «Subscription: SMS Gat…» — the 500 / 10 messages that tell them apart were hidden (full
 * text only in a mouse-only tooltip). It must wrap in the table view so the whole text shows,
 * while a long free-text admin reason is still capped (six lines, full text in `title`).
 * Same data as the report. Measured in Karma's Chrome.
 */
const ACCOUNT_ID = 'e8fac444-6936-4d5d-ae28-08bb2681409b';

const LONG_REASON = 'تعديل يدوي بسبب مراجعة الحسابات الشهرية '.repeat(12).trim();

function entry(id: string, patch: Partial<WalletLedgerEntry>): WalletLedgerEntry {
  return {
    id,
    type: 'SubscriptionPayment',
    direction: 'Debit',
    amount: 60,
    balanceBeforeOperation: 410,
    balanceAfterOperation: 350,
    description: null,
    category: null,
    categoryNameAr: null,
    categoryNameEn: null,
    attachments: [],
    createdBy: null,
    createdAtUtc: '2026-11-07T10:05:00Z',
    updatedBy: null,
    updatedAtUtc: null,
    ...patch,
  };
}

const DESCRIPTIONS: Record<string, { sms500: string; sms10: string }> = {
  en: { sms500: 'Subscription: SMS Gateway (500 messages)', sms10: 'Subscription: SMS Gateway (10 messages)' },
  ar: { sms500: 'اشتراك: الرسائل النصية SMS (500 رسالة)', sms10: 'اشتراك: الرسائل النصية SMS (10 رسائل)' },
};

function ledger(lang: string): WalletLedgerEntry[] {
  const d = DESCRIPTIONS[lang];
  return [
    entry('sms500', { description: d.sms500, createdAtUtc: '2026-11-07T10:05:00Z' }),
    entry('short', {
      type: 'AdminAdjustment', direction: 'Credit', amount: 300, description: 'jdsj',
      category: 'Other' as WalletLedgerEntry['category'], categoryNameAr: 'أخرى', categoryNameEn: 'Other',
      createdBy: 'Super Admin', createdAtUtc: '2026-11-07T10:04:00Z',
    }),
    entry('sms10', { description: d.sms10, createdAtUtc: '2026-11-01T06:02:00Z' }),
    entry('long', {
      type: 'AdminAdjustment', direction: 'Credit', amount: 200, description: LONG_REASON,
      category: 'Correction' as WalletLedgerEntry['category'], categoryNameAr: 'تصحيح', categoryNameEn: 'Correction',
      createdBy: 'Super Admin', createdAtUtc: '2026-10-29T04:38:00Z',
    }),
  ];
}

/** The global rules the table lives under (as in _container.scss and the `p-24` helper). */
const GLOBAL_TABLE_RULES = `
  .table-responsive { overflow-x: auto; }
  .table-responsive td { white-space: nowrap; padding: 16px; }
  .p-24 { padding: 24px !important; }
`;

let globalStyle: HTMLStyleElement | null = null;

function render(lang: string, width: number): HTMLElement {
  TestBed.configureTestingModule({
    imports: [TranslateModule.forRoot(), TablerIconsModule.pick({})],
    providers: [
      provideRouter([]),
      provideNoopAnimations(),
      {
        provide: WalletService,
        useValue: {
          getCategories: () => of([]),
          getPendingAdjustments: () => of([]),
          getBalance: () => of({ balance: 350, currencyCode: 'SAR' }),
          getLedger: () => of(ledger(lang)),
        },
      },
      { provide: ToastrService, useValue: { success: () => {}, error: () => {} } },
      { provide: LoginService, useValue: { permissions: signal(['Wallet.View']) } },
      { provide: AccountService, useValue: { getAccountById: () => of(null) } },
      { provide: PageTitleOverrideService, useValue: { set: () => {}, clear: () => {} } },
      { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ id: ACCOUNT_ID })) } },
    ],
  });
  const translate = TestBed.inject(TranslateService);
  translate.setTranslation(lang, { d3: { wallet: { table: { by: lang === 'en' ? 'By' : 'بواسطة' } } } });
  translate.use(lang);
  const fixture: ComponentFixture<WalletComponent> = TestBed.createComponent(WalletComponent);
  const host = fixture.nativeElement as HTMLElement;
  host.style.display = 'block';
  host.style.width = `${width}px`;
  host.dir = lang === 'ar' ? 'rtl' : 'ltr';
  document.body.appendChild(host);
  fixture.detectChanges();
  return host;
}

function description(root: HTMLElement, text: string): HTMLElement {
  const el = Array.from(root.querySelectorAll<HTMLElement>('.entry-description')).find(e => e.title === text);
  expect(el).withContext(`description «${text}»`).toBeDefined();
  return el!;
}

function lineHeight(el: HTMLElement): number {
  return parseFloat(getComputedStyle(el).lineHeight);
}

function overlaps(a: DOMRect, b: DOMRect): boolean {
  return a.left < b.right - 1 && b.left < a.right - 1 && a.top < b.bottom - 1 && b.top < a.bottom - 1;
}

// Page-body widths: 768 (720), 1024 with the sidebar (704), 1024 without it (980),
// 1440 with the sidebar (1100), 1600 (1260) and 1920 (1580).
const TABLE_WIDTHS = [704, 720, 980, 1100, 1260, 1580];

describe('Wallet page — the description shows in full in the table (BUG-4646)', () => {
  // The page switches table ↔ cards on viewport media queries (not the host width), so these
  // table-view checks need Karma's window in the table range (it is a desktop window by default).
  beforeEach(() => {
    if (!window.matchMedia('(min-width: 577px)').matches) pending('Karma window is in the card-view range');
  });

  beforeAll(() => {
    globalStyle = document.createElement('style');
    globalStyle.textContent = GLOBAL_TABLE_RULES;
    document.head.appendChild(globalStyle);
  });

  afterAll(() => globalStyle?.remove());

  afterEach(() => {
    document.querySelectorAll('app-wallet, [ng-version]').forEach(el => el.parentElement === document.body && el.remove());
  });

  for (const lang of ['ar', 'en']) {
    const d = DESCRIPTIONS[lang];

    for (const width of TABLE_WIDTHS) {
      it(`${lang} at ${width}px: both subscription descriptions are whole and stay in their column`, () => {
        const root = render(lang, width);

        for (const text of [d.sms500, d.sms10]) {
          const el = description(root, text);
          expect(el.textContent?.trim()).toBe(text);
          // Nothing hidden: no ellipsis, no clamped line.
          expect(el.scrollHeight).withContext(`${text}: clamped`).toBeLessThanOrEqual(el.clientHeight + 1);
          expect(el.scrollWidth).withContext(`${text}: cut sideways`).toBeLessThanOrEqual(el.clientWidth + 1);

          // Inside its own cell, and clear of the type pill / category next to it.
          const td = el.closest('td')!;
          const box = td.getBoundingClientRect();
          const r = el.getBoundingClientRect();
          expect(r.left).toBeGreaterThanOrEqual(box.left - 1);
          expect(r.right).toBeLessThanOrEqual(box.right + 1);
          expect(r.bottom).toBeLessThanOrEqual(box.bottom + 1);
          const tr = td.closest('tr')!;
          const type = tr.querySelector<HTMLElement>('.entry-type')!.getBoundingClientRect();
          const category = tr.querySelector<HTMLElement>('.entry-category')!.getBoundingClientRect();
          expect(overlaps(r, type)).withContext('description over the type').toBeFalse();
          expect(overlaps(r, category)).withContext('description over the category').toBeFalse();
        }

        // The short description stays a single line (no needless height).
        const short = description(root, 'jdsj');
        expect(short.getBoundingClientRect().height).toBeLessThanOrEqual(lineHeight(short) + 1);
      });
    }

    it(`${lang} at 720px: the long description wraps onto more lines instead of an ellipsis`, () => {
      const root = render(lang, 720);
      const el = description(root, d.sms500);
      expect(getComputedStyle(el).whiteSpace).toBe('normal');
      expect(el.getBoundingClientRect().height).withContext('wrapped').toBeGreaterThan(lineHeight(el) * 1.5);
    });

    it(`${lang} at 720px: a long admin reason is capped at six lines, the full text in the tooltip`, () => {
      const root = render(lang, 720);
      const el = description(root, LONG_REASON);
      expect(el.getBoundingClientRect().height).toBeLessThanOrEqual(lineHeight(el) * 6 + 1);
      expect(el.scrollHeight).withContext('the rest is cut').toBeGreaterThan(el.clientHeight);
      expect(el.title).toBe(LONG_REASON);
    });
  }
});

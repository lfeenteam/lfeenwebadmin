import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';

import { WalletPendingAdjustment } from './wallet.model';
import {
  formatFileSize,
  pendingAttachmentCount,
  pendingAttachments,
  pendingBalance,
  pendingMerchantName,
  shortAccountId,
} from './pending-adjustment.util';
import { WalletService } from '../services/wallet.service';
import { environment } from 'src/environments/environment';

/**
 * BUG-4132: the reviewer approved blind — two merchants both showed as «e8fac444…», the files
 * were only a count, and a −4,500 debit on a 350 balance was found out only after «Approve».
 */
const row = (over: Partial<WalletPendingAdjustment> = {}): WalletPendingAdjustment => ({
  id: 'p1',
  accountId: 'e8fac444-6936-4d5d-ae28-08bb2681409b',
  amount: -4500,
  ...over,
});

describe('Pending wallet adjustments — what the reviewer sees (BUG-4132)', () => {
  describe('merchant', () => {
    it('two merchants sharing the id prefix get their own names', () => {
      const a = row({ merchantNameAr: 'مؤسسة الأمل', merchantNameEn: 'Al Amal' });
      const b = row({ accountId: 'e8fac444-9b00-4d5d-ae28-08bb2681409c', merchantNameAr: 'شركة النور', merchantNameEn: 'Al Noor' });
      expect(pendingMerchantName(a, 'ar')).toBe('مؤسسة الأمل');
      expect(pendingMerchantName(b, 'ar')).toBe('شركة النور');
      expect(pendingMerchantName(a, 'en')).toBe('Al Amal');
    });

    it('falls back to the other language, then to nothing', () => {
      expect(pendingMerchantName(row({ merchantNameAr: 'مؤسسة الأمل', merchantNameEn: ' ' }), 'en')).toBe('مؤسسة الأمل');
      expect(pendingMerchantName(row({ merchantNameEn: 'Al Amal' }), 'ar')).toBe('Al Amal');
      expect(pendingMerchantName(row(), 'ar')).toBeNull();
    });

    it('keeps the short id for the hint / fallback', () => {
      expect(shortAccountId('e8fac444-6936-4d5d-ae28-08bb2681409b')).toBe('e8fac444…');
      expect(shortAccountId('')).toBe('');
      expect(shortAccountId(null)).toBe('');
    });
  });

  describe('balance', () => {
    it("uses the server's numbers — the report's 350 balance and −4,500 debit", () => {
      const b = pendingBalance(row({ currentBalance: 350, balanceAfter: -4150, insufficientBalance: true }));
      expect(b).toEqual({ current: 350, after: -4150, insufficient: true });
    });

    it("follows the server's flag over its own rule", () => {
      expect(pendingBalance(row({ currentBalance: 350, balanceAfter: -4150, insufficientBalance: false })).insufficient).toBeFalse();
    });

    it('applies the approve rule when the flag is missing: a debit that leaves the balance below zero', () => {
      expect(pendingBalance(row({ currentBalance: 350 }))).toEqual({ current: 350, after: -4150, insufficient: true });
      expect(pendingBalance(row({ currentBalance: 5000 })).insufficient).toBeFalse();
      expect(pendingBalance(row({ amount: 4500, currentBalance: -100 })).insufficient).toBeFalse();
      expect(pendingBalance(row({ amount: -350, currentBalance: 350 })).insufficient).toBeFalse();
    });

    it('shows nothing (and no warning) when an older API sends no balance', () => {
      expect(pendingBalance(row())).toEqual({ current: null, after: null, insufficient: false });
    });
  });

  describe('attachments', () => {
    it('returns openable links with name, type and size', () => {
      const list = pendingAttachments(row({
        attachments: [
          { fileName: 'invoice.pdf', url: 'https://cdn/x/invoice.pdf?sig=1', contentType: 'application/pdf', size: 204800 },
          { fileName: 'receipt.png', url: 'https://cdn/x/receipt.png?sig=2', contentType: 'image/png', size: 0 },
        ],
      }));
      expect(list).toEqual([
        { fileName: 'invoice.pdf', url: 'https://cdn/x/invoice.pdf?sig=1', isPdf: true, sizeText: '200 KB' },
        { fileName: 'receipt.png', url: 'https://cdn/x/receipt.png?sig=2', isPdf: false, sizeText: null },
      ]);
    });

    it('drops an attachment without a link, and keeps one without a name', () => {
      const list = pendingAttachments(row({ attachments: [{ fileName: 'a.pdf', url: ' ' }, { url: 'https://cdn/x/b' }] }));
      expect(list.length).toBe(1);
      expect(list[0].fileName).toBe('');
    });

    it('counts the links, or the older API\'s count', () => {
      expect(pendingAttachmentCount(row({ attachments: [{ url: 'u1' }, { url: 'u2' }], attachmentCount: 9 }))).toBe(2);
      expect(pendingAttachmentCount(row({ attachmentCount: 3 }))).toBe(3);
      expect(pendingAttachmentCount(row({ attachments: [] }))).toBe(0);
      expect(pendingAttachments(row({ attachmentCount: 3 }))).toEqual([]);
    });

    it('formats sizes like the wallet page', () => {
      expect(formatFileSize(1)).toBe('1 KB');
      expect(formatFileSize(1536)).toBe('2 KB');
      expect(formatFileSize(null)).toBeNull();
    });
  });
});

describe('WalletService.getPendingAdjustments (BUG-4132)', () => {
  let service: WalletService;
  let http: HttpTestingController;
  const url = `${environment.apiBaseUrl}/api/wallet/adjustments/pending`;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(WalletService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('the approvals page still asks for the whole queue', () => {
    service.getPendingAdjustments().subscribe();
    const req = http.expectOne(url);
    expect(req.request.params.keys()).toEqual([]);
    req.flush([]);
  });

  it("the wallet page asks only for its merchant's requests", () => {
    let result: WalletPendingAdjustment[] = [];
    service.getPendingAdjustments('acc-1').subscribe(r => (result = r));
    http.expectOne(`${url}?accountId=acc-1`).flush({ items: [row({ accountId: 'acc-1' })] });
    expect(result.length).toBe(1);
  });
});

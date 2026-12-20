import { TestBed } from '@angular/core/testing';
import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { LfeenPaymentsService } from '../../services/lfeen-payments.service';
import { readListState } from './lp-list/lp-list-state';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';
import { formatAppNumber } from 'src/app/utils/locale-format.util';
import {
  PayIntent, ledgerGroups, lpIntentMethod, lpMethodKey, lpMethodList, lpMethodName, lpSearchParam, lpTone, prettyJson, unbalancedGroups,
  unwrapPage,
} from './lfeen-payments.model';
import {
  PayMerchant, docTileHintKey, isIsoDate, isReconDay, isModuleOff, lfeenAbilities, looksLikeMerchant, lpErrorKey, merchantDocTiles, merchantDocsSummary,
  merchantJourney, merchantMatches, merchantName, requiredDocTypes,
  requirementDocType, riyadhToday, riyalsToHalalas, halalasToRiyals, secretState, shiftIsoDate, textMatches, unwrapData, unwrapList,
} from './lfeen-payments.model';
import {
  Reconciliation, reconCurrentChecks, reconCurrentHealthy, reconDayChecks, reconDayHealthy, reconDayMovements, reconDayUnbalanced,
  reconHasDayFields,
} from './lfeen-payments.model';

describe('Daily reconciliation: the chosen day vs the state as of now (BUG-3930)', () => {
  const balances = { GatewayClearing: 300505, MerchantPayable: -291592, GatewayFees: -8913 };
  // The real test-env answer for 15/12/2026: a quiet day, four dead-lettered events right now.
  const quietDay: Reconciliation = {
    date: '2026-12-15', paymentsAmount: 0, intentsPaidAmount: 0, paymentsMatchIntents: true,
    succeededIntentsWithoutMovement: [], unbalancedLedgerGroups: [], ledgerBalances: balances,
    refundsPending: 0, eventsDeadLettered: 4, healthy: false,
    dayHealthy: true, currentHealthy: false, dayUnbalancedLedgerGroups: [], dayLedgerMovements: {}, asOfUtc: '2026-12-15T08:18:42.488Z',
  };

  it('keeps an old quiet day healthy although work is pending now', () => {
    const day = { ...quietDay, date: '2020-01-01' };
    expect(reconDayHealthy(day)).toBeTrue();
    expect(reconDayChecks(day).every(c => c.ok)).toBeTrue();
    expect(reconDayChecks(day).map(c => c.key)).not.toContain('pending' as any);
    expect(reconCurrentHealthy(day)).toBeFalse();
    expect(reconCurrentChecks(day).find(c => c.key === 'pending')!.ok).toBeFalse();
    expect(reconCurrentChecks(day).find(c => c.key === 'balances')!.ok).toBeTrue(); // 300505 − 291592 − 8913 = 0
  });

  it('reads an empty day movement {} as "no movement", not as a missing field', () => {
    expect(reconHasDayFields(quietDay)).toBeTrue();
    expect(reconDayMovements(quietDay)).toEqual({});
  });

  it('judges the day by its own unbalanced groups, never by the all-time list', () => {
    const oldGroupLeft = { ...quietDay, unbalancedLedgerGroups: ['grp_old'], dayUnbalancedLedgerGroups: [] };
    expect(reconDayUnbalanced(oldGroupLeft)).toEqual([]);
    expect(reconDayChecks(oldGroupLeft).find(c => c.key === 'balanced')!.ok).toBeTrue();
    // …but the leftover still shows in the current state, even though the API's currentHealthy doesn't cover it.
    const leftNow = { ...oldGroupLeft, eventsDeadLettered: 0, currentHealthy: true };
    expect(reconCurrentHealthy(leftNow)).toBeFalse();
    expect(reconCurrentChecks(leftNow).find(c => c.key === 'unbalanced')!.ok).toBeFalse();
  });

  it('turns the day red for a mismatch, a payment without an entry or an unbalanced group of the day', () => {
    const bad = { ...quietDay, dayHealthy: false, dayUnbalancedLedgerGroups: [{ groupId: 'grp_1', sum: 100 }] };
    expect(reconDayHealthy(bad)).toBeFalse();
    expect(reconDayChecks(bad).find(c => c.key === 'balanced')!.ok).toBeFalse();
    expect(reconDayChecks({ ...quietDay, paymentsMatchIntents: false }).find(c => c.key === 'match')!.ok).toBeFalse();
    expect(reconDayChecks({ ...quietDay, succeededIntentsWithoutMovement: ['pi_1'] }).find(c => c.key === 'movement')!.ok).toBeFalse();
  });

  it('is healthy now when balances sum to zero and nothing is pending', () => {
    expect(reconCurrentHealthy({ ...quietDay, eventsDeadLettered: 0, currentHealthy: true })).toBeTrue();
    expect(reconCurrentHealthy({ ...quietDay, eventsDeadLettered: 0, currentHealthy: true, ledgerBalances: { GatewayClearing: 5 } })).toBeFalse();
  });

  it('still works with an API that has no day fields yet (falls back to the day checks, never to `healthy`)', () => {
    const older: Reconciliation = {
      date: '2020-01-01', paymentsMatchIntents: true, succeededIntentsWithoutMovement: [], unbalancedLedgerGroups: [],
      ledgerBalances: balances, eventsDeadLettered: 1, healthy: false,
    };
    expect(reconHasDayFields(older)).toBeFalse();
    expect(reconDayMovements(older)).toBeNull();
    expect(reconDayHealthy(older)).toBeTrue();
    expect(reconCurrentHealthy(older)).toBeFalse();
    // With no day list, the all-time one is the safe stand-in for the day.
    expect(reconDayUnbalanced({ ...older, unbalancedLedgerGroups: ['grp_x'] })).toEqual(['grp_x']);
  });
});

const httpError = (status: number, errorCode?: string) =>
  new HttpErrorResponse({ status, error: errorCode ? { success: false, errorCode, message: 'English text' } : null });

const merchant = (over: Partial<PayMerchant> = {}): PayMerchant => ({
  id: '9d1e', status: 'pending_review', displayNameAr: 'متجر اختبار لفين', displayNameEn: 'Lfeen QA Store',
  legalName: 'متجر اختبار لفين', crNumber: '1010123456', reference: 'lfeen-qa-store', publicId: 'mer_3wlBQr56', ...over,
});

describe('Lfeen Payments model (TAS-3055)', () => {
  it('turns riyals typed by the admin into halalas, and refuses anything that is not a positive amount', () => {
    expect(riyalsToHalalas('50000')).toBe(5000000);
    expect(riyalsToHalalas('97.12')).toBe(9712);
    expect(riyalsToHalalas('0.1')).toBe(10);
    expect(riyalsToHalalas('1,250.5')).toBe(125050);
    expect(riyalsToHalalas('٥٠٠٠٠')).toBe(5000000);       // Arabic-Indic digits
    expect(riyalsToHalalas('١٢٫٥')).toBe(1250);           // Arabic decimal separator
    expect(riyalsToHalalas('0')).toBeNull();
    expect(riyalsToHalalas('-5')).toBeNull();
    expect(riyalsToHalalas('1.234')).toBeNull();          // halalas have two decimals at most
    expect(riyalsToHalalas('abc')).toBeNull();
    expect(riyalsToHalalas('')).toBeNull();
    expect(halalasToRiyals(5000000)).toBe(50000);
    expect(halalasToRiyals(null)).toBeNull();
  });

  it('keys every message on errorCode, never on the English server text', () => {
    expect(lpErrorKey(httpError(409, 'PAY_MERCHANT_DOCUMENTS_NOT_ACCEPTED'))).toBe('d3.lfeenPayments.errors.documentsNotAccepted');
    expect(lpErrorKey(httpError(404, 'PAY_MERCHANT_NOT_FOUND'))).toBe('d3.lfeenPayments.errors.merchantNotFound');
    expect(lpErrorKey(httpError(400, 'PAY_CLIENT_INVALID'), 'client')).toBe('d3.lfeenPayments.errors.clientInvalid');
    expect(lpErrorKey(httpError(400, 'LFEEN_PAYMENTS_DATE_INVALID'), 'recon')).toBe('d3.lfeenPayments.errors.dateInvalid');
    expect(lpErrorKey(httpError(403))).toBe('d3.lfeenPayments.errors.forbidden');
    expect(lpErrorKey(httpError(500))).toBeNull();
  });

  it('reads a missing document as "document not available" even though the API sends PAY_MERCHANT_NOT_FOUND', () => {
    expect(lpErrorKey(httpError(404, 'PAY_MERCHANT_NOT_FOUND'), 'document')).toBe('d3.lfeenPayments.errors.documentNotFound');
    expect(lpErrorKey(httpError(404, 'PAY_DOCUMENT_NOT_FOUND'), 'document')).toBe('d3.lfeenPayments.errors.documentNotFound');
  });

  it('tells a closed module (bare 404) from a missing record (404 with our code)', () => {
    expect(isModuleOff(httpError(404))).toBeTrue();
    expect(isModuleOff(httpError(404, 'NOT_FOUND'))).toBeTrue();
    expect(isModuleOff(httpError(404, 'PAY_MERCHANT_NOT_FOUND'))).toBeFalse();
    expect(isModuleOff(httpError(500))).toBeFalse();
    expect(lpErrorKey(httpError(404))).toBe('d3.lfeenPayments.errors.moduleOff');
  });

  it('opens each button by its exact permission only', () => {
    expect(lfeenAbilities(['LfeenPayments.View'])).toEqual({ manageMerchants: false, manageClients: false, operations: false });
    expect(lfeenAbilities(['LfeenPayments.View', 'LfeenPayments.Merchants.Manage']).manageMerchants).toBeTrue();
    expect(lfeenAbilities(['lfeenpayments.clients.manage']).manageClients).toBeTrue();
    expect(lfeenAbilities(['LfeenPayments.Operations']).operations).toBeTrue();
    expect(lfeenAbilities(['Accounts.Manage']).manageMerchants).toBeFalse();
  });

  it('searches merchants by name, commercial registration, reference and public id', () => {
    const m = merchant();
    expect(merchantMatches(m, 'اختبار')).toBeTrue();
    expect(merchantMatches(m, 'qa store')).toBeTrue();
    expect(merchantMatches(m, '1010123')).toBeTrue();
    expect(merchantMatches(m, 'LFEEN-QA')).toBeTrue();
    expect(merchantMatches(m, 'mer_3w')).toBeTrue();
    expect(merchantMatches(m, 'غير موجود')).toBeFalse();
    expect(merchantMatches(m, '  ')).toBeTrue();
  });

  it('finds a merchant by digits typed on an Arabic or Persian keyboard (BUG-3300)', () => {
    const m = merchant();
    expect(merchantMatches(m, '١٠١٠١٢٣٤٥٦')).toBeTrue();
    expect(merchantMatches(m, '١٠١٠')).toBeTrue();
    expect(merchantMatches(m, '۱۰۱۰۱۲۳')).toBeTrue();
    expect(merchantMatches(m, 'mer_٣wlBQ')).toBeTrue();
    expect(merchantMatches(m, 'إختبار')).toBeTrue();
    expect(merchantMatches(m, '٩٩٩٩')).toBeFalse();
    expect(textMatches(['Sabeel POS', '6f0c1a2b'], '٦f0c')).toBeTrue();
    expect(textMatches(['Sabeel POS', null], '')).toBeTrue();
  });

  it('shows the merchant name in the admin language with the other one as fallback', () => {
    expect(merchantName(merchant(), 'ar')).toBe('متجر اختبار لفين');
    expect(merchantName(merchant(), 'en')).toBe('Lfeen QA Store');
    expect(merchantName(merchant({ displayNameEn: null }), 'en')).toBe('متجر اختبار لفين');
    expect(merchantName(merchant({ displayNameAr: '', displayNameEn: '', legalName: 'Legal' }), 'ar')).toBe('Legal');
  });

  it('reads requirements as document types', () => {
    expect(requirementDocType('document.iban_letter')).toBe('iban_letter');
    expect(requirementDocType('other')).toBe('other');
  });

  it('sorts keys into active / expiring / expired / revoked', () => {
    const now = Date.parse('2026-12-06T12:00:00Z');
    expect(secretState({ id: '1', usable: true }, now)).toBe('active');
    expect(secretState({ id: '2', expiresAtUtc: '2026-12-07T10:00:00Z', usable: true }, now)).toBe('expiring');
    expect(secretState({ id: '3', expiresAtUtc: '2026-12-05T10:00:00Z' }, now)).toBe('expired');
    expect(secretState({ id: '4', revokedAtUtc: '2026-12-06T09:00:00Z', usable: false }, now)).toBe('revoked');
    expect(secretState({ id: '5', usable: false }, now)).toBe('expired');
  });

  it('works with Riyadh days for the reconciliation', () => {
    expect(riyadhToday(new Date('2026-12-06T20:59:00Z'))).toBe('2026-12-06');
    expect(riyadhToday(new Date('2026-12-06T21:00:00Z'))).toBe('2026-12-07'); // midnight in Riyadh
    expect(shiftIsoDate('2026-12-01', -1)).toBe('2026-11-30');
    expect(shiftIsoDate('2026-12-31', 1)).toBe('2027-01-01');
    expect(isIsoDate('2026-12-03')).toBeTrue();
    expect(isIsoDate('2026-02-30')).toBeFalse();
    expect(isIsoDate('03/12/2026')).toBeFalse();
  });

  it('keeps the reconciliation day inside what the API accepts (BUG-4030)', () => {
    const today = '2026-12-14';
    expect(isReconDay('2000-01-01', today)).toBeTrue();
    expect(isReconDay('2026-12-13', today)).toBeTrue();
    expect(isReconDay(today, today)).toBeTrue();
    expect(isReconDay('1999-12-31', today)).toBeFalse();
    expect(isReconDay('1900-01-01', today)).toBeFalse();
    expect(isReconDay('0001-01-01', today)).toBeFalse();
    expect(isReconDay('2026-12-15', today)).toBeFalse();
    expect(isReconDay('2026-02-30', today)).toBeFalse();
    expect(isReconDay(null, today)).toBeFalse();
    expect(isReconDay('2101-01-01', '2101-06-01')).toBeFalse(); // never past the API's last day
  });

  it('sums up documents for the list the way the real test merchants read', () => {
    // «متجر اختبار لفين»: active, nothing uploaded, both documents still missing → activated despite missing.
    const qa = merchantDocsSummary(merchant({
      status: 'active', documents: [],
      requirements: ['document.commercial_registration', 'document.iban_letter'],
      missingAcceptedDocuments: ['commercial_registration', 'iban_letter'],
    }));
    expect(qa.kind).toBe('forced');
    expect(qa.missing).toEqual(['commercial_registration', 'iban_letter']);
    expect(qa.segments).toEqual(['missing', 'missing']);

    // «مطعم الديرة»: three accepted documents, nothing missing → complete.
    const deira = merchantDocsSummary(merchant({
      status: 'active', requirements: [], missingAcceptedDocuments: [],
      documents: ['commercial_registration', 'iban_letter', 'vat_certificate'].map((type, i) => ({ id: String(i), type, status: 'accepted' })),
    }));
    expect(deira.kind).toBe('complete');
    expect(deira.segments).toEqual(['ok', 'ok', 'ok']);
  });

  it('tells pending merchants apart: to upload, rejected, ready for review', () => {
    const doc = (status: string) => ({ id: status, type: 'iban_letter', status });
    expect(merchantDocsSummary(merchant({ requirements: ['document.iban_letter'], missingAcceptedDocuments: ['commercial_registration', 'iban_letter'],
      documents: [doc('pending_review')] })).kind).toBe('toUpload');
    expect(merchantDocsSummary(merchant({ requirements: [], missingAcceptedDocuments: ['iban_letter'],
      documents: [doc('accepted'), doc('rejected')] })).kind).toBe('rejected');
    const ready = merchantDocsSummary(merchant({ requirements: [], missingAcceptedDocuments: ['iban_letter'],
      documents: [doc('accepted'), doc('pending_review')] }));
    expect(ready.kind).toBe('ready');
    expect(ready.segments).toEqual(['ok', 'review']);
    expect(merchantDocsSummary(merchant()).kind).toBe('unknown');
  });

  it('builds the merchant page tiles and journey for «متجر اختبار لفين» (active, nothing uploaded)', () => {
    const qa = merchant({
      status: 'active', vatNumber: null, documents: [],
      requirements: ['document.commercial_registration', 'document.iban_letter'],
      missingAcceptedDocuments: ['commercial_registration', 'iban_letter'],
    });
    expect(requiredDocTypes(qa)).toEqual(['commercial_registration', 'iban_letter']);
    expect(merchantDocTiles(qa).map(t => `${t.type}:${t.state}`))
      .toEqual(['commercial_registration:missing', 'iban_letter:missing', 'vat_certificate:notRequired']);
    const j = merchantJourney(qa);
    expect(j.upload).toEqual({ state: 'current', uploaded: 0, total: 2 });
    expect(j.review.state).toBe('todo');
    expect(j.activation).toEqual({ state: 'warn', kind: 'forced' });
  });

  it('builds a complete journey for «مطعم الواحة» (VAT number, three accepted PDFs)', () => {
    const waha = merchant({
      status: 'active', vatNumber: '311223344500003', requirements: [], missingAcceptedDocuments: [],
      documents: ['vat_certificate', 'commercial_registration', 'iban_letter']
        .map((type, i) => ({ id: String(i), type, status: 'accepted', contentType: 'application/pdf', createdAtUtc: `2026-12-05T13:55:3${i}Z` })),
    });
    expect(merchantDocTiles(waha).map(t => t.state)).toEqual(['accepted', 'accepted', 'accepted']);
    const j = merchantJourney(waha);
    expect(j.upload.state).toBe('done');
    expect(j.review).toEqual({ state: 'done', accepted: 3, total: 3, rejected: 0 });
    expect(j.activation).toEqual({ state: 'done', kind: 'active' });
  });

  it('says "No VAT number" only under the VAT certificate; other optional uploads are just optional (BUG-3293)', () => {
    const hints = (m: PayMerchant) => merchantDocTiles(m).map(t => `${t.type}:${docTileHintKey(t).split('.').pop()}`);
    const withVat = merchant({
      vatNumber: '300000000000003', requirements: [], missingAcceptedDocuments: [],
      documents: [{ id: 'a', type: 'authorized_person_id', status: 'rejected', createdAtUtc: '2026-12-03T10:40:00Z' }],
    });
    expect(hints(withVat)).toEqual([
      'commercial_registration:requiredHint', 'iban_letter:requiredHint', 'vat_certificate:requiredHint',
      'authorized_person_id:optionalHint',
    ]);
    const noVat = merchant({ requirements: [], missingAcceptedDocuments: [] });
    expect(hints(noVat)).toContain('vat_certificate:noVatHint');
  });

  it('shows the newest upload of a type, a rejection, and "ready to activate"', () => {
    const doc = (id: string, status: string, at: string) => ({ id, type: 'iban_letter', status, createdAtUtc: at });
    const m = merchant({
      status: 'pending_review', requirements: ['document.iban_letter'], missingAcceptedDocuments: ['iban_letter'],
      documents: [doc('old', 'accepted', '2026-12-01T00:00:00Z'), doc('new', 'rejected', '2026-12-04T00:00:00Z'),
        { id: 'cr', type: 'commercial_registration', status: 'accepted', createdAtUtc: '2026-12-01T00:00:00Z' }],
    });
    const iban = merchantDocTiles(m).find(t => t.type === 'iban_letter')!;
    expect(iban.doc?.id).toBe('new');
    expect(iban.state).toBe('rejected');
    expect(merchantJourney(m).review.state).toBe('bad');

    const ready = merchant({ status: 'pending_review', requirements: [], missingAcceptedDocuments: [],
      documents: [{ id: 'a', type: 'commercial_registration', status: 'accepted' }, { id: 'b', type: 'iban_letter', status: 'accepted' }] });
    expect(merchantJourney(ready).activation).toEqual({ state: 'current', kind: 'ready' });
  });

  it('unwraps the relayed body whether it comes as { success, data } or as the payload', () => {
    expect(unwrapList([{ id: 'a' }])).toEqual([{ id: 'a' }]);
    expect(unwrapList({ success: true, data: [{ id: 'a' }] })).toEqual([{ id: 'a' }]);
    expect(unwrapList({ success: true, data: { items: [{ id: 'a' }] } })).toEqual([{ id: 'a' }]);
    expect(unwrapData({ success: true, data: { id: 'x', status: 'active' } })).toEqual({ id: 'x', status: 'active' });
    expect(unwrapData({ id: 'x', status: 'active' })).toEqual({ id: 'x', status: 'active' });
    expect(looksLikeMerchant({ id: 'x', status: 'active' })).toBeTrue();
    expect(looksLikeMerchant(null)).toBeFalse();
  });
});

describe('LfeenPaymentsService (TAS-3055)', () => {
  let service: LfeenPaymentsService;
  let http: HttpTestingController;

  beforeEach(() => {
    TestBed.configureTestingModule({ providers: [provideHttpClient(), provideHttpClientTesting()] });
    service = TestBed.inject(LfeenPaymentsService);
    http = TestBed.inject(HttpTestingController);
  });

  afterEach(() => http.verify());

  it('filters merchants by the exact status value the API knows', () => {
    service.merchants('pending_review').subscribe();
    const req = http.expectOne(r => r.url.endsWith('/api/admin/lfeen-payments/merchants'));
    expect(req.request.params.get('status')).toBe('pending_review');
    req.flush({ success: true, data: [] });
  });

  describe('allMerchants (a system\'s merchants without the 500 cap)', () => {
    const mer = (id: string, clientKey = 'c1') => ({ id, clientKey, status: 'active' });
    const page = (items: unknown[], pageNumber: number, totalPages: number, totalCount: number) =>
      ({ success: true, data: { items, pageNumber, pageSize: 100, totalCount, totalPages, hasNextPage: pageNumber < totalPages, hasPreviousPage: pageNumber > 1 } });
    const isMerchants = (r: { url: string }) => r.url.endsWith('/api/admin/lfeen-payments/merchants');

    it('asks the server for the system, 100 a page, and reads every page in order', () => {
      let out: PayMerchant[] = [];
      service.allMerchants('c1').subscribe(l => (out = l));
      const p1 = http.expectOne(isMerchants);
      expect(p1.request.params.get('client')).toBe('c1');
      expect(p1.request.params.get('pageSize')).toBe('100');
      expect(p1.request.params.get('pageNumber')).toBe('1');
      p1.flush(page([mer('a'), mer('b')], 1, 3, 5));
      const p2 = http.expectOne(isMerchants);
      expect(p2.request.params.get('pageNumber')).toBe('2');
      p2.flush(page([mer('b'), mer('c')], 2, 3, 5)); // b slid over a page boundary: kept once
      const p3 = http.expectOne(isMerchants);
      expect(p3.request.params.get('pageNumber')).toBe('3');
      p3.flush(page([mer('d')], 3, 3, 5));
      expect(out.map(m => m.id)).toEqual(['a', 'b', 'c', 'd']);
    });

    it('makes one call for a single page and none more for an empty system', () => {
      let out: PayMerchant[] | null = null;
      service.allMerchants('c1').subscribe(l => (out = l));
      http.expectOne(isMerchants).flush(page([], 1, 0, 0));
      expect(out!).toEqual([]);
    });

    it('without a system reads all merchants (no client param)', () => {
      service.allMerchants().subscribe();
      const req = http.expectOne(isMerchants);
      expect(req.request.params.has('client')).toBeFalse();
      req.flush(page([mer('a')], 1, 1, 1));
    });

    it('on a v1 API (array answer) filters the system here, as before', () => {
      let out: PayMerchant[] = [];
      service.allMerchants('c1').subscribe(l => (out = l));
      http.expectOne(isMerchants).flush({ success: true, data: [mer('a'), mer('x', 'c2'), mer('b')] });
      expect(out.map(m => m.id)).toEqual(['a', 'b']);
    });

    it('falls back to the v1 list when the paged call fails', () => {
      let out: PayMerchant[] = [];
      service.allMerchants('c1').subscribe(l => (out = l));
      http.expectOne(isMerchants).flush({ success: false, errorCode: 'LFEEN_PAYMENTS_FILTER_INVALID' }, { status: 400, statusText: 'Bad Request' });
      const v1 = http.expectOne(r => isMerchants(r) && !r.params.has('pageNumber'));
      v1.flush({ success: true, data: [mer('a'), mer('x', 'c2')] });
      expect(out.map(m => m.id)).toEqual(['a']);
    });

    it('still reports an error when the v1 list fails too', () => {
      let failed = false;
      service.allMerchants('c1').subscribe({ error: () => (failed = true) });
      http.expectOne(isMerchants).flush(null, { status: 403, statusText: 'Forbidden' });
      http.expectOne(r => isMerchants(r) && !r.params.has('pageNumber')).flush(null, { status: 403, statusText: 'Forbidden' });
      expect(failed).toBeTrue();
    });
  });

  it('sends force only when asked, with the reason', () => {
    service.setMerchantStatus('m1', { status: 'active', reason: null, force: true }).subscribe();
    const req = http.expectOne(r => r.url.endsWith('/merchants/m1/status'));
    expect(req.request.method).toBe('PUT');
    expect(req.request.body).toEqual({ status: 'active', reason: null, force: true });
    req.flush({ success: true, data: null });
  });

  it('sends a rejection with its reason and an acceptance without one', () => {
    service.reviewDocument('d1', false, '  الصورة غير واضحة ').subscribe();
    const rej = http.expectOne(r => r.url.endsWith('/documents/d1/review'));
    expect(rej.request.body).toEqual({ accept: false, reason: 'الصورة غير واضحة' });
    rej.flush({ success: true, data: { id: 'm1', status: 'pending_review' } });

    service.reviewDocument('d2', true).subscribe();
    const acc = http.expectOne(r => r.url.endsWith('/documents/d2/review'));
    expect(acc.request.body).toEqual({ accept: true });
    acc.flush({ success: true, data: { id: 'm1', status: 'pending_review' } });
  });

  it('fetches a document file as a blob (with the token), not as a plain link', () => {
    service.documentFile('d1').subscribe();
    const req = http.expectOne(r => r.url.endsWith('/documents/d1/file'));
    expect(req.request.responseType).toBe('blob');
    req.flush(new Blob(['%PDF'], { type: 'application/pdf' }));
  });

  it('hands the one-time secret straight to the caller', () => {
    let secret = '';
    service.createClient({ name: 'سبيل', scopes: ['payments.write'] }).subscribe(r => (secret = r.secret));
    const req = http.expectOne(r => r.url.endsWith('/api/admin/lfeen-payments/clients'));
    expect(req.request.method).toBe('POST');
    req.flush({ success: true, data: { client: { id: 'c1', status: 'Active', allowedScopes: [] }, secretId: 's1', secret: 'sk_test_abc' } });
    expect(secret).toBe('sk_test_abc');
  });

  it('asks the reconciliation for a Riyadh day', () => {
    service.reconciliation('2026-12-03').subscribe();
    const req = http.expectOne(r => r.url.endsWith('/reconciliation'));
    expect(req.request.params.get('date')).toBe('2026-12-03');
    req.flush({ success: true, data: { date: '2026-12-03', healthy: true } });
  });

  // ===== Contract v2 (07/12) =====

  it('asks merchants a page at a time, sending only the filters that are set', () => {
    let page: any;
    service.merchantsPage({ pageNumber: 2, pageSize: 20, search: '  ١٠١٠  ', client: 'cli_x', status: ['pending_review', 'active'] })
      .subscribe(p => (page = p));
    const req = http.expectOne(r => r.url.endsWith('/merchants'));
    expect(req.request.params.get('pageNumber')).toBe('2');
    expect(req.request.params.get('pageSize')).toBe('20');
    expect(req.request.params.get('status')).toBe('pending_review,active');
    expect(req.request.params.get('client')).toBe('cli_x');
    expect(req.request.params.get('search')).toBe('١٠١٠'); // trimmed; the server reads Arabic digits itself (§6.3)
    expect(req.request.params.has('from')).toBeFalse();
    req.flush({ success: true, data: { items: [{ id: 'm1', status: 'active' }], pageNumber: 2, pageSize: 20, totalCount: 21, totalPages: 2, hasNextPage: false, hasPreviousPage: true } });
    expect(page.legacy).toBeFalse();
    expect(page.totalCount).toBe(21);
    expect(page.items.length).toBe(1);
  });

  it('falls back to the v1 array when the server ignores pageNumber', () => {
    let page: any;
    service.merchantsPage({ pageNumber: 1 }).subscribe(p => (page = p));
    http.expectOne(r => r.url.endsWith('/merchants')).flush({ success: true, data: [{ id: 'a', status: 'active' }, { id: 'b', status: 'active' }] });
    expect(page.legacy).toBeTrue();
    expect(page.totalCount).toBe(2);
    expect(page.totalPages).toBe(1);
  });

  it('lists payments with status, channel and dates, and reads one by pi_…', () => {
    service.paymentIntents({ pageNumber: 1, status: ['succeeded'], from: '2026-12-01', to: '2026-12-07' }, { channel: 'pos' }).subscribe();
    const list = http.expectOne(r => r.url.endsWith('/payment-intents'));
    expect(list.request.params.get('status')).toBe('succeeded');
    expect(list.request.params.get('channel')).toBe('pos');
    expect(list.request.params.get('from')).toBe('2026-12-01');
    expect(list.request.params.get('to')).toBe('2026-12-07');
    list.flush({ success: true, data: { items: [], totalCount: 0, totalPages: 0 } });

    service.paymentIntent('pi_abc').subscribe();
    http.expectOne(r => r.url.endsWith('/payment-intents/pi_abc')).flush({ success: true, data: { intent: { id: 'x', publicId: 'pi_abc', amount: 5000, status: 'succeeded' } } });
  });

  it('sends the events filter as deliveryStatus, and redelivers with a POST and no body', () => {
    service.events({ pageNumber: 1, status: ['dead_lettered'] }, { type: 'payment_intent.succeeded' }).subscribe();
    const list = http.expectOne(r => r.url.endsWith('/events'));
    expect(list.request.params.get('deliveryStatus')).toBe('dead_lettered');
    expect(list.request.params.has('status')).toBeFalse();
    expect(list.request.params.get('type')).toBe('payment_intent.succeeded');
    list.flush({ success: true, data: { items: [], totalCount: 0, totalPages: 0 } });

    service.redeliverEvent('evt_1').subscribe();
    const post = http.expectOne(r => r.url.endsWith('/events/evt_1/redeliver'));
    expect(post.request.method).toBe('POST');
    expect(post.request.body).toBeNull();
    post.flush({ success: true, data: { id: 'e', publicId: 'evt_1', type: 't', deliveryStatus: 'pending' } });
  });

  // TAS-3055 review 10/12: a v2 route missing in the Admin API must not read "module off".
  it('tells a missing route (clients still answer) from a module that is off (clients 404 too)', () => {
    let reason: string | undefined;
    service.notFoundReason().subscribe(r => (reason = r));
    http.expectOne(r => r.url.endsWith('/clients')).flush({ success: true, data: [] });
    expect(reason).toBe('unavailable');

    service.notFoundReason().subscribe(r => (reason = r));
    http.expectOne(r => r.url.endsWith('/clients')).flush(null, { status: 404, statusText: 'Not Found' });
    expect(reason).toBe('off');
  });
});

describe('Lfeen Payments v2 rules (TAS-3055)', () => {
  it('reads a bare 404 on an event or payment action as "screen not on the server yet", not "module off"', () => {
    const bare = new HttpErrorResponse({ status: 404, error: null });
    expect(lpErrorKey(bare, 'event')).toBe('d3.lfeenPayments.screenUnavailable');
    expect(lpErrorKey(bare, 'intent')).toBe('d3.lfeenPayments.screenUnavailable');
    // v1 screens keep their meaning: a bare 404 there is still the module off.
    expect(lpErrorKey(bare, 'merchant')).toBe('d3.lfeenPayments.errors.moduleOff');
    expect(lpErrorKey(new HttpErrorResponse({ status: 404, error: { errorCode: 'PAY_EVENT_NOT_FOUND' } }), 'event'))
      .toBe('d3.lfeenPayments.errors.eventNotFound');
  });

  it('reads a page whatever wraps it, and counts pages when the server leaves them out', () => {
    expect(unwrapPage({ success: true, data: { items: [1, 2], totalCount: 45, pageSize: 20 } }).totalPages).toBe(3);
    expect(unwrapPage({ items: [], totalCount: 0, totalPages: 0 }).totalPages).toBe(0);
    expect(unwrapPage([1, 2, 3]).legacy).toBeTrue();
  });

  it('caps the search at 100 characters', () => {
    expect(lpSearchParam('x'.repeat(150)).length).toBe(100);
    expect(lpSearchParam('  pi_1  ')).toBe('pi_1');
  });

  it('maps the v2 error codes, and a bare 404 on an event to "not found" vs. a closed module', () => {
    const e = (status: number, errorCode?: string) => new HttpErrorResponse({ status, error: errorCode ? { errorCode } : null });
    expect(lpErrorKey(e(409, 'PAY_EVENT_NOT_DEAD_LETTERED'), 'event')).toBe('d3.lfeenPayments.errors.eventNotDeadLettered');
    expect(lpErrorKey(e(409, 'PAY_EVENT_NO_ENDPOINT'), 'event')).toBe('d3.lfeenPayments.errors.eventNoEndpoint');
    expect(lpErrorKey(e(409, 'PAY_EVENT_CHANGED'), 'event')).toBe('d3.lfeenPayments.errors.eventChanged');
    expect(lpErrorKey(e(404, 'PAY_INTENT_NOT_FOUND'), 'intent')).toBe('d3.lfeenPayments.errors.intentNotFound');
    expect(lpErrorKey(e(400, 'LFEEN_PAYMENTS_FILTER_INVALID'), 'list')).toBe('d3.lfeenPayments.errors.filterInvalid');
    expect(isModuleOff(e(404, 'PAY_EVENT_NOT_FOUND'))).toBeFalse();
    expect(isModuleOff(e(404))).toBeTrue();
  });

  it('groups ledger entries and finds a group that does not sum to zero', () => {
    const entries = [
      { groupId: 'g1', account: 'GatewayClearing', amount: 5000 },
      { groupId: 'g1', account: 'MerchantPayable', amount: -4856 },
      { groupId: 'g1', account: 'GatewayFees', amount: -144 },
      { groupId: 'g2', account: 'MerchantPayable', amount: 2000 },
      { groupId: 'g2', account: 'GatewayClearing', amount: -1999 },
    ];
    expect(ledgerGroups(entries).map(g => [g.groupId, g.sum])).toEqual([['g1', 0], ['g2', 1]]);
    expect(unbalancedGroups(entries)).toEqual(['g2']);
  });

  it('tones the v2 statuses and pretty-prints a payload', () => {
    expect(lpTone('succeeded')).toBe('is-ok');
    expect(lpTone('dead_lettered')).toBe('is-bad');
    expect(lpTone('pending')).toBe('is-warn');
    expect(lpTone('expired')).toBe('');
    expect(prettyJson('{"a":1}')).toBe('{\n  "a": 1\n}');
    expect(prettyJson(null)).toBe('');
  });

  it('keeps list filters the page knows, in order, and drops the rest', () => {
    const q = (p: Record<string, string>) => ({ get: (k: string) => p[k] ?? null } as any);
    const s = readListState(q({ page: '3', status: 'succeeded,bogus,succeeded', from: '2026-12-07', to: '2026-12-01', channel: 'fax' }),
      ['succeeded', 'failed'], 'channel', ['online', 'pos', 'link']);
    expect(s.page).toBe(3);
    expect(s.status).toEqual(['succeeded']);
    expect([s.from, s.to]).toEqual(['2026-12-01', '2026-12-07']); // swapped into order
    expect(s.extra).toBe('');
  });
});

describe('Lfeen Payments method names and attempt counts (BUG-3421)', () => {
  /** The keys as in src/assets/i18n/ar.json and en.json. */
  const AR = { d3: { lfeenPayments: {
    methodName: { card: 'بطاقة', mada: 'مدى', applePay: 'Apple Pay', stcPay: 'STC Pay' },
    events: { attemptsN: { zero: 'لا توجد محاولات', one: 'محاولة واحدة', two: 'محاولتان', few: '{{count}} محاولات', many: '{{count}} محاولة', other: '{{count}} محاولة' } },
  } } };
  const EN = { d3: { lfeenPayments: {
    methodName: { card: 'Card', mada: 'mada', applePay: 'Apple Pay', stcPay: 'STC Pay' },
    events: { attemptsN: { zero: 'No attempts', one: '1 attempt', other: '{{count}} attempts' } },
  } } };

  let translate: TranslateService;
  const t = (k: string): string => translate.instant(k);
  const attempts = (n: number) => translatePlural(translate, 'd3.lfeenPayments.events.attemptsN', n);
  const num = (n: number, lang: string) => formatAppNumber(n, lang);

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [TranslateModule.forRoot()] });
    translate = TestBed.inject(TranslateService);
    translate.setTranslation('ar', AR);
    translate.setTranslation('en', EN);
    translate.use('ar');
  });

  it('keys every payment method the API sends, whatever its spelling', () => {
    expect(lpMethodKey('card')).toBe('d3.lfeenPayments.methodName.card');
    expect(lpMethodKey('apple_pay')).toBe('d3.lfeenPayments.methodName.applePay');
    expect(lpMethodKey('ApplePay')).toBe('d3.lfeenPayments.methodName.applePay');
    expect(lpMethodKey('MADA')).toBe('d3.lfeenPayments.methodName.mada');
    expect(lpMethodKey('stc-pay')).toBe('d3.lfeenPayments.methodName.stcPay');
    expect(lpMethodKey('tabby')).toBeNull();
    expect(lpMethodKey(null)).toBeNull();
  });

  it('shows the translated name in the attempt card, never the raw value', () => {
    expect(lpMethodName('card', t)).toBe('بطاقة');
    expect(lpMethodName('apple_pay', t)).toBe('Apple Pay');
    expect(lpMethodName('tabby', t)).toBe('tabby');        // unknown → as sent, not a raw key
    expect(lpMethodName(null, t)).toBe('—');
    translate.use('en');
    expect(lpMethodName('card', t)).toBe('Card');
  });

  it('joins the offered methods with the comma of the language', () => {
    expect(lpMethodList(['card', 'apple_pay'], t, 'ar')).toBe('بطاقة، Apple Pay');
    expect(lpMethodList(['card', null, 'mada'], t, 'ar')).toBe('بطاقة، مدى');
    expect(lpMethodList(null, t, 'ar')).toBe('');
    translate.use('en');
    expect(lpMethodList(['card', 'apple_pay'], t, 'en')).toBe('Card, Apple Pay');
  });

  it('names the payment method of an intent: card brand, wallet, or method type', () => {
    const intent = (over: Partial<PayIntent>): PayIntent => ({ id: '1', publicId: 'pi_1', amount: 100, status: 'succeeded', ...over });
    expect(lpIntentMethod(intent({ cardBrand: 'VISA', cardLast4: '0010', paymentMethodType: 'card' }), t)).toBe('VISA •• 0010');
    expect(lpIntentMethod(intent({ wallet: 'apple_pay', paymentMethodType: 'card' }), t)).toBe('Apple Pay');
    expect(lpIntentMethod(intent({ paymentMethodType: 'mada' }), t)).toBe('مدى');
    expect(lpIntentMethod(intent({ paymentMethodType: 'card' }), t)).toBe('بطاقة');
    expect(lpIntentMethod(intent({}), t)).toBe('—');
    expect(lpIntentMethod(null, t)).toBe('—');
  });

  it('counts attempts in the right Arabic plural form', () => {
    expect(attempts(0)).toBe('لا توجد محاولات');
    expect(attempts(1)).toBe('محاولة واحدة');
    expect(attempts(2)).toBe('محاولتان');
    expect(attempts(3)).toBe(`${num(3, 'ar')} محاولات`);
    expect(attempts(10)).toBe(`${num(10, 'ar')} محاولات`);
    expect(attempts(11)).toBe(`${num(11, 'ar')} محاولة`);
    expect(attempts(100)).toBe(`${num(100, 'ar')} محاولة`);
  });

  it('counts attempts in English with one / other', () => {
    translate.use('en');
    expect(attempts(0)).toBe('No attempts');
    expect(attempts(1)).toBe('1 attempt');
    expect(attempts(3)).toBe(`${num(3, 'en')} attempts`);
  });
});

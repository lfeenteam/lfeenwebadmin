import { HttpErrorResponse } from '@angular/common/http';
import { signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { ActivatedRoute, Router, convertToParamMap } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { BehaviorSubject, of, throwError } from 'rxjs';
import { LoginService } from '../../../../services/login/login.service';
import { RideDriverLedger, RideRiderDebt, RideRiderDebtList } from '../../interfaces/ride-money.model';
import { RideMoneyApi, RideMoneyOptions } from '../../services/ride-money.service';
import { RideMoneyDebtsComponent } from './debts/ride-money-debts.component';
import { RideDriverLedgerComponent, ledgerTickRows } from './ledger/ride-driver-ledger.component';
import { RideMoneyDriversComponent } from './drivers/ride-money-drivers.component';
import { RideMoneyLimitsComponent } from './limits/ride-money-limits.component';

const debt = (o: Partial<RideRiderDebt> = {}): RideRiderDebt => ({
  debtId: 'r1', riderName: null, tripId: 't1', statusKey: 'disputed', statusText: 'قيد المراجعة', reasonKey: 'cancellation_fee', reasonText: 'رسم إلغاء',
  amountHalalas: 1000, paidHalalas: 400, remainingHalalas: 600, tripFareHalalas: null, cashCollectedHalalas: null,
  pickupAddress: 'أ', dropoffAddress: 'ب', tripEndedAtUtc: null, disputeReasonKey: 'already_paid', createdAtUtc: '2026-12-18T07:12:00Z',
  settledAtUtc: null, disputeNote: null, decision: null, payments: [], ...o,
});
const list = (d: RideRiderDebt): RideRiderDebtList => ({
  items: [d], page: 1, pageSize: 20, totalCount: 1, hasMore: false,
  counts: { outstanding: 1, open: 0, disputed: 1, paid: 0, waived: 0, all: 1 },
});
const ledger = (o: Partial<RideDriverLedger> = {}): RideDriverLedger => ({
  driverName: null,
  cityCode: null,
  debt: {
    balanceHalalas: -4520, owesHalalas: 4520, statusKey: 'ok', statusText: null, firstLimitHalalas: 7500, secondLimitHalalas: 15000,
    warningFromHalalas: 6000, maxDebtAgeDays: 7, oldestUnpaidAtUtc: null, onlineBlockedFromUtc: null, cashTripsAllowed: true,
    mayBeOnline: true, unpaidReportsLast30Days: 0, isFlagged: false,
  },
  entries: { items: [], page: 1, pageSize: 20, totalCount: 0, hasMore: false },
  alreadyRecorded: false,
  ...o,
});

function makeApi() {
  return jasmine.createSpyObj<RideMoneyApi>('RideMoneyApi', [
    'drivers', 'ledger', 'addPayment', 'addAdjustment', 'riderDebts', 'riderDebt', 'payRiderDebt', 'decideRiderDebt',
    'limits', 'savePlatformLimit', 'saveZoneLimit', 'removeZoneLimit', 'feeRules', 'createFeeRule', 'options',
  ]);
}

describe('RideMoneyDebtsComponent (TAS-3709): payment and decision', () => {
  let fixture: ComponentFixture<RideMoneyDebtsComponent>;
  let api: jasmine.SpyObj<RideMoneyApi>;
  let toastr: jasmine.SpyObj<ToastrService>;
  const el = (): HTMLElement => fixture.nativeElement;

  function setup(perms = ['RideFinance.View', 'RideFinance.Manage'], d = debt()) {
    api = makeApi();
    api.riderDebts.and.returnValue(of(list(d)));
    api.riderDebt.and.returnValue(of(d));
    toastr = jasmine.createSpyObj<ToastrService>('ToastrService', ['success', 'warning', 'info', 'error']);
    TestBed.configureTestingModule({
      imports: [RideMoneyDebtsComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideMoneyApi, useValue: api },
        { provide: LoginService, useValue: { permissions: signal(perms) } },
        { provide: ToastrService, useValue: toastr },
        { provide: ActivatedRoute, useValue: { queryParamMap: new BehaviorSubject(convertToParamMap({ tab: 'debts' })) } },
        { provide: Router, useValue: { navigate: jasmine.createSpy('navigate'), navigateByUrl: jasmine.createSpy('navigateByUrl'), url: '/ar/d3/ride/money' } },
      ],
    });
    fixture = TestBed.createComponent(RideMoneyDebtsComponent);
    fixture.detectChanges();
  }

  it('shows the counts on the tabs and the first debt beside the list', () => {
    setup();
    expect(api.riderDebts).toHaveBeenCalledWith('outstanding', 1, 20);
    expect(el().querySelectorAll('.rmd-row').length).toBe(1);
    expect(el().querySelector('.rmd-detail')).not.toBeNull();
    expect(api.riderDebt).toHaveBeenCalledWith('r1');
  });

  it('refuses a reduction below what the rider paid without calling the API', () => {
    setup();
    const c = fixture.componentInstance;
    c.openForm('decide');
    c.pickDecision('reduce');
    c.amount.set('3');
    c.note.set('راجعنا السجل');
    c.submitDecision();
    expect(c.amountError()).toBe('d3.ride.money.errors.belowPaidLocal');
    expect(api.decideRiderDebt).not.toHaveBeenCalled();
  });

  it('sends a reduction as the full right amount, and shows the server message of RIDER_DEBT_BELOW_PAID under the amount', () => {
    setup();
    const c = fixture.componentInstance;
    api.decideRiderDebt.and.returnValue(throwError(() => new HttpErrorResponse({
      status: 400, error: { errorCode: 'RIDER_DEBT_BELOW_PAID', message: 'دفع الراكب 10.00 ر.س من هذا الدين.', data: { paidHalalas: 1000 } },
    })));
    c.openForm('decide');
    c.pickDecision('reduce');
    c.amount.set('5');
    c.note.set('n');
    c.submitDecision();
    expect(api.decideRiderDebt).toHaveBeenCalledWith('r1', { decision: 'reduce', amountHalalas: 500, note: 'n' });
    expect(c.amountError()).toBe('دفع الراكب 10.00 ر.س من هذا الدين.');
    expect(c.form()).toBe('decide');
  });

  it('upholds without an amount; the note is required', () => {
    setup();
    const c = fixture.componentInstance;
    api.decideRiderDebt.and.returnValue(of({ debt: debt({ statusKey: 'open' }), alreadyRecorded: false }));
    c.openForm('decide');
    c.submitDecision();
    expect(c.noteError()).toBe('d3.ride.money.errors.noteRequired');
    c.note.set('صحيح');
    c.submitDecision();
    expect(api.decideRiderDebt).toHaveBeenCalledWith('r1', { decision: 'uphold', note: 'صحيح' });
    expect(c.form()).toBeNull();
    expect(toastr.success).toHaveBeenCalled();
  });

  it('refuses a payment above what remains', () => {
    setup();
    const c = fixture.componentInstance;
    c.openForm('pay');
    expect(c.amount()).toBe('6.00');
    c.amount.set('7');
    c.submitPayment();
    expect(c.amountError()).toBe('d3.ride.money.errors.overRemaining');
    expect(api.payRiderDebt).not.toHaveBeenCalled();
  });

  it('hides the buttons without RideFinance.Manage', () => {
    setup(['RideFinance.View']);
    expect(el().querySelector('.rmd-actions')).toBeNull();
  });

  it('BUG-5056: shows the rider\'s name in the row and the details', () => {
    setup(undefined, debt({ riderName: 'راكبة لفين التجريبية' }));
    expect(el().querySelector('.rmd-row .rmd-rider')?.textContent).toBe('راكبة لفين التجريبية');
    expect(el().querySelector('.rmd-detail .rmd-rider-name')?.textContent?.trim()).toBe('راكبة لفين التجريبية');
  });

  it('BUG-5056: a decision with no key (only who decided) still shows, as «decided», with who decided', () => {
    setup(undefined, debt({ statusKey: 'open', decision: { decision: null, note: 'راجعنا', decidedBy: 'Super Admin', atUtc: '2026-12-24T10:00:00Z' } }));
    const t = TestBed.inject(TranslateService);
    t.setTranslation('ar', { d3: { ride: { money: { decisionDone: { decided: 'بُتّ في الاعتراض', waive: 'أُسقط المتبقي' } } } } });
    t.use('ar');
    expect(fixture.componentInstance.decisionText(null)).toBe('بُتّ في الاعتراض');
    expect(fixture.componentInstance.decisionText('waive')).toBe('أُسقط المتبقي');
    const text = el().querySelector('.rmd-detail')!.textContent!;
    expect(text).toContain('Super Admin');
    expect(text).toContain('راجعنا');
  });

  it('BUG-5056: the admin\'s labels win over the server\'s text written for the rider', () => {
    setup();
    const t = TestBed.inject(TranslateService);
    t.setTranslation('ar', { d3: { ride: { money: { debtStatus: { disputed: 'قيد المراجعة (أدمن)' } } } } });
    t.use('ar');
    expect(fixture.componentInstance.statusText(debt({ statusText: 'اعتراضك قيد المراجعة' }))).toBe('قيد المراجعة (أدمن)');
    // A key the admin has no label for still shows the server's text, then the key itself.
    expect(fixture.componentInstance.statusText(debt({ statusKey: 'new_status', statusText: 'نص الخادم' }))).toBe('نص الخادم');
    expect(fixture.componentInstance.statusText(debt({ statusKey: 'new_status', statusText: null }))).toBe('new_status');
  });

  it('BUG-5287: the three dispute reasons the core accepts (already_paid, wrong_amount, other) read their labels, not the raw key', () => {
    setup(undefined, debt({ disputeReasonKey: 'other' }));
    const t = TestBed.inject(TranslateService);
    // As in src/assets/i18n/ar.json and en.json.
    t.setTranslation('ar', { d3: { ride: { money: { debts: { dispute: 'اعتراض الراكب' }, disputeReason: { already_paid: 'دفعتُ الأجرة بالفعل', wrong_amount: 'المبلغ غير صحيح', other: 'سبب آخر' } } } } });
    t.setTranslation('en', { d3: { ride: { money: { debts: { dispute: "Rider's dispute" }, disputeReason: { already_paid: 'Already paid', wrong_amount: 'Wrong amount', other: 'Other' } } } } });
    const c = fixture.componentInstance;
    t.use('ar');
    expect(c.disputeReason('already_paid')).toBe('دفعتُ الأجرة بالفعل');
    expect(c.disputeReason('wrong_amount')).toBe('المبلغ غير صحيح');
    expect(c.disputeReason('other')).toBe('سبب آخر');
    fixture.detectChanges();
    expect(el().querySelector('.rmd-detail')!.textContent).toContain('اعتراض الراكب: سبب آخر');
    t.use('en');
    expect(c.disputeReason('already_paid')).toBe('Already paid');
    expect(c.disputeReason('wrong_amount')).toBe('Wrong amount');
    expect(c.disputeReason('other')).toBe('Other');
    // A reason the admin has no label for yet still shows its key; none shows a dash.
    expect(c.disputeReason('new_reason')).toBe('new_reason');
    expect(c.disputeReason(null)).toBe('—');
  });
});

const zonesOptions = {
  zones: [
    { code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh' },
    { code: 'jeddah', nameAr: 'جدة', nameEn: 'Jeddah' },
  ],
  categories: [],
};

describe('RideMoneyDriversComponent (TAS-3710): city and oldest unpaid', () => {
  let fixture: ComponentFixture<RideMoneyDriversComponent>;
  let api: jasmine.SpyObj<RideMoneyApi>;
  let navigate: jasmine.Spy;

  function setup(options: unknown = zonesOptions, declarations = 0, perms: string[] = ['RideFinance.View']) {
    api = makeApi();
    navigate = jasmine.createSpy('navigate');
    api.drivers.and.returnValue(of({
      items: [{
        driverId: 'd1', name: 'أحمد', cityCode: 'riyadh', balanceHalalas: -522, owesHalalas: 522,
        oldestUnpaidAtUtc: '2026-12-15T09:00:00Z', statusKey: 'ok', isFlagged: false, unpaidReportsLast30Days: 0,
        mismatchedDeclarationsLast30Days: declarations,
      }],
      page: 1, pageSize: 20, totalCount: 1, hasMore: false,
    }));
    api.options.and.returnValue(options === 'fail' ? throwError(() => new HttpErrorResponse({ status: 403 })) : of(options as RideMoneyOptions));
    TestBed.configureTestingModule({
      imports: [RideMoneyDriversComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideMoneyApi, useValue: api },
        { provide: ActivatedRoute, useValue: { queryParamMap: new BehaviorSubject(convertToParamMap({})) } },
        { provide: Router, useValue: { navigate } },
        { provide: LoginService, useValue: { permissions: signal(perms) } },
      ],
    });
    fixture = TestBed.createComponent(RideMoneyDriversComponent);
    fixture.detectChanges();
  }

  it('shows the city by name and the oldest unpaid date', () => {
    setup();
    const cells = Array.from(fixture.nativeElement.querySelectorAll('tbody tr td') as NodeListOf<HTMLElement>).map((td) => td.textContent!.trim());
    expect(cells).toContain('الرياض');
    expect(cells.some((c) => c.includes('2026'))).toBeTrue();
  });

  it('still opens without the zones list (shows the city code)', () => {
    setup('fail');
    expect(fixture.componentInstance.status()).toBe('ready');
    expect(fixture.componentInstance.city('riyadh')).toBe('riyadh');
  });

  it('TAS-3739: the declarations count opens the captain\'s declarations, without opening the ledger', () => {
    setup(zonesOptions, 2, ['RideFinance.View', 'RideSupport.View']);
    const link = fixture.nativeElement.querySelector('.rm-declarations-link') as HTMLButtonElement;
    expect(link.textContent).toContain('2');
    link.click();
    expect(navigate).toHaveBeenCalledTimes(1);
    expect(navigate.calls.mostRecent().args[0]).toEqual(['../payment-declarations']);
    expect(navigate.calls.mostRecent().args[1]).toEqual(jasmine.objectContaining({ queryParams: { driverId: 'd1' } }));
  });

  it('TAS-3739: the count is plain text when it is 0 or without RideSupport.View', () => {
    setup(zonesOptions, 0, ['RideFinance.View', 'RideSupport.View']);
    expect(fixture.nativeElement.querySelector('.rm-declarations-link')).toBeNull();
    TestBed.resetTestingModule();
    setup(zonesOptions, 3, ['RideFinance.View']);
    expect(fixture.nativeElement.querySelector('.rm-declarations-link')).toBeNull();
    const headers = Array.from(fixture.nativeElement.querySelectorAll('thead th') as NodeListOf<HTMLElement>).map((th) => th.textContent!.trim());
    expect(headers).toContain('d3.ride.money.drivers.cols.declarations');
  });
});

describe('RideMoneyLimitsComponent (TAS-3710): zone limit by city', () => {
  let fixture: ComponentFixture<RideMoneyLimitsComponent>;
  let api: jasmine.SpyObj<RideMoneyApi>;
  const limits = {
    platform: { firstLimitHalalas: 7500, secondLimitHalalas: 15000, maxDebtAgeDays: 7, isDefault: true, warningPercent: 80 },
    zones: [{ zoneCode: 'jeddah', firstLimitHalalas: 5000, secondLimitHalalas: 10000, maxDebtAgeDays: 5 }],
  };

  function setup(options: unknown = zonesOptions) {
    api = makeApi();
    api.limits.and.returnValue(of(limits));
    api.options.and.returnValue(options === 'fail' ? throwError(() => new HttpErrorResponse({ status: 403 })) : of(options as RideMoneyOptions));
    api.saveZoneLimit.and.returnValue(of(limits));
    TestBed.configureTestingModule({
      imports: [RideMoneyLimitsComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideMoneyApi, useValue: api },
        { provide: LoginService, useValue: { permissions: signal(['RideFinance.View', 'RideFinance.Manage']) } },
        { provide: ToastrService, useValue: jasmine.createSpyObj<ToastrService>('ToastrService', ['success', 'error']) },
      ],
    });
    fixture = TestBed.createComponent(RideMoneyLimitsComponent);
    fixture.detectChanges();
  }

  it('lists only the cities without their own limit, and saves the chosen one', () => {
    setup();
    const c = fixture.componentInstance;
    expect(c.freeZones().map((z) => z.code)).toEqual(['riyadh']);
    c.edit('');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('select#rml-zone')).not.toBeNull();
    c.save();
    expect(c.errors().zone).toBe('d3.ride.money.errors.zoneRequired');
    expect(api.saveZoneLimit).not.toHaveBeenCalled();
    c.zoneCode.set('riyadh');
    c.save();
    expect(api.saveZoneLimit).toHaveBeenCalledWith('riyadh', { firstLimitHalalas: 7500, secondLimitHalalas: 15000, maxDebtAgeDays: 7 });
  });

  it('shows the city name in the table', () => {
    setup();
    expect(fixture.nativeElement.querySelector('tbody').textContent).toContain('جدة');
  });

  it('falls back to typing the code without the zones list', () => {
    setup('fail');
    const c = fixture.componentInstance;
    c.edit('');
    fixture.detectChanges();
    expect(fixture.nativeElement.querySelector('input#rml-zone')).not.toBeNull();
    expect(fixture.nativeElement.querySelector('select#rml-zone')).toBeNull();
  });
});

describe('RideDriverLedgerComponent (TAS-3709): payment and adjustment', () => {
  let fixture: ComponentFixture<RideDriverLedgerComponent>;
  let api: jasmine.SpyObj<RideMoneyApi>;
  let toastr: jasmine.SpyObj<ToastrService>;

  function setup(l: RideDriverLedger = ledger()) {
    api = makeApi();
    api.ledger.and.returnValue(of(l));
    toastr = jasmine.createSpyObj<ToastrService>('ToastrService', ['success', 'warning', 'info', 'error']);
    TestBed.configureTestingModule({
      imports: [RideDriverLedgerComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [
        { provide: RideMoneyApi, useValue: api },
        { provide: LoginService, useValue: { permissions: signal(['RideFinance.View', 'RideFinance.Manage']) } },
        { provide: ToastrService, useValue: toastr },
        { provide: ActivatedRoute, useValue: { paramMap: new BehaviorSubject(convertToParamMap({ driverId: 'd1' })) } },
        { provide: Router, useValue: { navigateByUrl: jasmine.createSpy(), url: '/ar/d3/ride/money/captains/d1', getCurrentNavigation: () => null } },
      ],
    });
    fixture = TestBed.createComponent(RideDriverLedgerComponent);
    fixture.detectChanges();
  }

  it('loads the ledger of the captain in the URL', () => {
    setup();
    expect(api.ledger).toHaveBeenCalledWith('d1', 1, 20);
    expect(fixture.nativeElement.querySelector('.rdl-hero')).not.toBeNull();
  });

  it('BUG-5056: a link opened directly shows the captain\'s name, the reports count and who recorded each entry from the ledger', () => {
    const base = ledger();
    setup(ledger({
      driverName: 'كابتن لفين التجريبي',
      cityCode: 'riyadh',
      debt: { ...base.debt, statusText: 'لا يوجد مبلغ يمنعك من العمل.', unpaidReportsLast30Days: 1 },
      entries: {
        items: [{ entryId: 'e1', kindKey: 'driver_payment', text: 'دفعة منك للفين', amountHalalas: 1000, tripId: null, occurredAtUtc: null, reference: null, note: null, recordedBy: 'Super Admin' }],
        page: 1, pageSize: 20, totalCount: 1, hasMore: false,
      },
    }));
    const el: HTMLElement = fixture.nativeElement;
    expect(fixture.componentInstance.driverName()).toBe('كابتن لفين التجريبي');
    expect(el.querySelector('.rs-title')!.textContent).toContain('d3.ride.money.ledger.titleOf');
    expect(el.querySelector('.rdl-avatar')!.textContent!.trim()).not.toBe('؟');
    // The captain's own text never shows to the admin.
    expect(el.querySelector('.rs-sub')!.textContent).not.toContain('يمنعك');
    expect(el.querySelector('tbody')!.textContent).toContain('Super Admin');
    expect(el.querySelector('tbody')!.textContent).not.toContain('d3.ride.money.ledger.system');
    expect(fixture.componentInstance.debt()!.unpaidReportsLast30Days).toBe(1);
  });

  it('BUG-5056: an entry\'s kind reads the admin\'s label, not the captain\'s text', () => {
    setup();
    const t = TestBed.inject(TranslateService);
    t.setTranslation('ar', { d3: { ride: { money: { kind: { driver_payment: 'دفعة من الكابتن للفين' } } } } });
    t.use('ar');
    const e = { entryId: 'e1', kindKey: 'driver_payment', text: 'دفعة منك للفين', amountHalalas: 1000, tripId: null, occurredAtUtc: null, reference: null, note: null, recordedBy: null };
    expect(fixture.componentInstance.kindText(e)).toBe('دفعة من الكابتن للفين');
  });

  it('keeps the same requestId when a failed payment is sent again, and a new one for a new form', () => {
    setup();
    const c = fixture.componentInstance;
    api.addPayment.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    c.openForm('payment');
    const id = c.requestId();
    c.amount.set('150');
    c.submit();
    c.submit();
    expect(api.addPayment.calls.count()).toBe(2);
    expect(api.addPayment.calls.argsFor(0)[1].requestId).toBe(id);
    expect(api.addPayment.calls.argsFor(1)[1].requestId).toBe(id);
    expect(api.addPayment.calls.argsFor(0)[1]).toEqual({ amountHalalas: 15000, reference: null, note: null, requestId: id });
    expect(c.form()).toBe('payment');
    c.closeForm();
    c.openForm('payment');
    expect(c.requestId()).not.toBe(id);
  });

  it('says "already recorded" when the relay answers alreadyRecorded: true', () => {
    setup();
    const c = fixture.componentInstance;
    api.addPayment.and.returnValue(of(ledger({ alreadyRecorded: true })));
    c.openForm('payment');
    c.amount.set('150');
    c.submit();
    expect(toastr.info).toHaveBeenCalledWith('d3.ride.money.alreadyRecorded');
    expect(toastr.success).not.toHaveBeenCalled();
  });

  it('an adjustment needs a note, is never zero, and carries its sign', () => {
    setup();
    const c = fixture.componentInstance;
    api.addAdjustment.and.returnValue(of(ledger()));
    c.openForm('adjustment');
    c.amount.set('0');
    c.submit();
    expect(c.amountError()).toBe('d3.ride.money.errors.amountRequired');
    expect(c.noteError()).toBe('d3.ride.money.errors.adjustmentNote');
    c.amount.set('5');
    c.note.set('فرق عمولة');
    c.submit();
    expect(api.addAdjustment).toHaveBeenCalledWith('d1', jasmine.objectContaining({ amountHalalas: -500, note: 'فرق عمولة' }));
  });

  it('BUG-5057: the header actions can wrap below the title, and the bar labels start on one line', () => {
    setup();
    const el: HTMLElement = fixture.nativeElement;
    const head = el.querySelector('.rdl-head') as HTMLElement;
    expect(getComputedStyle(head).flexWrap).toBe('wrap');
    expect(getComputedStyle(el.querySelector('.rdl-who')!).flexBasis).toBe('320px');
    expect(el.querySelector('.rdl-ticks.is-two')).toBeNull();
    expect(el.querySelectorAll('.rdl-ticks .is-row2').length).toBe(0);
  });

  it('BUG-5057: an overlapping bar label is drawn on the second line', () => {
    setup();
    fixture.componentInstance.tickRows.set([1, 0, 0]);
    fixture.detectChanges();
    const spans = fixture.nativeElement.querySelectorAll('.rdl-ticks > span');
    expect(fixture.nativeElement.querySelector('.rdl-ticks.is-two')).not.toBeNull();
    expect(spans[0].classList).toContain('is-row2');
    expect(spans[1].classList).not.toContain('is-row2');
    expect(spans[2].classList).not.toContain('is-row2');
  });
});

describe('ledgerTickRows (BUG-5057): limits bar labels never overlap', () => {
  // Order: online blocked (far end), cash paused, warning — the measurements from the report.
  it('ar 390: «تنبيه» over «توقف النقد» moves down', () => {
    expect(ledgerTickRows([{ left: 20, right: 80 }, { left: 168, right: 223 }, { left: 212, right: 236 }])).toEqual([0, 0, 1]);
  });

  it('en 390: "Warning" over "Cash paused" moves down', () => {
    expect(ledgerTickRows([{ left: 270, right: 350 }, { left: 165, right: 225 }, { left: 146, right: 187 }])).toEqual([0, 0, 1]);
  });

  it('labels closer than the gap count as overlapping', () => {
    expect(ledgerTickRows([{ left: 0, right: 50 }, { left: 54, right: 90 }])).toEqual([0, 1]);
    expect(ledgerTickRows([{ left: 0, right: 50 }, { left: 54, right: 90 }], 2)).toEqual([0, 0]);
  });

  it('wide screens: labels far apart all stay on the first line (nothing changes)', () => {
    expect(ledgerTickRows([{ left: 1000, right: 1080 }, { left: 520, right: 580 }, { left: 410, right: 455 }])).toEqual([0, 0, 0]);
  });

  it('cash paused near the far end moves down, and warning stays up when it clears both', () => {
    expect(ledgerTickRows([{ left: 270, right: 350 }, { left: 300, right: 360 }, { left: 100, right: 140 }])).toEqual([0, 1, 0]);
  });

  it('a label with no width (not rendered yet) stays on the first line', () => {
    expect(ledgerTickRows([{ left: 0, right: 0 }, { left: 0, right: 0 }, { left: 0, right: 0 }])).toEqual([0, 0, 0]);
  });
});

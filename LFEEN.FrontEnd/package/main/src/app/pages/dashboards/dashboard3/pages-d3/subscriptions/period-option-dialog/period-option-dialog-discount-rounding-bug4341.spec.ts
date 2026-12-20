import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { NEVER } from 'rxjs';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { TablerIconsModule } from 'angular-tabler-icons';
import * as TablerIcons from 'angular-tabler-icons/icons';
import { SubscriptionsService } from '../../../services/subscriptions.service';
import { SubscriptionPeriodOption } from '../interfaces/subscription.model';
import { PeriodOptionDialogComponent, PeriodOptionDialogData } from './period-option-dialog.component';

/**
 * BUG-4341: the «يظهر للتاجر» line in the period dialog showed «خصم 67.6%» (one decimal) while the
 * server saves and returns discountPercent = 68 (Math.Round(…, 0)) and the period card shows «خصم 68%».
 * The preview now rounds like the server: a whole number, an exact .5 to the even neighbour.
 */
describe('Period option dialog: discount percent preview matches the server (BUG-4341)', () => {
  let fixture: ComponentFixture<PeriodOptionDialogComponent>;
  let c: PeriodOptionDialogComponent;

  const setup = (option: SubscriptionPeriodOption | null = null, renderTemplate = false) => {
    const data: PeriodOptionDialogData = { subscriptionServiceId: 7, tiers: [], option, nextDisplayOrder: 1 };
    TestBed.configureTestingModule({
      imports: [PeriodOptionDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TablerIcons), NoopAnimationsModule],
      providers: [
        { provide: MatDialogRef, useValue: { close: jasmine.createSpy('close'), backdropClick: () => NEVER, keydownEvents: () => NEVER } },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: SubscriptionsService, useValue: {} },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['warning', 'error', 'success']) },
      ],
    });
    if (!renderTemplate) {
      TestBed.overrideComponent(PeriodOptionDialogComponent, { set: { template: '' } });
    }
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('ar', { d3: { periodOption: { discountBadge: 'خصم {{percent}}%', merchantSees: 'يظهر للتاجر' } } });
    translate.use('ar');
    fixture = TestBed.createComponent(PeriodOptionDialogComponent);
    c = fixture.componentInstance;
    fixture.detectChanges();
  };

  const fill = (price: number, type: 'Percentage' | 'FixedAmount' | 'none', value: number | null) => {
    c.price = price;
    c.setDiscountType(type);
    c.discountValue = value;
  };

  afterEach(() => fixture?.destroy());

  // ── The reported case ──
  it('price 240 + fixed amount 500 → original 740 and «68», not 67.6 (the server\'s value)', () => {
    setup();
    fill(240, 'FixedAmount', 500);

    expect(c.originalPricePreview).toBe(740);
    expect(c.discountPercentPreview).toBe(68);
  });

  it('editing the saved option (server sent discountPercent 68) shows the same 68 again', () => {
    setup({
      id: 9, subscriptionServiceId: 7, durationInDays: 90, nameAr: '3 شهور', nameEn: '3 Months',
      price: 240, displayOrder: 1, currencyCode: 'SAR',
      discountType: 'FixedAmount', discountValue: 500, discountPercent: 68,
    } as unknown as SubscriptionPeriodOption);

    expect(c.discountPercentPreview).toBe(68);
  });

  it('the rendered preview badge reads «خصم 68%» with no decimal', () => {
    setup(null, true);
    fill(240, 'FixedAmount', 500);
    fixture.detectChanges();

    const badge = (fixture.nativeElement as HTMLElement).querySelector('.preview-badge');
    expect(badge).withContext('preview badge is shown').not.toBeNull();
    const text = badge!.textContent!.trim();
    expect(text).toContain('68');
    expect(text).not.toContain('67');
    expect(text).not.toMatch(/[.,٫]\d/);
  });

  // ── Fractional percentages typed by the admin ──
  it('a fractional percent (12.4%) previews as the whole number the server saves (12)', () => {
    setup();
    fill(100, 'Percentage', 12.4);
    expect(c.discountPercentPreview).toBe(12);
  });

  it('an exact .5 rounds to the even number, like .NET Math.Round: 12.5 → 12, 13.5 → 14', () => {
    setup();
    fill(87.5, 'Percentage', 12.5); // original 100 → exactly 12.5
    expect(c.originalPricePreview).toBe(100);
    expect(c.discountPercentPreview).toBe(12);

    fill(86.5, 'Percentage', 13.5); // original 100 → exactly 13.5
    expect(c.discountPercentPreview).toBe(14);
  });

  it('99.99% shows 100, the same as the card would show from the server', () => {
    setup();
    fill(1, 'Percentage', 99.99);
    expect(c.discountPercentPreview).toBe(100);
  });

  // ── Unchanged behaviour ──
  it('unchanged: a whole percent still previews as itself (30% on 70 → original 100, 30)', () => {
    setup();
    fill(70, 'Percentage', 30);
    expect(c.originalPricePreview).toBe(100);
    expect(c.discountPercentPreview).toBe(30);
  });

  it('unchanged: no discount, an empty value or an invalid one shows no preview', () => {
    setup();
    fill(240, 'none', null);
    expect(c.originalPricePreview).toBeNull();
    expect(c.discountPercentPreview).toBeNull();

    fill(240, 'FixedAmount', null);
    expect(c.discountPercentPreview).toBeNull();

    fill(240, 'Percentage', 100); // percent must be < 100
    expect(c.discountError).toBe('d3.periodOption.errors.discountPercentMax');
    expect(c.discountPercentPreview).toBeNull();

    fill(0, 'FixedAmount', 500); // invalid price
    expect(c.discountPercentPreview).toBeNull();
  });

  it('unchanged: the request body still carries the typed price and discount, not the percent', () => {
    setup();
    fill(240, 'FixedAmount', 500);
    expect(c.discountType).toBe('FixedAmount');
    expect(c.discountValue).toBe(500);
    expect(c.price).toBe(240);
  });
});

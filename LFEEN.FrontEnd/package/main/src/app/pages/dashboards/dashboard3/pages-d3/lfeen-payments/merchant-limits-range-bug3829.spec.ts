import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { LfeenPaymentsService } from '../../services/lfeen-payments.service';
import { LoginService } from '../../services/login/login.service';
import { CopyService } from '../../services/copy.service';
import { LpMerchantDetailsComponent } from './merchant-details/merchant-details.component';
import { LIMIT_MAX_HALALAS, LIMIT_MIN_HALALAS, LimitsRequest, PayMerchant, isLimitInRange } from './lfeen-payments.model';

/**
 * BUG-3829 — «تعديل الحدود» checks the API's range (1–1,000,000 riyals, core PayMerchantRules)
 * before sending: a wrong field is marked under itself with the range, and nothing is sent.
 * The merchant's current value is never blocked (it isn't sent), and a 400 that still comes back
 * names the range instead of the generic "check the fields".
 */
describe('Merchant amount limits follow the API range (BUG-3829)', () => {
  describe('isLimitInRange', () => {
    it('takes 1 to 1,000,000 riyals (100 to 100,000,000 halalas), nothing outside', () => {
      expect(LIMIT_MIN_HALALAS).toBe(100);
      expect(LIMIT_MAX_HALALAS).toBe(100_000_000);
      expect(isLimitInRange(100)).toBeTrue();
      expect(isLimitInRange(100_000_000)).toBeTrue();
      expect(isLimitInRange(5_000_000)).toBeTrue();
      expect(isLimitInRange(99)).toBeFalse();            // 0.99 riyal
      expect(isLimitInRange(50)).toBeFalse();            // 0.5 riyal (the report)
      expect(isLimitInRange(100_000_001)).toBeFalse();   // 1,000,000.01 riyals
      expect(isLimitInRange(200_000_000)).toBeFalse();   // 2,000,000 riyals (the report)
      expect(isLimitInRange(0)).toBeFalse();
      expect(isLimitInRange(null)).toBeFalse();
      expect(isLimitInRange(undefined)).toBeFalse();
    });
  });

  describe('limits form', () => {
    const AR = {
      d3: { lfeenPayments: {
        limits: {
          invalid: 'أدخل مبلغًا بين {{min}} و{{max}} ريال، بحد أقصى منزلتين عشريتين.',
          rejected: 'لم تُحفظ الحدود: يجب أن يكون كل حد بين {{min}} و{{max}} ريال.',
          required: 'هذا الحقل مطلوب، فلا يمكن إلغاء الحد.',
        },
        errors: { merchantInvalid: 'البيانات المرسلة غير صحيحة. راجع الحقول وحاول مرة أخرى.' },
      } },
    };
    const EN = {
      d3: { lfeenPayments: { limits: { invalid: 'Enter an amount between {{min}} and {{max}} SAR, with at most two decimals.' } } },
    };

    const base: PayMerchant = {
      id: '3f2b6c1e-8a4d-4f7e-9b21-6d5c0a7e4b19', status: 'active', // a real merchant id is a GUID (BUG-5323) displayNameAr: 'متجر اختبار لفين', displayNameEn: 'Lfeen QA Store', legalName: 'متجر اختبار لفين',
      crNumber: '1010123456', reference: 'lfeen-qa-store', publicId: 'mer_1', maxAmount: 5_000_000, maxAmountLink: 2_000_000,
    } as PayMerchant;

    let sent: LimitsRequest[];
    let reply: () => any;

    function setup(merchant: PayMerchant = base, lang = 'ar') {
      sent = [];
      reply = () => of({ ...merchant, ...sent[sent.length - 1] });
      TestBed.configureTestingModule({
        imports: [LpMerchantDetailsComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
        providers: [
          provideRouter([]),
          { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ merchantId: merchant.id })) } },
          {
            provide: LfeenPaymentsService, useValue: {
              merchant: () => of(merchant),
              client: () => of(null),
              setLimits: (_id: string, body: LimitsRequest) => { sent.push(body); return reply(); },
            },
          },
          { provide: LoginService, useValue: { permissions: signal(['lfeenpayments.merchants.manage']) } },
          { provide: CopyService, useValue: { copy: () => true } },
        ],
      });
      const t = TestBed.inject(TranslateService);
      t.setTranslation('ar', AR);
      t.setTranslation('en', EN);
      t.use(lang);
      const fixture = TestBed.createComponent(LpMerchantDetailsComponent);
      fixture.detectChanges();
      const c = fixture.componentInstance;
      c.editLimits();
      fixture.detectChanges();
      return { fixture, c, el: fixture.nativeElement as HTMLElement };
    }

    const type = (fixture: any, c: LpMerchantDetailsComponent, amount: string, link: string) => {
      c.maxAmountText = amount;
      c.maxAmountLinkText = link;
      fixture.detectChanges();
    };
    const input = (el: HTMLElement, i: number) => el.querySelectorAll<HTMLInputElement>('.lp-field input')[i];
    const saveBtn = (el: HTMLElement) => el.querySelector<HTMLButtonElement>('.dt-save .dt-primary')!;

    it('the report: 0.5 and 2,000,000 are both marked under their own field with the range, and nothing is sent', () => {
      const { fixture, c, el } = setup();
      type(fixture, c, '0.5', '2000000');

      expect(c.maxAmountInvalid).toBeTrue();
      expect(c.maxAmountLinkInvalid).toBeTrue();
      expect(el.querySelector('[data-limit-error="maxAmount"]')!.textContent).toContain('بين 1 و1,000,000 ريال');
      expect(el.querySelector('[data-limit-error="maxAmountLink"]')!.textContent).toContain('بين 1 و1,000,000 ريال');
      expect(input(el, 0).classList.contains('is-invalid')).toBeTrue();
      expect(input(el, 0).getAttribute('aria-invalid')).toBe('true');
      expect(input(el, 1).classList.contains('is-invalid')).toBeTrue();
      expect(input(el, 1).getAttribute('aria-invalid')).toBe('true');
      expect(saveBtn(el).disabled).toBeTrue();

      c.saveLimits();
      expect(sent).toEqual([]);
    });

    it('marks only the wrong field', () => {
      const { fixture, c, el } = setup();
      type(fixture, c, '1500', '1000000.01');
      expect(el.querySelector('[data-limit-error="maxAmount"]')).toBeNull();
      expect(input(el, 0).getAttribute('aria-invalid')).toBe('false');
      expect(el.querySelector('[data-limit-error="maxAmountLink"]')).not.toBeNull();
      expect(saveBtn(el).disabled).toBeTrue();
    });

    it('takes the edges 1 and 1,000,000 and sends them in halalas', () => {
      const { fixture, c, el } = setup();
      type(fixture, c, '1', '1,000,000');
      expect(c.limitsBlocked).toBeFalse();
      expect(saveBtn(el).disabled).toBeFalse();
      c.saveLimits();
      expect(sent).toEqual([{ maxAmount: 100, maxAmountLink: 100_000_000 }]);
    });

    it('still takes Arabic digits inside the range (٥٠٠ ريال)', () => {
      const { fixture, c } = setup();
      type(fixture, c, '٥٠٠', '20000');
      expect(c.limitsBlocked).toBeFalse();
      c.saveLimits();
      expect(sent).toEqual([{ maxAmount: 50_000 }]);
    });

    it('keeps the old messages: bad format, and emptying a limit the merchant has', () => {
      const { fixture, c, el } = setup();
      type(fixture, c, '1.234', '');
      expect(c.maxAmountInvalid).toBeTrue();
      expect(c.maxAmountLinkMissing).toBeTrue();
      expect(c.maxAmountLinkInvalid).toBeFalse();
      expect(el.textContent).toContain('هذا الحقل مطلوب');
    });

    it("doesn't block a current value that is outside the range (it isn't sent)", () => {
      const legacy = { ...base, maxAmount: 50, maxAmountLink: 2_000_000 } as PayMerchant; // 0.5 riyal set before the rule
      const { fixture, c } = setup(legacy);
      expect(c.maxAmountText).toBe('0.5');
      expect(c.maxAmountInvalid).toBeFalse();
      type(fixture, c, '0.5', '30000');
      expect(c.limitsBlocked).toBeFalse();
      c.saveLimits();
      expect(sent).toEqual([{ maxAmountLink: 3_000_000 }]);
      // …but changing it to another wrong amount is caught.
      c.editLimits();
      type(fixture, c, '0.75', '30000');
      expect(c.maxAmountInvalid).toBeTrue();
    });

    it('a PAY_MERCHANT_INVALID that still comes back names the range, not "check the fields"', () => {
      const { fixture, c, el } = setup();
      reply = () => throwError(() => new HttpErrorResponse({
        status: 400, error: { success: false, errorCode: 'PAY_MERCHANT_INVALID', message: 'Limits are halalas between 100 and 100000000.' },
      }));
      type(fixture, c, '2000', '20000');
      c.saveLimits();
      fixture.detectChanges();
      expect(sent.length).toBe(1);
      expect(c.limitsError).toContain('بين 1 و1,000,000 ريال');
      expect(c.limitsError).not.toContain('البيانات المرسلة');
      expect(el.querySelector('p.lp-error[role="alert"]')!.textContent).toContain('لم تُحفظ الحدود');
    });

    it('shows the range in English too', () => {
      const { fixture, c, el } = setup(base, 'en');
      type(fixture, c, '0.5', '20000');
      expect(el.querySelector('[data-limit-error="maxAmount"]')!.textContent).toContain('between 1 and 1,000,000 SAR');
    });
  });
});

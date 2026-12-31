import { TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Observable, of, throwError } from 'rxjs';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { LfeenPaymentsService } from '../../services/lfeen-payments.service';
import { LoginService } from '../../services/login/login.service';
import { CopyService } from '../../services/copy.service';
import { LpMerchantDetailsComponent } from './merchant-details/merchant-details.component';
import { LpClientDetailsComponent } from './client-details/client-details.component';
import { PayClient, PayMerchant } from './lfeen-payments.model';

/**
 * BUG-5323 — a merchant / system link whose id isn't a GUID (the merchant's publicId mer_…, abc)
 * got the Admin API's bare route 404 (guid constraint, no errorCode), which the page read as
 * «بوابة دفع لفين غير مفعّلة». Such an id can never exist, so the page now says «غير موجود»
 * without calling the API. A GUID keeps every old path: found, PAY_*_NOT_FOUND, and a bare 404
 * (the module really off) still reads as off.
 */
describe('Lfeen Payments details: an id that is not a GUID reads as not found (BUG-5323)', () => {
  const GUID = '3f2b6c1e-8a4d-4f7e-9b21-6d5c0a7e4b19';
  const ZERO = '00000000-0000-0000-0000-000000000000';
  const AR = {
    d3: { lfeenPayments: {
      moduleOff: 'بوابة دفع لفين غير مفعّلة',
      errors: { merchantNotFound: 'التاجر غير موجود', clientNotFound: 'النظام غير موجود' },
    } },
  };
  const notFound = (code?: string) => throwError(() => new HttpErrorResponse({
    status: 404, error: code ? { success: false, errorCode: code } : { success: false, message: 'الصفحة أو المورد المطلوب غير موجود.' },
  }));

  function setup<T>(component: new (...a: any[]) => T, param: Record<string, string>, service: Record<string, any>) {
    TestBed.configureTestingModule({
      imports: [component as any, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap(param)) } },
        { provide: LfeenPaymentsService, useValue: service },
        { provide: LoginService, useValue: { permissions: signal(['lfeenpayments.merchants.manage', 'lfeenpayments.clients.manage']) } },
        { provide: CopyService, useValue: { copy: () => true } },
      ],
    });
    const t = TestBed.inject(TranslateService);
    t.setTranslation('ar', AR);
    t.use('ar');
    const fixture = TestBed.createComponent(component);
    fixture.detectChanges();
    return { c: fixture.componentInstance as any, el: fixture.nativeElement as HTMLElement };
  }

  describe('merchant details', () => {
    const merchant = { id: GUID, status: 'active', displayNameAr: 'متجر', publicId: 'mer_3wlBQr56hLXt8Jks' } as PayMerchant;
    const run = (id: string, reply: () => Observable<unknown>) => {
      const service = { merchant: jasmine.createSpy('merchant').and.callFake(reply), client: () => of(null) };
      return { ...setup(LpMerchantDetailsComponent, { merchantId: id }, service), service };
    };

    for (const id of ['mer_3wlBQr56hLXt8Jks', 'abc', `${GUID}x`]) {
      it(`"${id}" → «التاجر غير موجود», no request, no retry button`, () => {
        const { c, el, service } = run(id, () => notFound());
        expect(service.merchant).not.toHaveBeenCalled();
        expect(c.loading).toBeFalse();
        expect(c.loadState).toBe('notFound');
        expect(el.textContent).toContain('التاجر غير موجود');
        expect(el.textContent).not.toContain('غير مفعّلة');
      });
    }

    it('a GUID still loads the merchant (upper case too)', () => {
      const { c, service } = run(GUID.toUpperCase(), () => of(merchant));
      expect(service.merchant).toHaveBeenCalledOnceWith(GUID.toUpperCase());
      expect(c.loadState).toBe('loaded');
    });

    it('a GUID with PAY_MERCHANT_NOT_FOUND is still «غير موجود»', () => {
      expect(run(ZERO, () => notFound('PAY_MERCHANT_NOT_FOUND')).c.loadState).toBe('notFound');
    });

    it('a GUID with a bare 404 (module really off) still reads as off', () => {
      expect(run(GUID, () => notFound()).c.loadState).toBe('off');
    });
  });

  describe('system (client) details', () => {
    const client = { id: GUID, name: 'نظام', clientId: 'lfc_1', status: 'Active', scopes: [], secrets: [] } as unknown as PayClient;
    const run = (id: string, reply: () => Observable<unknown>) => {
      const service = {
        client: jasmine.createSpy('client').and.callFake(reply),
        allMerchants: jasmine.createSpy('allMerchants').and.returnValue(of([])),
      };
      return { ...setup(LpClientDetailsComponent, { clientId: id }, service), service };
    };

    for (const id of ['abc', 'lfc_1']) {
      it(`"${id}" → «النظام غير موجود», no request (merchants either)`, () => {
        const { c, el, service } = run(id, () => notFound());
        expect(service.client).not.toHaveBeenCalled();
        expect(service.allMerchants).not.toHaveBeenCalled();
        expect(c.loadState).toBe('notFound');
        expect(el.textContent).toContain('النظام غير موجود');
        expect(el.textContent).not.toContain('غير مفعّلة');
      });
    }

    it('a GUID still loads the system and its merchants', () => {
      const { c, service } = run(GUID, () => of(client));
      expect(service.client).toHaveBeenCalledOnceWith(GUID);
      expect(service.allMerchants).toHaveBeenCalledOnceWith(GUID);
      expect(c.loadState).toBe('loaded');
    });

    it('a GUID with PAY_CLIENT_NOT_FOUND is still «غير موجود»', () => {
      expect(run(ZERO, () => notFound('PAY_CLIENT_NOT_FOUND')).c.loadState).toBe('notFound');
    });

    it('a GUID with a bare 404 (module really off) still reads as off', () => {
      expect(run(GUID, () => notFound()).c.loadState).toBe('off');
    });
  });
});

import { ComponentFixture, TestBed } from '@angular/core/testing';
import { NgZone, Type } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import * as TablerIcons from 'angular-tabler-icons/icons';
import { ToastrService } from 'ngx-toastr';
import { NEVER, Subject, of, throwError } from 'rxjs';

import { PlatformSettingsComponent } from '../pages-d3/platform-settings/platform-settings.component';
import { PlatformSettingsService } from '../services/platform-settings.service';
import { LoginService } from '../services/login/login.service';
import { SubscriptionsService } from '../services/subscriptions.service';
import { PricingRowDialogComponent } from '../pages-d3/subscriptions/pricing-row-dialog/pricing-row-dialog.component';
import { PeriodOptionDialogComponent } from '../pages-d3/subscriptions/period-option-dialog/period-option-dialog.component';
import { IntegrationFieldDialogComponent } from '../pages-d3/subscriptions/integration-field-dialog/integration-field-dialog.component';
import {
  CreateDiscountCodeDialogComponent,
} from '../pages-d3/subscriptions/subscription-discount-codes/create-discount-code-dialog/create-discount-code-dialog.component';
import { CallScriptDialogComponent } from '../pages-d3/call-scripts/components/call-script-dialog/call-script-dialog.component';
import { CallScriptsService } from '../pages-d3/call-scripts/services/call-scripts.service';
import { CoreService } from 'src/app/services/core.service';
import { SanctionActionDialogComponent } from 'src/app/components/dashboard3/sanctions/sanction-action-dialog/sanction-action-dialog.component';
import { SanctionLiftDialogComponent } from 'src/app/components/dashboard3/sanctions/sanction-lift-dialog/sanction-lift-dialog.component';
import { SanctionsService } from '../services/sanctions.service';
import { DemoAccountsService } from '../services/demo-accounts.service';
import { ChangePasswordDialogComponent } from '../pages-d3/profile/components/change-password-dialog/change-password-dialog.component';
import { FeatureSwitchConfirmComponent } from '../pages-d3/feature-switches/feature-switch-confirm/feature-switch-confirm.component';
import { FeatureSwitchesService } from '../services/feature-switches.service';
import { FEATURE_SWITCH_NOTE_MAX } from '../pages-d3/feature-switches/feature-switches.model';

const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/**
 * BUG-4210: every dialog named in the report — a wrong value marks its field
 * (aria-invalid="true"), links it to a message (aria-describedby → id) that is announced
 * (role="alert"), and a refused submit puts focus on the first wrong field.
 * (Ban, cancellation and eSIM refunds are in field-error.bug4210.spec.ts.)
 */
describe('BUG-4210 — every dialog in the report', () => {
  function configure(providers: unknown[], data: unknown = {}) {
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), TablerIconsModule.pick(TablerIcons)],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        { provide: MatDialogRef, useValue: { close: jasmine.createSpy('close'), backdropClick: () => NEVER, keydownEvents: () => NEVER } },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning', 'info']) },
        ...(providers as never[]),
      ],
    });
  }

  function render<T>(type: Type<T>): ComponentFixture<T> {
    const fixture = TestBed.createComponent(type);
    fixture.detectChanges();
    return fixture;
  }

  function el(fixture: ComponentFixture<unknown>, selector: string): HTMLElement {
    const found = fixture.nativeElement.querySelector(selector) as HTMLElement | null;
    if (!found) throw new Error(`not rendered: ${selector}`);
    return found;
  }

  /** The field is marked and linked to an announced message with that id. */
  function expectLinked(fixture: ComponentFixture<unknown>, fieldSelector: string, errorId: string) {
    const field = el(fixture, fieldSelector);
    expect(field.getAttribute('aria-invalid')).withContext(`${fieldSelector} aria-invalid`).toBe('true');
    expect((field.getAttribute('aria-describedby') ?? '').split(' ')).withContext(`${fieldSelector} aria-describedby`).toContain(errorId);
    const msg = el(fixture, `#${errorId}`);
    expect(msg.getAttribute('role')).withContext(`#${errorId} role`).toBe('alert');
  }

  function expectClean(fixture: ComponentFixture<unknown>, fieldSelector: string) {
    const field = el(fixture, fieldSelector);
    expect(field.getAttribute('aria-invalid')).withContext(`${fieldSelector} aria-invalid`).not.toBe('true');
    expect(field.getAttribute('aria-describedby') ?? '').withContext(`${fieldSelector} aria-describedby`).not.toContain('-err');
  }

  // ── Platform settings (a page) ──
  describe('platform settings', () => {
    let fixture: ComponentFixture<PlatformSettingsComponent>;

    beforeEach(() => {
      configure([
        { provide: LoginService, useValue: { permissions: () => ['settings.manage'] } },
        {
          provide: PlatformSettingsService,
          useValue: {
            getGeneral: () => of({ platformName: 'Lfeen', platformUrl: 'https://lfeen.com', supportEmail: 's@lfeen.com', timeZone: 'Asia/Riyadh', updatedAt: null }),
            getPlatformNotifications: () => of([]),
            getReviewReward: () => throwError(() => new HttpErrorResponse({ status: 403 })),
            updateGeneral: jasmine.createSpy('updateGeneral').and.returnValue(NEVER),
          },
        },
      ]);
      fixture = render(PlatformSettingsComponent);
    });
    afterEach(() => fixture.destroy());

    it('empty name + Save: the name is marked, linked and focused; nothing sent', async () => {
      const name = el(fixture, '#platformName') as HTMLInputElement;
      name.value = '';
      name.dispatchEvent(new Event('input'));
      fixture.detectChanges();
      const save = el(fixture, '.save-btn') as HTMLButtonElement;
      save.focus();
      save.click();
      fixture.detectChanges();
      await wait(0);
      expectLinked(fixture, '#platformName', 'platformName-err');
      expect(document.activeElement).toBe(name);
      expect(TestBed.inject(PlatformSettingsService).updateGeneral).not.toHaveBeenCalled();
    });
  });

  // ── Subscriptions: errors show while typing and keep Save disabled ──
  describe('pricing row', () => {
    let fixture: ComponentFixture<PricingRowDialogComponent>;
    beforeEach(() => {
      configure([{ provide: SubscriptionsService, useValue: {} }], { subscriptionServiceId: 1, tiers: [], activeRates: [] });
      fixture = render(PricingRowDialogComponent);
    });
    afterEach(() => fixture.destroy());

    it('price 0 and a cap below it are marked and linked; fixing them clears the marks', () => {
      fixture.componentInstance.usageUnitPrice = 0;
      fixture.componentInstance.usageMaxFeeAmount = -1;
      fixture.detectChanges();
      expectLinked(fixture, '#pr-unit', 'pr-unit-err');
      expectLinked(fixture, '#pr-cap', 'pr-cap-err');
      fixture.componentInstance.usageUnitPrice = 5;
      fixture.componentInstance.usageMaxFeeAmount = 10;
      fixture.detectChanges();
      expectClean(fixture, '#pr-unit');
      expectClean(fixture, '#pr-cap');
    });
  });

  describe('period option', () => {
    let fixture: ComponentFixture<PeriodOptionDialogComponent>;
    beforeEach(() => {
      configure([{ provide: SubscriptionsService, useValue: {} }], { subscriptionServiceId: 1, tiers: [], option: null, nextDisplayOrder: 1 });
      fixture = render(PeriodOptionDialogComponent);
    });
    afterEach(() => fixture.destroy());

    it('duration, price, order and discount are each tied to their own message', () => {
      const c = fixture.componentInstance;
      c.durationInDays = 1.5;
      c.price = 0;
      c.displayOrder = -1;
      c.setDiscountType('Percentage');
      c.discountValue = 100;
      fixture.detectChanges();
      expectLinked(fixture, '#po-days', 'po-days-err');
      expectLinked(fixture, '#po-price', 'po-price-err');
      expectLinked(fixture, '#po-order', 'po-order-err');
      expectLinked(fixture, '#po-discount', 'po-discount-err');
    });
  });

  describe('integration field', () => {
    let fixture: ComponentFixture<IntegrationFieldDialogComponent>;
    beforeEach(() => {
      configure([{ provide: SubscriptionsService, useValue: {} }], { subscriptionServiceId: 1, existingKeys: ['user'] });
      fixture = render(IntegrationFieldDialogComponent);
    });
    afterEach(() => fixture.destroy());

    it('a key already used is marked and linked', () => {
      fixture.componentInstance.key = 'user';
      fixture.detectChanges();
      expectLinked(fixture, '#if-key', 'if-key-err');
    });
  });

  describe('discount code', () => {
    let fixture: ComponentFixture<CreateDiscountCodeDialogComponent>;
    beforeEach(() => {
      configure([{ provide: SubscriptionsService, useValue: {} }], { services: [], periodOptions: null });
      fixture = render(CreateDiscountCodeDialogComponent);
    });
    afterEach(() => fixture.destroy());

    it('code, value, applies-to and redemptions are each tied to their own message', () => {
      const c = fixture.componentInstance as unknown as Record<string, unknown>;
      c['code'] = 'BAD CODE!';
      c['discountValue'] = 0;
      c['appliesToSubscriptionFee'] = false;
      c['appliesToSetupFee'] = false;
      c['maxRedemptions'] = 0;
      fixture.detectChanges();
      expectLinked(fixture, '#dc-code', 'dc-code-err');
      expectLinked(fixture, '#dc-value', 'dc-value-err');
      expectLinked(fixture, '#dc-max', 'dc-max-err');
      const boxes = fixture.nativeElement.querySelectorAll('.check-row input') as NodeListOf<HTMLInputElement>;
      boxes.forEach(b => {
        expect(b.getAttribute('aria-invalid')).toBe('true');
        expect(b.getAttribute('aria-describedby')).toBe('dc-applies-err');
      });
    });
  });

  // ── Call script: reactive form, refused save ──
  describe('call script', () => {
    let fixture: ComponentFixture<CallScriptDialogComponent>;
    beforeEach(() => {
      configure([
        { provide: CallScriptsService, useValue: {} },
        { provide: CoreService, useValue: { getOptionsSignal: () => () => ({ dir: 'rtl' }) } },
      ], { scenarios: ['Welcome', 'AfterHours'] });
      fixture = render(CallScriptDialogComponent);
    });
    afterEach(() => fixture.destroy());

    it('empty form + Create: fields marked and linked, focus on the scenario choice', async () => {
      const zone = TestBed.inject(NgZone);
      const save = el(fixture, '.cxd-btn.is-ink') as HTMLButtonElement;
      save.focus();
      zone.run(() => save.click());
      fixture.detectChanges();
      await wait(0);
      const group = el(fixture, '.cxd-choice[role="radiogroup"]');
      expect(group.getAttribute('aria-invalid')).toBe('true');
      expect(group.getAttribute('aria-describedby')).toBe('cs-scenario-err');
      expect(el(fixture, '#cs-scenario-err').getAttribute('role')).toBe('alert');
      expect(group.contains(document.activeElement)).withContext('focus inside the scenario choice').toBeTrue();
      expectLinked(fixture, 'input[formControlName="audioFileUrl"]', 'cs-audio-err');
      expectLinked(fixture, 'input[formControlName="digit"]', 'cs-digit-err-0');
      expectLinked(fixture, 'input[formControlName="description"]', 'cs-desc-err-0');
    });
  });

  // ── Sanctions: field errors come from the server ──
  describe('sanction action', () => {
    let fixture: ComponentFixture<SanctionActionDialogComponent>;
    let create: Subject<unknown>;

    beforeEach(() => {
      create = new Subject();
      configure([
        { provide: LoginService, useValue: { permissions: () => [], sidebar: () => [] } },
        { provide: DemoAccountsService, useValue: {} },
        {
          provide: SanctionsService,
          useValue: {
            preview: () => of({ level: 'Warning', bookingsCount: 0, refundTotal: 0, currencyCode: 'SAR', staysInProgress: 0,
              payoutsWillBeHeld: false, payoutsAlreadyOnHold: false, alsoHostMember: false, currentSanction: null }),
            create: () => create,
          },
        },
      ], { target: { type: 'Merchant', id: 1, name: 'Host' } });
      fixture = render(SanctionActionDialogComponent);
      fixture.componentInstance.selectLevel('Warning');
      fixture.componentInstance.reason = 'x';
      fixture.detectChanges();
    });
    afterEach(() => fixture.destroy());

    it('SANCTION_REASON_REQUIRED: the reason is marked, linked and focused', async () => {
      const confirm = el(fixture, '.sx-confirm') as HTMLButtonElement;
      confirm.focus();
      confirm.click();
      fixture.detectChanges();
      create.error(new HttpErrorResponse({ status: 400, error: { errorCode: 'SANCTION_REASON_REQUIRED' } }));
      await wait(0);
      expectLinked(fixture, '#sx-reason', 'sx-reason-err');
      expect(document.activeElement).toBe(el(fixture, '#sx-reason'));
    });
  });

  describe('sanction lift', () => {
    let fixture: ComponentFixture<SanctionLiftDialogComponent>;
    let lift: Subject<unknown>;

    beforeEach(() => {
      lift = new Subject();
      configure([{ provide: SanctionsService, useValue: { lift: () => lift } }], {
        mode: 'lift',
        target: { type: 'Merchant', id: 1, name: 'Host' },
        sanction: { id: 9, level: 'Ban', bookingsAction: 'Keep', cancelledBookingsCount: 0 },
      });
      fixture = render(SanctionLiftDialogComponent);
      fixture.componentInstance.reason = 'x';
      fixture.detectChanges();
    });
    afterEach(() => fixture.destroy());

    it('SANCTION_REASON_REQUIRED: the reason is marked, linked and focused', async () => {
      const confirm = el(fixture, '.sx-confirm') as HTMLButtonElement;
      confirm.focus();
      confirm.click();
      fixture.detectChanges();
      lift.error(new HttpErrorResponse({ status: 400, error: { errorCode: 'SANCTION_REASON_REQUIRED' } }));
      await wait(0);
      expectLinked(fixture, '#sx-lift-reason', 'sx-lift-reason-err');
      expect(document.activeElement).toBe(el(fixture, '#sx-lift-reason'));
    });
  });

  // ── Change password: matInput — the case QA reopened ──
  describe('change password (matInput)', () => {
    let fixture: ComponentFixture<ChangePasswordDialogComponent>;

    beforeEach(() => {
      configure([{ provide: LoginService, useValue: { changePassword: () => NEVER } }]);
      fixture = render(ChangePasswordDialogComponent);
    });
    afterEach(() => fixture.destroy());

    it('the three fields touched while empty: each aria-invalid="true" and linked to «مطلوب»', () => {
      fixture.componentInstance.form.markAllAsTouched();
      fixture.detectChanges();
      expectLinked(fixture, '#cp-current', 'cp-current-err');
      expectLinked(fixture, '#cp-new', 'cp-new-err');
      expectLinked(fixture, '#cp-confirm', 'cp-confirm-err');
      expect(el(fixture, '#cp-new').getAttribute('aria-describedby')!.split(' ')).withContext('rules kept').toContain('cp-rules');
    });

    it('passwords don\'t match: confirm is aria-invalid="true", and goes back once they match', () => {
      const form = fixture.componentInstance.form;
      form.patchValue({ currentPassword: 'Old@12345', newPassword: 'Xyz12345!', confirmPassword: 'Xyz12345?' });
      form.get('confirmPassword')!.markAsDirty();
      fixture.detectChanges();
      expectLinked(fixture, '#cp-confirm', 'cp-confirm-err');

      form.patchValue({ confirmPassword: 'Xyz12345!' });
      fixture.detectChanges();
      expect(el(fixture, '#cp-confirm').getAttribute('aria-invalid')).toBe('false');
      expect(el(fixture, '#cp-confirm').getAttribute('aria-describedby') ?? '').not.toContain('cp-confirm-err');
    });

    it('the look is unchanged: a mismatch alone doesn\'t turn the field red', () => {
      const form = fixture.componentInstance.form;
      form.patchValue({ currentPassword: 'Old@12345', newPassword: 'Xyz12345!', confirmPassword: 'Xyz12345?' });
      form.get('confirmPassword')!.markAsDirty();
      fixture.detectChanges();
      const confirmField = el(fixture, '#cp-confirm').closest('mat-form-field')!;
      expect(confirmField.classList).not.toContain('mat-form-field-invalid');
    });
  });

  // ── Feature switch: the note's only "error" is going over the limit ──
  describe('feature switch confirm', () => {
    it('a note over the limit is marked and linked to the counter', () => {
      configure([{ provide: FeatureSwitchesService, useValue: { get: () => NEVER } }]);
      const fixture = TestBed.createComponent(FeatureSwitchConfirmComponent);
      fixture.componentRef.setInput('feature', { key: 'bookings', nameAr: 'الحجوزات', nameEn: 'Bookings', offEffectAr: '', offEffectEn: '', serverReady: true });
      fixture.componentInstance.note = 'a'.repeat(FEATURE_SWITCH_NOTE_MAX + 1);
      fixture.detectChanges();
      const note = el(fixture, '.fc-note textarea');
      expect(note.getAttribute('aria-invalid')).toBe('true');
      expect(note.getAttribute('aria-describedby')).toBe('fc-note-count');
      fixture.destroy();
    });
  });
});

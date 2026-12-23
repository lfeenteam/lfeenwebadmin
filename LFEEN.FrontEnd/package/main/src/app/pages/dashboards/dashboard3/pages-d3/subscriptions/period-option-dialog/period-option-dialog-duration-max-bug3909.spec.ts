import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { NEVER, of } from 'rxjs';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { TablerIconsModule } from 'angular-tabler-icons';
import * as TablerIcons from 'angular-tabler-icons/icons';
import { SubscriptionsService } from '../../../services/subscriptions.service';
import { SubscriptionPeriodOption } from '../interfaces/subscription.model';
import { DURATION_MAX_DAYS, PeriodOptionDialogComponent, PeriodOptionDialogData } from './period-option-dialog.component';

/**
 * BUG-3909: «المدة بالأيام» had no upper bound, so a typo like 3650000 (for 365) was sent and, before
 * the core cap, saved — then activation's AddDays threw after the merchant paid. The core now refuses
 * more than 3650 days; the dialog mirrors it so the value is refused while typing, not after Save.
 */
describe('Period option dialog: duration upper bound (BUG-3909)', () => {
  let fixture: ComponentFixture<PeriodOptionDialogComponent>;
  let c: PeriodOptionDialogComponent;
  let service: jasmine.SpyObj<SubscriptionsService>;

  const setup = (option: SubscriptionPeriodOption | null = null, renderTemplate = false) => {
    const data: PeriodOptionDialogData = { subscriptionServiceId: 7, tiers: [], option, nextDisplayOrder: 1 };
    service = jasmine.createSpyObj('SubscriptionsService', ['createPeriodOption', 'updatePeriodOption']);
    service.createPeriodOption.and.returnValue(of({} as SubscriptionPeriodOption));
    service.updatePeriodOption.and.returnValue(of({} as SubscriptionPeriodOption));
    TestBed.configureTestingModule({
      imports: [PeriodOptionDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TablerIcons), NoopAnimationsModule],
      providers: [
        { provide: MatDialogRef, useValue: { close: jasmine.createSpy('close'), backdropClick: () => NEVER, keydownEvents: () => NEVER } },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: SubscriptionsService, useValue: service },
        { provide: ToastrService, useValue: jasmine.createSpyObj('ToastrService', ['warning', 'error', 'success']) },
      ],
    });
    if (!renderTemplate) {
      TestBed.overrideComponent(PeriodOptionDialogComponent, { set: { template: '' } });
    }
    const translate = TestBed.inject(TranslateService);
    translate.setTranslation('en', {
      d3: { periodOption: { errors: {
        duration: 'The duration must be a whole number above zero',
        durationMax: 'The duration cannot be longer than {{max}} days',
      } } },
    });
    translate.use('en');
    fixture = TestBed.createComponent(PeriodOptionDialogComponent);
    c = fixture.componentInstance;
    fixture.detectChanges();
  };

  /** A form that is valid apart from the duration under test. */
  const fill = (days: number | null) => {
    c.durationInDays = days;
    c.nameAr = 'سنة';
    c.nameEn = '1 Year';
    c.price = 100;
    c.displayOrder = 1;
  };

  afterEach(() => fixture?.destroy());

  it('the cap is the core\'s 3650 days', () => {
    expect(DURATION_MAX_DAYS).toBe(3650);
  });

  // ── The reported case ──
  it('3650000 (a typo for 365) shows the max error and Save is disabled', () => {
    setup();
    fill(3650000);
    expect(c.durationError).toBe('d3.periodOption.errors.durationMax');
    expect(c.canSubmit).toBeFalse();
  });

  it('3651 (one day over) is refused', () => {
    setup();
    fill(3651);
    expect(c.durationError).toBe('d3.periodOption.errors.durationMax');
    expect(c.canSubmit).toBeFalse();
  });

  it('submit() does not call the API for a duration over the cap', () => {
    setup();
    fill(3650000);
    c.submit();
    expect(service.createPeriodOption).not.toHaveBeenCalled();
  });

  // ── Boundaries that stay accepted ──
  it('exactly 3650 is accepted and sent', () => {
    setup();
    fill(3650);
    expect(c.durationError).toBeNull();
    expect(c.canSubmit).toBeTrue();
    c.submit();
    expect(service.createPeriodOption).toHaveBeenCalledWith(jasmine.objectContaining({ durationInDays: 3650 }));
  });

  it('unchanged: 1 and the presets (30/90/180/365) are accepted', () => {
    setup();
    for (const d of [1, 30, 90, 180, 365]) {
      fill(d);
      expect(c.durationError).withContext(`${d} days`).toBeNull();
      expect(c.canSubmit).withContext(`${d} days`).toBeTrue();
    }
  });

  // ── The existing rule keeps its own message ──
  it('unchanged: 0, negative and fractional values keep the «whole number above zero» error', () => {
    setup();
    for (const d of [0, -5, 1.5]) {
      fill(d);
      expect(c.durationError).withContext(`${d}`).toBe('d3.periodOption.errors.duration');
      expect(c.canSubmit).withContext(`${d}`).toBeFalse();
    }
  });

  it('unchanged: an empty duration shows no error but Save stays disabled', () => {
    setup();
    fill(null);
    expect(c.durationError).toBeNull();
    expect(c.canSubmit).toBeFalse();
  });

  // ── Editing an option saved before the cap ──
  it('editing an option saved with more than 3650 days shows the error until the duration is fixed', () => {
    setup({
      id: 9, subscriptionServiceId: 7, durationInDays: 3650000, nameAr: 'سنة', nameEn: '1 Year',
      price: 100, displayOrder: 1, currencyCode: 'SAR',
    } as unknown as SubscriptionPeriodOption);
    expect(c.durationError).toBe('d3.periodOption.errors.durationMax');
    expect(c.canSubmit).toBeFalse();

    c.durationInDays = 365;
    expect(c.durationError).toBeNull();
    expect(c.canSubmit).toBeTrue();
  });

  // ── Rendered message ──
  it('the field shows the max message with the limit, linked to #po-days', () => {
    setup(null, true);
    fill(3650000);
    fixture.detectChanges();

    const el = fixture.nativeElement as HTMLElement;
    const err = el.querySelector('#po-days-err');
    expect(err).withContext('error under the days field').not.toBeNull();
    expect(err!.textContent).toContain('cannot be longer than');
    expect(err!.textContent).toMatch(/3,?650/);
    expect(el.querySelector('#po-days')!.getAttribute('aria-describedby')).toContain('po-days-err');
  });

  it('the field shows the «above zero» message for 0, not the max one', () => {
    setup(null, true);
    fill(0);
    fixture.detectChanges();

    const err = (fixture.nativeElement as HTMLElement).querySelector('#po-days-err');
    expect(err!.textContent).toContain('whole number above zero');
  });
});

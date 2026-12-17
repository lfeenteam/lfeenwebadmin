import { ComponentFixture, TestBed } from '@angular/core/testing';
import { Type } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import * as TablerIcons from 'angular-tabler-icons/icons';
import { ToastrService } from 'ngx-toastr';
import { NEVER, Subject, of, throwError } from 'rxjs';

import { SanctionActionDialogComponent } from './sanction-action-dialog/sanction-action-dialog.component';
import { SanctionLiftDialogComponent } from './sanction-lift-dialog/sanction-lift-dialog.component';
import { SanctionsService } from 'src/app/pages/dashboards/dashboard3/services/sanctions.service';
import { DemoAccountsService } from 'src/app/pages/dashboards/dashboard3/services/demo-accounts.service';
import { LoginService } from 'src/app/pages/dashboards/dashboard3/services/login/login.service';

const wait = (ms: number) => new Promise<void>(r => setTimeout(r, ms));

/**
 * BUG-4321: when a confirm fails, the dialog-level error is shown next to the buttons — outside
 * the scrolling body, so scrolling down to reach the button can't hide it — and gets focus.
 * Field errors (BUG-4210) are untouched: they still land on their field.
 */
describe('BUG-4321 — sanction dialogs: the failure message is next to the buttons and focused', () => {
  let toastr: jasmine.SpyObj<ToastrService>;
  let dialogRef: { close: jasmine.Spy; disableClose: boolean; backdropClick: () => typeof NEVER; keydownEvents: () => typeof NEVER };

  function configure(providers: unknown[], data: unknown) {
    toastr = jasmine.createSpyObj('ToastrService', ['success', 'error', 'warning', 'info']);
    dialogRef = { close: jasmine.createSpy('close'), disableClose: false, backdropClick: () => NEVER, keydownEvents: () => NEVER };
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot(), TablerIconsModule.pick(TablerIcons)],
      providers: [
        provideNoopAnimations(),
        provideRouter([]),
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialog, useValue: { open: jasmine.createSpy('open') } },
        { provide: ToastrService, useValue: toastr },
        ...(providers as never[]),
      ],
    });
  }

  function render<T>(type: Type<T>): ComponentFixture<T> {
    const fixture = TestBed.createComponent(type);
    fixture.detectChanges();
    return fixture;
  }

  function q(fixture: ComponentFixture<unknown>, selector: string): HTMLElement | null {
    return fixture.nativeElement.querySelector(selector) as HTMLElement | null;
  }

  /** Clicks confirm the way a user does: focus on the button, then it's disabled while sending. */
  function clickConfirm(fixture: ComponentFixture<unknown>) {
    const confirm = q(fixture, '.sx-confirm') as HTMLButtonElement;
    confirm.focus();
    confirm.click();
    fixture.detectChanges();
  }

  /** The message is rendered, announced, outside .sx-body, right above the buttons, and focused. */
  function expectShownNextToButtons(fixture: ComponentFixture<unknown>, text: string) {
    fixture.detectChanges();
    const alert = q(fixture, '.sx-form-error');
    expect(alert).withContext('message rendered').not.toBeNull();
    expect(alert!.getAttribute('role')).toBe('alert');
    expect(alert!.textContent).toContain(text);
    expect(alert!.closest('.sx-body')).withContext('not inside the scrolling body').toBeNull();
    expect(alert!.nextElementSibling?.classList.contains('sx-actions')).withContext('right above the buttons').toBeTrue();
    expect(document.activeElement).withContext('focus on the message').toBe(alert);
  }

  // ── Take action (warning / suspension / ban: one dialog) ──
  describe('take action', () => {
    let fixture: ComponentFixture<SanctionActionDialogComponent>;
    let create: Subject<unknown>;
    let state: jasmine.Spy;

    beforeEach(() => {
      create = new Subject();
      state = jasmine.createSpy('state').and.returnValue(of({ history: [] }));
      configure([
        { provide: LoginService, useValue: { permissions: () => [], sidebar: () => [] } },
        { provide: DemoAccountsService, useValue: {} },
        {
          provide: SanctionsService,
          useValue: {
            preview: () => of({ level: 'Warning', bookingsCount: 0, refundTotal: 0, currencyCode: 'SAR', staysInProgress: 0,
              payoutsWillBeHeld: false, payoutsAlreadyOnHold: false, alsoHostMember: false, currentSanction: null }),
            create: () => create,
            state,
          },
        },
      ], { target: { type: 'Merchant', id: 1, name: 'Host' } });
      fixture = render(SanctionActionDialogComponent);
      fixture.componentInstance.selectLevel('Warning');
      fixture.componentInstance.reason = 'x';
      fixture.detectChanges();
    });
    afterEach(() => fixture.destroy());

    it('500 and nothing in the history: «unconfirmed» shown above the buttons and focused; dialog stays open', async () => {
      clickConfirm(fixture);
      create.error(new HttpErrorResponse({ status: 500 }));
      await wait(0);
      expect(state).toHaveBeenCalledTimes(1);
      expectShownNextToButtons(fixture, 'd3.sanctions.errors.unconfirmed');
      expect(fixture.componentInstance.submitting).toBeFalse();
      expect(dialogRef.close).not.toHaveBeenCalled();
      expect((q(fixture, '.sx-confirm') as HTMLButtonElement).disabled).withContext('can be confirmed again').toBeFalse();
    });

    it('500 and the history check fails too: the combined message is shown above the buttons and focused', async () => {
      state.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
      clickConfirm(fixture);
      create.error(new HttpErrorResponse({ status: 500 }));
      await wait(0);
      expectShownNextToButtons(fixture, 'd3.sanctions.errors.unconfirmed');
    });

    it('an unmapped 4xx: the server message is shown above the buttons and focused', async () => {
      clickConfirm(fixture);
      create.error(new HttpErrorResponse({ status: 400, error: { message: 'رفض الخادم الطلب' } }));
      await wait(0);
      expect(state).not.toHaveBeenCalled();
      expectShownNextToButtons(fixture, 'رفض الخادم الطلب');
    });

    it('SANCTION_IN_PROGRESS: shown above the buttons and focused', async () => {
      clickConfirm(fixture);
      create.error(new HttpErrorResponse({ status: 409, error: { errorCode: 'SANCTION_IN_PROGRESS' } }));
      await wait(0);
      expectShownNextToButtons(fixture, 'd3.sanctions.errors.inProgress');
    });

    it('the message clears when confirming again', async () => {
      clickConfirm(fixture);
      create.error(new HttpErrorResponse({ status: 400 }));
      await wait(0);
      fixture.detectChanges();
      expect(q(fixture, '.sx-form-error')).not.toBeNull();
      create = new Subject();
      clickConfirm(fixture);
      expect(q(fixture, '.sx-form-error')).toBeNull();
    });

    it('500 but the history shows it went through: success toast and close, no message (unchanged)', async () => {
      const startedBefore = new Date(Date.now() + 1000).toISOString();
      state.and.returnValue(of({ history: [{ level: 'Warning', reason: 'x', createdAtUtc: startedBefore }] }));
      clickConfirm(fixture);
      create.error(new HttpErrorResponse({ status: 500 }));
      await wait(0);
      expect(toastr.success).toHaveBeenCalled();
      expect(dialogRef.close).toHaveBeenCalled();
    });

    it('a field error still lands on its field, not on the message (BUG-4210 unchanged)', async () => {
      clickConfirm(fixture);
      create.error(new HttpErrorResponse({ status: 400, error: { errorCode: 'SANCTION_REASON_REQUIRED' } }));
      await wait(0);
      fixture.detectChanges();
      expect(q(fixture, '.sx-form-error')).toBeNull();
      expect(document.activeElement).toBe(q(fixture, '#sx-reason'));
    });

    it('focus the admin moved outside the dialog is left alone', async () => {
      const outside = document.createElement('button');
      document.body.appendChild(outside);
      try {
        clickConfirm(fixture);
        outside.focus();
        create.error(new HttpErrorResponse({ status: 400 }));
        await wait(0);
        fixture.detectChanges();
        expect(q(fixture, '.sx-form-error')).withContext('still shown').not.toBeNull();
        expect(document.activeElement).toBe(outside);
      } finally {
        outside.remove();
      }
    });
  });

  // ── Lift / release (same message, same place) ──
  describe('lift', () => {
    let fixture: ComponentFixture<SanctionLiftDialogComponent>;
    let lift: Subject<unknown>;

    beforeEach(() => {
      lift = new Subject();
      configure([{ provide: SanctionsService, useValue: { lift: () => lift, state: () => of({ history: [], payoutsOnHold: true }) } }], {
        mode: 'lift',
        target: { type: 'Merchant', id: 1, name: 'Host' },
        sanction: { id: 9, level: 'Ban', bookingsAction: 'Keep', cancelledBookingsCount: 0 },
      });
      fixture = render(SanctionLiftDialogComponent);
      fixture.componentInstance.reason = 'x';
      fixture.detectChanges();
    });
    afterEach(() => fixture.destroy());

    it('500 and not lifted in the history: «unconfirmed» shown above the buttons and focused', async () => {
      clickConfirm(fixture);
      lift.error(new HttpErrorResponse({ status: 500 }));
      await wait(0);
      expectShownNextToButtons(fixture, 'd3.sanctions.errors.unconfirmed');
      expect(dialogRef.disableClose).toBeFalse();
    });

    it('an unmapped 4xx: shown above the buttons and focused', async () => {
      clickConfirm(fixture);
      lift.error(new HttpErrorResponse({ status: 400, error: { message: 'رفض الخادم الطلب' } }));
      await wait(0);
      expectShownNextToButtons(fixture, 'رفض الخادم الطلب');
    });
  });
});

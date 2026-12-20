import { TestBed, fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { MatDialog } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { NEVER, of } from 'rxjs';
import { LfeenPaymentsService } from '../../../services/lfeen-payments.service';
import { LpMerchantStatusDialogComponent } from './merchant-status-dialog.component';

/**
 * BUG-4389: Esc / the dark backdrop closed «تغيير حالة التاجر» at once and dropped the chosen
 * status and the typed reason. Now: unchanged → close; changed → «المغادرة دون حفظ؟» first;
 * never while sending. Cancel / ✕ stay a deliberate close.
 */
describe('LpMerchantStatusDialogComponent — Esc / backdrop (BUG-4389)', () => {
  let confirmAnswer: boolean | undefined;
  let openConfirm: jasmine.Spy;
  let closed: jasmine.Spy;

  function create(initialStatus: string | null = null): LpMerchantStatusDialogComponent {
    confirmAnswer = undefined;
    openConfirm = jasmine.createSpy('open').and.callFake(() => ({
      componentRef: null,
      afterOpened: () => of(undefined),
      afterClosed: () => of(confirmAnswer),
    }));
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: MatDialog, useValue: { open: openConfirm } },
        { provide: LfeenPaymentsService, useValue: {} },
      ],
    });
    const c = TestBed.runInInjectionContext(() => new LpMerchantStatusDialogComponent());
    c.merchant = { id: 'm1', status: 'pending', missingAcceptedDocuments: [] } as any;
    c.initialStatus = initialStatus as any;
    closed = jasmine.createSpy('closed');
    c.closed.subscribe(closed);
    c.ngOnInit();
    return c;
  }

  it('nothing chosen: Esc / backdrop close at once, no question', () => {
    const c = create();
    c.dismiss();
    expect(openConfirm).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('a pre-selected status (the «activate» shortcut) alone is not an edit', () => {
    const c = create('active');
    expect(c.target).toBe('active');
    c.dismiss();
    expect(openConfirm).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledTimes(1);
  });

  it('status chosen + reason typed: asks first; «stay» keeps both', fakeAsync(() => {
    const c = create();
    c.target = 'suspended';
    c.reason = 'مستندات ناقصة';
    confirmAnswer = false;
    c.dismiss();
    flushMicrotasks();
    expect(openConfirm).toHaveBeenCalledTimes(1);
    expect(closed).not.toHaveBeenCalled();
    expect(c.target).toBe('suspended');
    expect(c.reason).toBe('مستندات ناقصة');
  }));

  it('reason typed: «leave» closes', fakeAsync(() => {
    const c = create();
    c.reason = 'سبب';
    confirmAnswer = true;
    c.dismiss();
    flushMicrotasks();
    expect(closed).toHaveBeenCalledTimes(1);
  }));

  it('a second Esc while the question is open does not stack another one', () => {
    const c = create();
    c.reason = 'سبب';
    openConfirm.and.callFake(() => ({ componentRef: null, afterOpened: () => of(undefined), afterClosed: () => NEVER }));
    c.dismiss();
    c.dismiss();
    expect(openConfirm).toHaveBeenCalledTimes(1);
  });

  it('while sending: Esc / backdrop do nothing', () => {
    const c = create();
    c.reason = 'سبب';
    c.busy = true;
    c.dismiss();
    expect(openConfirm).not.toHaveBeenCalled();
    expect(closed).not.toHaveBeenCalled();
  });

  it('Cancel / ✕ still close at once even when changed', () => {
    const c = create();
    c.target = 'restricted';
    c.close();
    expect(openConfirm).not.toHaveBeenCalled();
    expect(closed).toHaveBeenCalledTimes(1);
  });
});

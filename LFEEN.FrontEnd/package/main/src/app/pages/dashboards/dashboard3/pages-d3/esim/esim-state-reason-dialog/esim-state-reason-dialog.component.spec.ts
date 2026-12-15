import { HttpErrorResponse } from '@angular/common/http';
import { TestBed } from '@angular/core/testing';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { of, throwError } from 'rxjs';
import { isEsimStateStale, resolveEsimError } from '../interfaces/esim-error.util';
import { EsimService } from '../services/esim.service';
import { EsimStateReasonDialogComponent, EsimStateReasonDialogData } from './esim-state-reason-dialog.component';

const rejected = (errorCode: string, status = 422) =>
  new HttpErrorResponse({ status, error: { success: false, errorCode, message: 'Provider says no' } });

describe('esim state-change errors (BUG-3907)', () => {
  let translate: TranslateService;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [TranslateModule.forRoot()] });
    translate = TestBed.inject(TranslateService);
  });

  it('flags ESIM_STATE_CHANGE_REJECTED / ESIM_ACTION_NOT_SUPPORTED as stale, nothing else', () => {
    expect(isEsimStateStale(rejected('ESIM_STATE_CHANGE_REJECTED'))).toBeTrue();
    expect(isEsimStateStale(rejected('ESIM_ACTION_NOT_SUPPORTED'))).toBeTrue();
    expect(isEsimStateStale(rejected('ESIM_REFUND_IN_PROGRESS', 409))).toBeFalse();
    expect(isEsimStateStale(new HttpErrorResponse({ status: 422 }))).toBeFalse();
    expect(isEsimStateStale(new HttpErrorResponse({ status: 0 }))).toBeFalse();
  });

  it('shows our copy, not the provider text or the generic error', () => {
    expect(resolveEsimError(rejected('ESIM_STATE_CHANGE_REJECTED'), translate)).toBe('d3.esim.errors.stateChangeRejected');
    expect(resolveEsimError(rejected('ESIM_ACTION_NOT_SUPPORTED'), translate)).toBe('d3.esim.errors.actionNotSupported');
  });

  it('leaves the existing mappings alone', () => {
    expect(resolveEsimError(rejected('ESIM_REFUND_IN_PROGRESS', 409), translate)).toBe('Provider says no');
    expect(resolveEsimError(new HttpErrorResponse({ status: 422, error: {} }), translate)).toBe('d3.esim.errors.generic');
  });
});

describe('EsimStateReasonDialogComponent — state changed elsewhere (BUG-3907)', () => {
  const data: EsimStateReasonDialogData = { esimId: 'sim-1', action: 'suspend', simLabel: 'QA · Saudi' };
  let service: jasmine.SpyObj<EsimService>;
  let dialogRef: jasmine.SpyObj<MatDialogRef<EsimStateReasonDialogComponent>>;
  let component: EsimStateReasonDialogComponent;

  beforeEach(() => {
    service = jasmine.createSpyObj<EsimService>('EsimService', ['changeState']);
    dialogRef = jasmine.createSpyObj('MatDialogRef', ['close']);
    TestBed.configureTestingModule({
      imports: [TranslateModule.forRoot()],
      providers: [
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: EsimService, useValue: service },
      ],
    });
    component = TestBed.runInInjectionContext(() => new EsimStateReasonDialogComponent());
    component.reason = 'customer asked';
  });

  it('shows the state-changed message, blocks a resend, and asks for a refresh on close', () => {
    service.changeState.and.returnValue(throwError(() => rejected('ESIM_STATE_CHANGE_REJECTED')));
    component.submit();

    expect(component.serverError).toBe('d3.esim.errors.stateChangeRejected');
    expect(component.rejected).toBeTrue();

    component.submit();
    expect(service.changeState).toHaveBeenCalledTimes(1);

    component.close();
    expect(dialogRef.close).toHaveBeenCalledWith({ kind: 'refresh' });
  });

  it('treats ESIM_ACTION_NOT_SUPPORTED the same way', () => {
    service.changeState.and.returnValue(throwError(() => rejected('ESIM_ACTION_NOT_SUPPORTED')));
    component.submit();
    component.close();
    expect(dialogRef.close).toHaveBeenCalledWith({ kind: 'refresh' });
  });

  it('still lets the admin retry other errors, and closes without a refresh', () => {
    service.changeState.and.returnValue(throwError(() => new HttpErrorResponse({ status: 400, error: { message: 'Bad reason' } })));
    component.submit();
    expect(component.rejected).toBeFalse();

    service.changeState.and.returnValue(of({} as any));
    component.submit();
    expect(dialogRef.close).toHaveBeenCalledWith({ kind: 'changed' });
  });

  it('keeps the dropped-connection behaviour: retry allowed, refresh on close', () => {
    service.changeState.and.returnValue(throwError(() => new HttpErrorResponse({ status: 0 })));
    component.submit();
    expect(component.rejected).toBeFalse();
    component.close();
    expect(dialogRef.close).toHaveBeenCalledWith({ kind: 'refresh' });
  });
});

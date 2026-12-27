import { ComponentFixture, TestBed } from '@angular/core/testing';
import { signal } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { MAT_DIALOG_DATA, MatDialog, MatDialogRef } from '@angular/material/dialog';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { NEVER, Observable, Subject, of, throwError } from 'rxjs';
import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { DataMigrationRequestsService } from '../../services/data-migration-requests.service';
import { LoginService } from '../../services/login/login.service';
import { normalizeRequest } from './data-integration.model';
import {
  DataIntegrationNoteDialogComponent, DataIntegrationNoteDialogData,
} from './data-integration-note-dialog/data-integration-note-dialog.component';
import { MigrationRequestDetailComponent } from './migration-request-detail/migration-request-detail.component';

// BUG-5081: «إغلاق الطلب» closed before the server replied, and a failure lost the reason the admin wrote.

const fail = (status: number, error: unknown) => throwError(() => new HttpErrorResponse({ status, error }));
const SERVER_400 = () => fail(400, { success: false, errorCode: 'VALIDATION', message: 'رسالة اختبار من الخادم' });

const BASE: DataIntegrationNoteDialogData = {
  title: 't', message: 'm', label: 'l', confirmLabel: 'c', tone: 'danger', icon: 'lock', required: true, maxLength: 500,
};

describe('DataIntegrationNoteDialogComponent (BUG-5081)', () => {
  let fixture: ComponentFixture<DataIntegrationNoteDialogComponent>;
  let ref: { close: jasmine.Spy; disableClose: boolean | undefined };

  function setup(over: Partial<DataIntegrationNoteDialogData>) {
    ref = { close: jasmine.createSpy('close'), disableClose: false };
    TestBed.configureTestingModule({
      imports: [DataIntegrationNoteDialogComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        { provide: MatDialogRef, useValue: ref },
        { provide: MAT_DIALOG_DATA, useValue: { ...BASE, ...over } },
      ],
    });
    fixture = TestBed.createComponent(DataIntegrationNoteDialogComponent);
    fixture.detectChanges();
  }

  const el = () => fixture.nativeElement as HTMLElement;
  const confirmBtn = () => el().querySelector('.d3c__btn--primary') as HTMLButtonElement;
  const cancelBtn = () => el().querySelector('.d3c__btn--ghost') as HTMLButtonElement;
  const closeX = () => el().querySelector('.d3c__close') as HTMLButtonElement;
  const write = (text: string) => { fixture.componentInstance.text = text; fixture.detectChanges(); };

  it('stays open and busy until the reply; nothing can dismiss it meanwhile', () => {
    const reply = new Subject<unknown>();
    setup({ submit: () => reply });
    write('سبب اختبار');
    confirmBtn().click();
    fixture.detectChanges();

    expect(ref.close).not.toHaveBeenCalled();
    expect(fixture.componentInstance.saving).toBeTrue();
    expect(ref.disableClose).toBeTrue();
    expect(confirmBtn().disabled).toBeTrue();
    expect(confirmBtn().getAttribute('aria-busy')).toBe('true');
    expect(el().querySelector('.d3c__spin')).not.toBeNull();
    expect(cancelBtn().disabled).toBeTrue();
    expect(closeX().disabled).toBeTrue();
    fixture.componentInstance.dismiss();
    expect(ref.close).not.toHaveBeenCalled();

    reply.next({});
    reply.complete();
    expect(ref.close).toHaveBeenCalledOnceWith('سبب اختبار');
    expect(ref.disableClose).toBeFalse();
  });

  it('a failure keeps the dialog and the reason, and shows the server message inside it', () => {
    setup({ submit: SERVER_400 });
    write('سبب اختبار');
    confirmBtn().click();
    fixture.detectChanges();

    expect(ref.close).not.toHaveBeenCalled();
    expect(fixture.componentInstance.text).toBe('سبب اختبار');
    expect(el().querySelector('[role="alert"]')?.textContent).toContain('رسالة اختبار من الخادم');
    expect(fixture.componentInstance.saving).toBeFalse();
    expect(ref.disableClose).toBeFalse();
    expect(confirmBtn().disabled).toBeFalse();
  });

  it('a retry after a failure sends again, clears the error, and closes on success', () => {
    let calls = 0;
    const submit = jasmine.createSpy('submit').and.callFake(() => (++calls === 1 ? SERVER_400() : of({})));
    setup({ submit });
    write('سبب اختبار');
    confirmBtn().click();
    fixture.detectChanges();
    expect(el().querySelector('[role="alert"]')).not.toBeNull();

    confirmBtn().click();
    fixture.detectChanges();
    expect(submit).toHaveBeenCalledTimes(2);
    expect(submit.calls.argsFor(1)).toEqual(['سبب اختبار']);
    expect(ref.close).toHaveBeenCalledOnceWith('سبب اختبار');
  });

  it('a network failure shows a message too (not an empty box)', () => {
    setup({ submit: () => fail(0, null) });
    write('سبب');
    confirmBtn().click();
    fixture.detectChanges();
    expect(ref.close).not.toHaveBeenCalled();
    expect(el().querySelector('[role="alert"]')?.textContent?.trim()).toBeTruthy();
  });

  it('a double click sends one request', () => {
    const submit = jasmine.createSpy('submit').and.returnValue(NEVER);
    setup({ submit });
    write('سبب');
    fixture.componentInstance.confirm();
    fixture.componentInstance.confirm();
    expect(submit).toHaveBeenCalledTimes(1);
  });

  it('sends the trimmed text; empty / spaces stays blocked', () => {
    const submit = jasmine.createSpy('submit').and.returnValue(of({}));
    setup({ submit });
    write('   ');
    expect(confirmBtn().disabled).toBeTrue();
    fixture.componentInstance.confirm();
    expect(submit).not.toHaveBeenCalled();
    write('  سبب  ');
    confirmBtn().click();
    expect(submit).toHaveBeenCalledOnceWith('سبب');
  });

  it('closeOnError: a failure a retry cannot fix closes with undefined', () => {
    setup({ submit: () => fail(409, { errorCode: 'STALE_STATE' }), closeOnError: e => (e as HttpErrorResponse).status === 409 });
    write('سبب');
    confirmBtn().click();
    expect(ref.close).toHaveBeenCalledOnceWith();
  });

  it('without submit it works as before: closes at once with the trimmed text', () => {
    setup({});
    write('  اسم  ');
    confirmBtn().click();
    expect(ref.close).toHaveBeenCalledOnceWith('اسم');
    expect(fixture.componentInstance.saving).toBeFalse();
  });

  it('cancel / X close with undefined when idle', () => {
    setup({ submit: () => of({}) });
    cancelBtn().click();
    expect(ref.close).toHaveBeenCalledOnceWith();
  });
});

describe('MigrationRequestDetailComponent — close / ready sent from the dialog (BUG-5081)', () => {
  const REQUEST = normalizeRequest({
    id: 'r1', status: 'InProgress', statusKey: 'in_progress', importId: 'i1', assignedTo: 'Noran', canCancel: true,
    fileKept: true, events: [],
  });

  let component: MigrationRequestDetailComponent;
  let passed: DataIntegrationNoteDialogData | null;
  let closed: Subject<string | undefined>;
  let service: { get: jasmine.Spy; cancel: jasmine.Spy; ready: jasmine.Spy };
  let toastr: { success: jasmine.Spy; error: jasmine.Spy };

  function setup(cancel: () => Observable<unknown>) {
    passed = null;
    closed = new Subject();
    service = {
      get: jasmine.createSpy('get').and.returnValue(of(REQUEST)),
      cancel: jasmine.createSpy('cancel').and.callFake(cancel),
      ready: jasmine.createSpy('ready').and.returnValue(of(REQUEST)),
    };
    toastr = { success: jasmine.createSpy('success'), error: jasmine.createSpy('error') };
    TestBed.configureTestingModule({
      imports: [MigrationRequestDetailComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
        provideRouter([]),
        provideNoopAnimations(),
        { provide: ActivatedRoute, useValue: { paramMap: of(convertToParamMap({ id: 'r1' })) } },
        { provide: DataMigrationRequestsService, useValue: service },
        { provide: LoginService, useValue: { permissions: signal(['DataMigrations.View', 'DataMigrations.Manage']), currentUser: signal({ fullName: 'Noran' }) } },
        { provide: ToastrService, useValue: toastr },
        {
          provide: MatDialog,
          useValue: { open: (_c: unknown, cfg: { data: DataIntegrationNoteDialogData }) => { passed = cfg.data; return { afterClosed: () => closed }; } },
        },
      ],
    });
    component = TestBed.createComponent(MigrationRequestDetailComponent).componentInstance;
    component.id = 'r1';
    component.request = REQUEST;
  }

  it('opening the dialog sends nothing; the dialog gets the call', () => {
    setup(() => of(REQUEST));
    component.close();
    expect(service.cancel).not.toHaveBeenCalled();
    expect(passed?.submit).toEqual(jasmine.any(Function));
    expect(passed?.required).toBeTrue();
  });

  it('submit posts the reason; the page button is busy until the reply', () => {
    const reply = new Subject<unknown>();
    setup(() => reply);
    component.close();
    passed!.submit!('سبب اختبار').subscribe({ error: () => {} });
    expect(service.cancel).toHaveBeenCalledOnceWith('r1', 'سبب اختبار');
    expect(component.busy).toBe('cancel');
    reply.next(REQUEST);
    reply.complete();
    expect(component.busy).toBeNull();
  });

  it('400: no page toast (the error is inside the dialog), no reload, busy cleared', () => {
    setup(SERVER_400);
    component.close();
    service.get.calls.reset();
    passed!.submit!('سبب').subscribe({ error: () => {} });
    expect(toastr.error).not.toHaveBeenCalled();
    expect(service.get).not.toHaveBeenCalled();
    expect(component.busy).toBeNull();
    expect(passed!.closeOnError!(new HttpErrorResponse({ status: 400 }))).toBeFalse();
  });

  it('409 / 404: the dialog closes, the page says why and reads the request again', () => {
    setup(() => fail(409, { errorCode: 'IMPORT_MIGRATION_NOT_OPEN' }));
    component.close();
    service.get.calls.reset();
    passed!.submit!('سبب').subscribe({ error: () => {} });
    expect(passed!.closeOnError!(new HttpErrorResponse({ status: 409 }))).toBeTrue();
    expect(passed!.closeOnError!(new HttpErrorResponse({ status: 404 }))).toBeTrue();
    expect(toastr.error).toHaveBeenCalledTimes(1);
    expect(service.get).toHaveBeenCalledTimes(1);
  });

  it('closed with the reason (success): success toast and the new step is read', () => {
    setup(() => of(REQUEST));
    component.close();
    service.get.calls.reset();
    closed.next('سبب');
    expect(toastr.success).toHaveBeenCalledOnceWith('d3.dataIntegration.toast.cancelled');
    expect(service.get).toHaveBeenCalledTimes(1);
    expect(service.cancel).not.toHaveBeenCalled(); // the dialog sent it, not afterClosed
  });

  it('dismissed (undefined): nothing happens', () => {
    setup(() => of(REQUEST));
    component.close();
    closed.next(undefined);
    expect(toastr.success).not.toHaveBeenCalled();
    expect(service.cancel).not.toHaveBeenCalled();
  });

  it('ready: an empty optional note is sent as null and its success still toasts', () => {
    setup(() => of(REQUEST));
    component.markReady();
    passed!.submit!('').subscribe();
    expect(service.ready).toHaveBeenCalledOnceWith('r1', null);
    closed.next('');
    expect(toastr.success).toHaveBeenCalledOnceWith('d3.dataIntegration.toast.ready');
  });
});

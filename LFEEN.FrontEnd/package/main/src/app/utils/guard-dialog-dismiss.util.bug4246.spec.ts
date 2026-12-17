import { Component, inject } from '@angular/core';
import { TestBed, fakeAsync, flushMicrotasks } from '@angular/core/testing';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { Subject, of } from 'rxjs';
import { guardDialogDismiss, textChanged, valueSnapshot } from './guard-dialog-dismiss.util';

/** Esc / backdrop on form dialogs ask before dropping what was typed (BUG-4246). */
describe('guardDialogDismiss (BUG-4246)', () => {
  let backdrop: Subject<MouseEvent>;
  let keys: Subject<KeyboardEvent>;
  let dialogRef: { disableClose: boolean; close: jasmine.Spy; backdropClick: () => Subject<MouseEvent>; keydownEvents: () => Subject<KeyboardEvent> };
  let confirmAnswer: boolean | undefined;
  let openConfirm: jasmine.Spy;

  /** Stands in for a form dialog. */
  @Component({ standalone: true, template: '' })
  class FormDialog {
    dirty = false;
    busy = false;
    readonly guard = guardDialogDismiss({ isDirty: () => this.dirty, isBusy: () => this.busy });
    readonly ref = inject(MatDialogRef);
  }

  const esc = (init: KeyboardEventInit = {}) => keys.next(new KeyboardEvent('keydown', { key: 'Escape', ...init }));

  function create(): FormDialog {
    return TestBed.createComponent(FormDialog).componentInstance;
  }

  beforeEach(() => {
    backdrop = new Subject();
    keys = new Subject();
    confirmAnswer = undefined;
    dialogRef = {
      disableClose: false,
      close: jasmine.createSpy('close'),
      backdropClick: () => backdrop,
      keydownEvents: () => keys,
    };
    openConfirm = jasmine.createSpy('open').and.callFake(() => ({
      componentRef: null,
      afterOpened: () => of(undefined),
      afterClosed: () => of(confirmAnswer),
    }));
    TestBed.configureTestingModule({
      providers: [
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: MatDialog, useValue: { open: openConfirm } },
      ],
    });
  });

  it('keeps Material from closing the dialog by itself', () => {
    create();
    expect(dialogRef.disableClose).toBeTrue();
  });

  it('empty form: Esc closes at once, no question', () => {
    create();
    esc();
    expect(openConfirm).not.toHaveBeenCalled();
    expect(dialogRef.close).toHaveBeenCalledTimes(1);
  });

  it('empty form: a backdrop click closes at once, no question', () => {
    create();
    backdrop.next(new MouseEvent('click'));
    expect(openConfirm).not.toHaveBeenCalled();
    expect(dialogRef.close).toHaveBeenCalledTimes(1);
  });

  it('typed form + Esc: asks first; "stay" keeps the dialog and what was typed', fakeAsync(() => {
    const c = create();
    c.dirty = true;
    confirmAnswer = false;
    esc();
    flushMicrotasks();
    expect(openConfirm).toHaveBeenCalledTimes(1);
    expect(dialogRef.close).not.toHaveBeenCalled();
  }));

  it('typed form + backdrop: asks first; Esc on the question (undefined) also stays', fakeAsync(() => {
    const c = create();
    c.dirty = true;
    confirmAnswer = undefined;
    backdrop.next(new MouseEvent('click'));
    flushMicrotasks();
    expect(openConfirm).toHaveBeenCalledTimes(1);
    expect(dialogRef.close).not.toHaveBeenCalled();
  }));

  it('typed form: "leave" closes the dialog', fakeAsync(() => {
    const c = create();
    c.dirty = true;
    confirmAnswer = true;
    esc();
    flushMicrotasks();
    expect(dialogRef.close).toHaveBeenCalledTimes(1);
  }));

  it('repeated Esc while the question is open opens it only once', fakeAsync(() => {
    const c = create();
    c.dirty = true;
    openConfirm.and.callFake(() => ({
      componentRef: null,
      afterOpened: () => of(undefined),
      afterClosed: () => new Subject<boolean>(), // still open
    }));
    esc();
    esc();
    backdrop.next(new MouseEvent('click'));
    flushMicrotasks();
    expect(openConfirm).toHaveBeenCalledTimes(1);
  }));

  it('while saving: Esc and backdrop do nothing at all', () => {
    const c = create();
    c.dirty = true;
    c.busy = true;
    esc();
    backdrop.next(new MouseEvent('click'));
    expect(openConfirm).not.toHaveBeenCalled();
    expect(dialogRef.close).not.toHaveBeenCalled();
  });

  it('Esc with a modifier key is not a dismiss', () => {
    create();
    esc({ shiftKey: true });
    expect(dialogRef.close).not.toHaveBeenCalled();
  });

  it('other keys are ignored', () => {
    create();
    keys.next(new KeyboardEvent('keydown', { key: 'Enter' }));
    expect(dialogRef.close).not.toHaveBeenCalled();
  });

  it('uses the dialog\'s own close when given', () => {
    const close = jasmine.createSpy('ownClose');
    TestBed.runInInjectionContext(() => guardDialogDismiss({ isDirty: () => false, close }));
    esc();
    expect(close).toHaveBeenCalledTimes(1);
    expect(dialogRef.close).not.toHaveBeenCalled();
  });
});

describe('valueSnapshot / textChanged (BUG-4246)', () => {
  it('typing then deleting (or only spaces) is not an edit', () => {
    const initial = valueSnapshot({ titleAr: '', titleEn: '', order: 5 });
    expect(valueSnapshot({ titleAr: '   ', titleEn: '', order: '5' })).toBe(initial);
    expect(textChanged('  ', '')).toBeFalse();
  });

  it('a real change is an edit, in any field or nested row', () => {
    const initial = valueSnapshot({ a: 'x', rows: [{ d: '1' }] });
    expect(valueSnapshot({ a: 'y', rows: [{ d: '1' }] })).not.toBe(initial);
    expect(valueSnapshot({ a: 'x', rows: [{ d: '2' }] })).not.toBe(initial);
    expect(valueSnapshot({ a: 'x', rows: [{ d: '1' }, { d: '' }] })).not.toBe(initial);
    expect(textChanged('سبب', '')).toBeTrue();
  });

  it('key order does not matter', () => {
    expect(valueSnapshot({ a: 1, b: 2 })).toBe(valueSnapshot({ b: 2, a: 1 }));
  });
});

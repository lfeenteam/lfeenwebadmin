import { DestroyRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { hasModifierKey } from '@angular/cdk/keycodes';
import { MatDialog, MatDialogRef } from '@angular/material/dialog';
import { filter } from 'rxjs';
import { confirmLeaveUnsaved } from './confirm-leave-unsaved.util';

export interface DialogDismissGuardOptions {
  /** Something was typed or changed that closing would lose. */
  isDirty: () => boolean;
  /** A request is in flight: Esc / backdrop do nothing, so the dialog can't be hidden mid-save. */
  isBusy?: () => boolean;
  /** How the dialog closes once allowed (defaults to `dialogRef.close()`). */
  close?: () => void;
  /** The dialog's ref; injected when omitted. */
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  dialogRef?: MatDialogRef<any, any>;
}

export interface DialogDismissGuard {
  /** What Esc and the backdrop do: close, ask first when dirty, nothing while busy. */
  dismiss(): void;
}

/**
 * Esc / backdrop click on a form dialog: close right away when nothing was entered, otherwise
 * ask "leave without saving?" first (BUG-4246, same behaviour as the refund resolve dialog).
 * The Cancel / ✕ buttons are left to the dialog — they are a deliberate choice.
 *
 * Call from the dialog component's constructor (injection context). It keeps `disableClose`
 * on for the dialog's whole life, so the dialog must never set it back to false itself.
 */
export function guardDialogDismiss(options: DialogDismissGuardOptions): DialogDismissGuard {
  const dialogRef = options.dialogRef ?? inject(MatDialogRef);
  const dialog = inject(MatDialog);
  const destroyRef = inject(DestroyRef);
  const close = options.close ?? (() => dialogRef.close());
  let confirming = false;

  const dismiss = (): void => {
    if (confirming || options.isBusy?.()) return;
    if (!options.isDirty()) {
      close();
      return;
    }
    confirming = true;
    confirmLeaveUnsaved(dialog).then(leave => {
      confirming = false;
      if (leave && !options.isBusy?.()) close();
    });
  };

  dialogRef.disableClose = true;
  dialogRef.backdropClick().pipe(takeUntilDestroyed(destroyRef)).subscribe(() => dismiss());
  dialogRef.keydownEvents()
    .pipe(filter(e => e.key === 'Escape' && !hasModifierKey(e)), takeUntilDestroyed(destroyRef))
    .subscribe(() => dismiss());

  return { dismiss };
}

/**
 * A comparable fingerprint of a form value: text trimmed, numbers as text, null/undefined as ''.
 * Take one when the dialog opens and compare later, so typing then deleting isn't an edit.
 */
export function valueSnapshot(value: unknown): string {
  const normalize = (v: unknown): unknown => {
    if (v === null || v === undefined) return '';
    if (typeof v === 'string') return v.trim();
    if (typeof v === 'number') return String(v);
    if (v instanceof Date) return v.getTime();
    if (typeof File !== 'undefined' && v instanceof File) return `${v.name}:${v.size}:${v.lastModified}`;
    if (Array.isArray(v)) return v.map(normalize);
    if (typeof v === 'object') {
      return Object.keys(v as object).sort().map(k => [k, normalize((v as Record<string, unknown>)[k])]);
    }
    return v;
  };
  return JSON.stringify(normalize(value));
}

/** Trimmed text, so whitespace alone never counts as an edit. */
export function textChanged(current: unknown, initial: unknown): boolean {
  return String(current ?? '').trim() !== String(initial ?? '').trim();
}

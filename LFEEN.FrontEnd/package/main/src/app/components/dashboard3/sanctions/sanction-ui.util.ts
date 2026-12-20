import { ChangeDetectorRef } from '@angular/core';
import { HttpErrorResponse } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';
import { isFocusLost } from 'src/app/utils/dialog-trigger-focus.util';
import { hasPermission } from 'src/app/guards/page-access';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';
import { appLocale, formatAppDate } from 'src/app/utils/locale-format.util';
import { transportErrorMessage } from 'src/app/pages/dashboards/dashboard3/utils/transport-error.util';
import {
  RIYADH_TZ,
  Sanction,
  SanctionTargetType,
  liftKindOf,
} from 'src/app/pages/dashboards/dashboard3/interfaces/sanction.model';

/** Who may do what (guide §6.1 / §7.1). Accounts.* gives nothing on clients and vice versa. */
export interface SanctionAbilities {
  view: boolean;
  act: boolean;
  /** Merchant only. */
  release: boolean;
  viewRefunds: boolean;
}

export function sanctionAbilities(type: SanctionTargetType, permissions: string[] | null | undefined): SanctionAbilities {
  const prefix = type === 'Merchant' ? 'accounts' : 'clients';
  const act = hasPermission(permissions, `${prefix}.sanction`);
  const release = type === 'Merchant' && hasPermission(permissions, 'accounts.releasepayouts');
  return {
    view: act || release || hasPermission(permissions, `${prefix}.view`),
    act,
    release,
    viewRefunds: hasPermission(permissions, 'banrefunds.view') || hasPermission(permissions, 'banrefunds.manage'),
  };
}

export function sanctionErrorCode(err: unknown): string {
  const body = (err as HttpErrorResponse)?.error;
  return String(body?.errorCode ?? body?.code ?? '').toUpperCase();
}

/** The server text (already in the admin's language), if any. */
export function sanctionServerMessage(err: unknown): string {
  const body = (err as HttpErrorResponse)?.error;
  const msg = typeof body?.message === 'string' ? body.message.trim() : '';
  return msg || (typeof body?.errors?.[0]?.message === 'string' ? body.errors[0].message : '');
}

/** The request may have gone through before the response was lost (guide §10.1). */
export function isUncertainFailure(err: unknown): boolean {
  const status = (err as HttpErrorResponse)?.status ?? 0;
  return status === 0 || status === 408 || status >= 500;
}

/**
 * BUG-4321: the dialog-level error (.sx-form-error) sits right above the buttons, outside the part
 * that scrolls. The confirm button was disabled while sending, so focus fell to <body>: move it to
 * the message so it is seen (and brought into view) and read out. Focus the admin already moved
 * elsewhere outside the dialog is left alone.
 */
export function focusFormError(cdr: ChangeDetectorRef, root: HTMLElement): void {
  if (!root.isConnected) return;
  cdr.detectChanges();
  Promise.resolve().then(() => {
    if (!root.isConnected) return;
    if (!isFocusLost() && !root.contains(document.activeElement)) return;
    const alert = root.querySelector<HTMLElement>('.sx-form-error');
    if (!alert) return;
    alert.focus({ preventScroll: true });
    alert.scrollIntoView?.({ block: 'nearest' });
  });
}

/** Generic fallback: transport text, 403, the server message, or "operation failed". */
export function genericSanctionError(err: unknown, translate: TranslateService): string {
  const status = (err as HttpErrorResponse)?.status ?? 0;
  if (status === 403) return translate.instant('d3.sanctions.errors.forbidden');
  const transport = transportErrorMessage(err, translate);
  if (transport) return transport;
  if (status === 0 || status >= 500) return translate.instant('d3.sanctions.errors.network');
  return sanctionServerMessage(err) || translate.instant('d3.toast.errorOp');
}

/** "6 December 2026, 8:25 PM" in Riyadh time, whatever the browser's zone. */
export function riyadhDate(value: string | null | undefined, lang: string, withTime = true): string {
  if (!value) return '—';
  const v = /(Z|[+-]\d{2}:?\d{2})$/i.test(value) ? value : `${value}Z`;
  const options: Intl.DateTimeFormatOptions = withTime
    ? { day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit', timeZone: RIYADH_TZ }
    : { day: 'numeric', month: 'long', year: 'numeric', timeZone: RIYADH_TZ };
  return formatAppDate(v, lang, options) || '—';
}

export function formatSar(amount: number, lang: string, translate: TranslateService): string {
  const n = (amount ?? 0).toLocaleString(appLocale(lang), { minimumFractionDigits: 0, maximumFractionDigits: 2 });
  return `${n} ${translate.instant('d3.sanctions.currencySar')}`;
}

/** The history line explaining how a sanction ended; null while it hasn't. */
export function liftLine(s: Sanction, translate: TranslateService, lang: string): string | null {
  const kind = liftKindOf(s);
  if (!kind) return null;
  const date = riyadhDate(s.liftedAtUtc, lang);
  switch (kind) {
    case 'Replaced':
      return translate.instant('d3.sanctions.history.liftReplaced', { date });
    case 'SuspensionEnded':
      return translate.instant('d3.sanctions.history.liftAuto', { date });
    default:
      return translate.instant('d3.sanctions.history.liftAdmin', {
        date,
        name: s.liftedByAdminName || '—',
        reason: s.liftReason?.trim() || '—',
      });
  }
}

export function plural(translate: TranslateService, key: string, count: number | null | undefined, params?: Record<string, unknown>): string {
  return translatePlural(translate, key, count, params);
}

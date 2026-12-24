import { TranslateService } from '@ngx-translate/core';
import { isForbiddenError, transportErrorMessage } from '../../utils/transport-error.util';
import { FORBIDDEN_ACTION_KEY } from '../../utils/api-error.util';
import { errorCodeOf } from './data-integration.model';

/** Codes with our own text (d3.dataIntegration.errors.<CODE>); every other code shows the server's message. */
const OWN_TEXT = new Set([
  'IMPORT_MIGRATION_NOT_FOUND',
  'IMPORT_MIGRATION_NOT_OPEN',
  'IMPORT_MIGRATION_FILE_GONE',
  'IMPORT_MIGRATION_IMPORT_MISSING',
  'IMPORT_MIGRATION_UNAVAILABLE',
  'IMPORT_FEATURE_OFF',
  'STALE_STATE',
  'DATA_IMPORT_PROFILE_NOT_FOUND',
  'DATA_IMPORT_PROFILE_NOT_PLATFORM',
  'DATA_IMPORT_PROFILE_ALREADY_PLATFORM',
]);

/**
 * The message for a failed data-integration call: our text for the codes the screens act on, then the server's
 * own message (the import's codes come ready to show, in the request's language), then 403 / busy / network text,
 * then the caller's fallback.
 */
export function dataIntegrationErrorMessage(err: any, translate: TranslateService, fallbackKey: string): string {
  const code = errorCodeOf(err);
  if (code && OWN_TEXT.has(code)) return translate.instant(`d3.dataIntegration.errors.${code}`);
  const apiMessage = typeof err?.error?.message === 'string' ? err.error.message.trim() : '';
  if (apiMessage && code) return apiMessage;
  if (isForbiddenError(err)) return translate.instant(FORBIDDEN_ACTION_KEY);
  return transportErrorMessage(err, translate) ?? (apiMessage || translate.instant(fallbackKey));
}

import { HttpErrorResponse } from '@angular/common/http';
import { TranslateService } from '@ngx-translate/core';
import { transportErrorMessage } from '../../utils/transport-error.util';
import { featureErrorKey } from './feature-switches.model';

/**
 * The message for a failed feature-switch call: our own text for the four
 * FEATURE_SWITCH_* codes and 403, then busy / network text, then a generic one.
 */
export function featureErrorMessage(err: HttpErrorResponse, translate: TranslateService): string {
  const key = featureErrorKey(err);
  if (key) return translate.instant(key);
  return transportErrorMessage(err, translate) ?? translate.instant('d3.featureSwitches.errors.generic');
}

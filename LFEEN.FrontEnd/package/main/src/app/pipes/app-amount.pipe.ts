import { Pipe, PipeTransform, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { formatAppAmount } from '../utils/locale-format.util';

/**
 * Money amounts with thousands separators in the admin's language ("12,500", "2,750.50").
 * Impure so it follows a language switch; missing values render as "-".
 */
@Pipe({ name: 'appAmount', standalone: true, pure: false })
export class AppAmountPipe implements PipeTransform {
  private translate = inject(TranslateService);

  transform(value: number | string | null | undefined): string {
    return formatAppAmount(value, this.translate.currentLang);
  }
}

import { Clipboard } from '@angular/cdk/clipboard';
import { Injectable, inject } from '@angular/core';
import { TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';

/**
 * One way to put a value on the clipboard across the admin.
 *
 * Uses the CDK Clipboard (synchronous, with an execCommand fallback), so a
 * blocked clipboard never ends in an unhandled promise rejection. When the copy
 * fails the admin is told to copy the value by hand instead of silently
 * keeping whatever was on the clipboard before.
 */
@Injectable({ providedIn: 'root' })
export class CopyService {
  private readonly clipboard = inject(Clipboard);
  private readonly toastr = inject(ToastrService);
  private readonly translate = inject(TranslateService);

  /**
   * Copies `value`. Returns true on success; on failure shows the shared
   * "copy failed" toast (unless `silent`) and returns false.
   * Pass `successKey` to show a success toast with that translation key.
   */
  copy(value: string | null | undefined, opts: { successKey?: string; silent?: boolean } = {}): boolean {
    if (!value) return false;
    if (!this.clipboard.copy(value)) {
      if (!opts.silent) this.toastr.error(this.translate.instant('common.copyFailed'));
      return false;
    }
    if (opts.successKey) this.toastr.success(this.translate.instant(opts.successKey));
    return true;
  }
}

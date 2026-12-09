import { Component, Input, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { PAGE_ACCESS, canAccessPage } from 'src/app/guards/page-access';
import { LoginService } from '../../../../services/login/login.service';
import {
  CANCELLATION_REFUND_PERMISSIONS, hasCancellationRefundPermission,
} from '../../../cancellation-refunds/cancellation-refund.model';
import { PayoutBlocker, RecalculationBlocker } from '../../interfaces/settlement.model';
import { BlockerView, RefundPage, blockerViews, rawBlockerTexts } from '../../interfaces/settlement-labels.util';

/**
 * Why a payout can't be recalculated / executed yet (BUG-2205): the core's localized
 * reason with the booking number, and a link to the refunds page that resolves it.
 * On an older core (legacy texts only) it falls back to one fixed summary, the link,
 * and the raw texts under a collapsed "Details".
 */
@Component({
  selector: 'app-payout-blockers',
  standalone: true,
  imports: [CommonModule, TranslateModule, TablerIconsModule],
  templateUrl: './payout-blockers.component.html',
  styleUrl: './payout-blockers.component.scss'
})
export class PayoutBlockersComponent {
  private router = inject(Router);
  private dialog = inject(MatDialog);
  private login = inject(LoginService);

  @Input() set blockers(value: RecalculationBlocker[] | null | undefined) {
    this._blockers = value;
    this.refresh();
  }
  @Input() set blockerDetails(value: PayoutBlocker[] | null | undefined) {
    this._details = value;
    this.refresh();
  }

  private _blockers: RecalculationBlocker[] | null | undefined;
  private _details: PayoutBlocker[] | null | undefined;

  views: BlockerView[] = [];
  /** Core sent localized messages — list them; otherwise show the fixed summary. */
  hasMessages = false;
  /** Legacy only: one link per refunds page (they carry no booking number to tell them apart). */
  legacyLinks: BlockerView[] = [];
  rawTexts: string[] = [];

  private refresh(): void {
    this.views = blockerViews(this._blockers, this._details);
    this.hasMessages = this.views.some(v => !!v.message);
    this.rawTexts = this.hasMessages ? [] : rawBlockerTexts(this._blockers);
    const seen = new Set<RefundPage>();
    this.legacyLinks = this.hasMessages ? [] : this.views.filter(v => {
      if (!v.page || seen.has(v.page)) return false;
      seen.add(v.page);
      return true;
    });
  }

  /** The link is offered only to admins the target page would let in. */
  canOpen(page: RefundPage | null): boolean {
    if (page === 'cancellation-refunds') {
      return hasCancellationRefundPermission(this.login, CANCELLATION_REFUND_PERMISSIONS.view);
    }
    if (page === 'ban-refunds') {
      return canAccessPage(PAGE_ACCESS.banRefunds, this.login.permissions(), this.login.sidebar());
    }
    return false;
  }

  linkKey(page: RefundPage | null): string {
    return page === 'ban-refunds' ? 'd3.settlements.recalc.openBanRefund' : 'd3.settlements.recalc.openCancellationRefund';
  }

  /** Leaves Settlements: every open dialog (detail + recalculation) goes, nothing was changed in them. */
  open(view: BlockerView): void {
    if (!view.page) return;
    const lang = this.router.url.split('/')[1] || 'ar';
    const queryParams: Record<string, string> = {};
    if (view.bookingNumber) queryParams['bookingNumber'] = view.bookingNumber;
    if (view.status) queryParams['status'] = view.status;
    this.dialog.closeAll();
    this.router.navigate(['/', lang, 'd3', view.page], { queryParams });
  }
}

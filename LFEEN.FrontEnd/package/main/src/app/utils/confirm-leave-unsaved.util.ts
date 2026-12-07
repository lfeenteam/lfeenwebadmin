import { MatDialog } from '@angular/material/dialog';
import { firstValueFrom } from 'rxjs';
import {
  OfferConfirmDialogComponent,
  OfferConfirmDialogData,
} from 'src/app/pages/dashboards/dashboard3/pages-d3/platform-offers/components/offer-confirm-dialog/offer-confirm-dialog.component';

/** "Leave without saving?" in the platform's compact warning confirm. Resolves true to leave. */
export function confirmLeaveUnsaved(dialog: MatDialog): Promise<boolean> {
  const ref = dialog.open<OfferConfirmDialogComponent, OfferConfirmDialogData, boolean>(OfferConfirmDialogComponent, {
    width: '440px',
    maxWidth: '95vw',
    panelClass: 'custom-confirm-dialog',
    data: {
      title: 'd3.unsavedChanges.title',
      message: 'd3.unsavedChanges.message',
      confirmLabel: 'd3.unsavedChanges.confirm',
      icon: 'alert-triangle',
      tone: 'warning',
    },
  });
  return firstValueFrom(ref.afterClosed()).then(leave => !!leave);
}

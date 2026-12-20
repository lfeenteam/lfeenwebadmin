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

  // The dialog must not depend on the page behind it (BUG-3638). If that page's template
  // throws during change detection, the app-wide pass stops before it reaches the overlay:
  // the dialog stays blank, and Material's focus move (it waits for a completed render)
  // never runs, so Tab walks the page underneath. Render it and move focus in ourselves.
  ref.componentRef?.changeDetectorRef.detectChanges();
  ref.afterOpened().subscribe(() => {
    const content = ref.componentRef?.location.nativeElement as HTMLElement | undefined;
    const container = content?.closest('.mat-mdc-dialog-container') ?? content;
    if (!content || container?.contains(document.activeElement)) return;
    (content.querySelector<HTMLElement>('[cdkFocusInitial]') ?? content.querySelector<HTMLElement>('button'))?.focus();
  });

  return firstValueFrom(ref.afterClosed()).then(leave => !!leave);
}

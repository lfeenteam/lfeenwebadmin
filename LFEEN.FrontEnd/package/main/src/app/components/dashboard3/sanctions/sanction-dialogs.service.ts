import { Injectable, inject } from '@angular/core';
import { MatDialog } from '@angular/material/dialog';
import { Observable } from 'rxjs';
import { Sanction, SanctionTarget } from 'src/app/pages/dashboards/dashboard3/interfaces/sanction.model';
import {
  SanctionActionDialogComponent,
  SanctionActionDialogData,
  SanctionActionDialogResult,
} from './sanction-action-dialog/sanction-action-dialog.component';
import {
  SanctionLiftDialogComponent,
  SanctionLiftDialogData,
  SanctionLiftDialogResult,
} from './sanction-lift-dialog/sanction-lift-dialog.component';

/** Opens the sanction dialogs the same way from the merchant page, the client page and the logs. */
@Injectable({ providedIn: 'root' })
export class SanctionDialogsService {
  private dialog = inject(MatDialog);

  openAction(target: SanctionTarget): Observable<SanctionActionDialogResult> {
    return this.dialog
      .open<SanctionActionDialogComponent, SanctionActionDialogData, SanctionActionDialogResult>(SanctionActionDialogComponent, {
        width: '560px',
        maxWidth: '95vw',
        panelClass: 'sanction-dialog-panel',
        autoFocus: 'dialog',
        ariaLabelledBy: 'sx-action-title',
        data: { target },
      })
      .afterClosed();
  }

  openLift(target: SanctionTarget, sanction: Sanction): Observable<SanctionLiftDialogResult> {
    return this.open({ target, sanction, mode: 'lift' }, 'textarea');
  }

  openRelease(target: SanctionTarget): Observable<SanctionLiftDialogResult> {
    return this.open({ target, mode: 'release' }, 'dialog');
  }

  private open(data: SanctionLiftDialogData, autoFocus: string): Observable<SanctionLiftDialogResult> {
    return this.dialog
      .open<SanctionLiftDialogComponent, SanctionLiftDialogData, SanctionLiftDialogResult>(SanctionLiftDialogComponent, {
        width: '520px',
        maxWidth: '95vw',
        panelClass: 'sanction-dialog-panel',
        autoFocus,
        ariaLabelledBy: 'sx-lift-title',
        data,
      })
      .afterClosed();
  }
}

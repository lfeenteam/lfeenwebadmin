import { ChangeDetectorRef, Component, ElementRef, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Observable } from 'rxjs';
import { SanctionsService } from 'src/app/pages/dashboards/dashboard3/services/sanctions.service';
import {
  SANCTION_REASON_MAX_LENGTH,
  Sanction,
  SanctionState,
  SanctionTarget,
} from 'src/app/pages/dashboards/dashboard3/interfaces/sanction.model';
import { focusFormError, genericSanctionError, isUncertainFailure, sanctionErrorCode, sanctionServerMessage } from '../sanction-ui.util';
import { FieldErrorDirective } from 'src/app/pages/dashboards/dashboard3/directives/field-error.directive';
import { focusFirstInvalid } from 'src/app/utils/focus-first-invalid.util';

export interface SanctionLiftDialogData {
  target: SanctionTarget;
  /** 'lift' needs the sanction; 'release' frees the merchant's held payouts. */
  mode: 'lift' | 'release';
  sanction?: Sanction;
}

/** true = done; 'refresh' = the state had moved on (another admin, the period ended). */
export type SanctionLiftDialogResult = true | 'refresh' | undefined;

/** Errors that mean the page is stale: close and reload. */
const STALE_CODES: Record<string, string> = {
  SANCTION_ALREADY_LIFTED:      'd3.sanctions.errors.alreadyLifted',
  SANCTION_NOT_LIFTABLE:        'd3.sanctions.errors.notLiftable',
  SANCTION_NOT_FOUND:           'd3.sanctions.errors.notFound',
  SANCTION_STILL_ACTIVE:        'd3.sanctions.errors.stillActive',
  SANCTION_PAYOUTS_NOT_ON_HOLD: 'd3.sanctions.errors.payoutsNotOnHold',
};

@Component({
  selector: 'app-sanction-lift-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MaterialModule, TablerIconsModule, TranslateModule, FieldErrorDirective],
  templateUrl: './sanction-lift-dialog.component.html',
  styleUrls: ['../sanction-dialog.scss'],
})
export class SanctionLiftDialogComponent {
  private dialogRef = inject(MatDialogRef<SanctionLiftDialogComponent, SanctionLiftDialogResult>);
  readonly data = inject<SanctionLiftDialogData>(MAT_DIALOG_DATA);
  private service = inject(SanctionsService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private cdr = inject(ChangeDetectorRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly maxLength = SANCTION_REASON_MAX_LENGTH;
  readonly isClient = this.data.target.type === 'Client';
  readonly isRelease = this.data.mode === 'release';

  reason = '';
  reasonError: string | null = null;
  formError: string | null = null;
  submitting = false;

  get dir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  /** "Lift the ban" / "Lift the suspension". */
  get titleKey(): string {
    if (this.isRelease) return 'd3.sanctions.release.title';
    return this.data.sanction?.level === 'Ban' ? 'd3.sanctions.lift.titleBan' : 'd3.sanctions.lift.titleSuspension';
  }

  get confirmKey(): string {
    if (this.isRelease) return 'd3.sanctions.release.confirm';
    return this.data.sanction?.level === 'Ban' ? 'd3.sanctions.lift.confirmBan' : 'd3.sanctions.lift.confirmSuspension';
  }

  /** Client: only when that sanction actually cancelled bookings (guide §7.5). */
  get showCancelledLine(): boolean {
    const s = this.data.sanction;
    if (!this.isClient) return true;
    return !!s && s.bookingsAction === 'Cancel' && s.cancelledBookingsCount > 0;
  }

  get canSubmit(): boolean {
    if (this.submitting) return false;
    if (this.isRelease) return true;
    const r = this.reason.trim();
    return r.length > 0 && r.length <= this.maxLength;
  }

  close(result?: SanctionLiftDialogResult): void {
    this.dialogRef.close(result);
  }

  submit(): void {
    if (!this.canSubmit) return;
    this.submitting = true;
    this.formError = null;
    this.reasonError = null;
    this.dialogRef.disableClose = true;
    this.request().subscribe({
      next: () => this.succeed(),
      error: (err: HttpErrorResponse) => this.fail(err),
    });
  }

  private request(): Observable<unknown> {
    const { target, sanction } = this.data;
    if (this.isRelease) return this.service.releasePayouts(target.id);
    return this.service.lift(target.type, target.id, sanction!.id, this.reason.trim());
  }

  private succeed(): void {
    this.submitting = false;
    this.toastr.success(this.translate.instant(this.successKey));
    this.close(true);
  }

  private get successKey(): string {
    if (this.isRelease) return 'd3.sanctions.release.success';
    const level = this.data.sanction?.level === 'Ban' ? 'Ban' : 'Suspension';
    return `d3.sanctions.lift.success${this.isClient ? 'Client' : 'Merchant'}${level}`;
  }

  private fail(err: HttpErrorResponse): void {
    const unlock = () => {
      this.submitting = false;
      this.dialogRef.disableClose = false;
    };
    const code = sanctionErrorCode(err);
    if (code === 'SANCTION_REASON_REQUIRED') {
      unlock();
      this.reasonError = sanctionServerMessage(err) || this.translate.instant('d3.sanctions.dialog.errors.reasonRequired');
      // The confirm button was disabled while sending: land on the field the server refused (BUG-4210).
      focusFirstInvalid(this.cdr, this.host.nativeElement);
      return;
    }
    const staleKey = STALE_CODES[code];
    if (staleKey) {
      unlock();
      this.toastr.error(this.translate.instant(staleKey));
      this.close('refresh');
      return;
    }
    if (isUncertainFailure(err)) {
      this.verify(err);
      return;
    }
    unlock();
    this.showFormError(genericSanctionError(err, this.translate));
  }

  /** BUG-4321: the message goes next to the buttons, and focus goes to it (the button was disabled while sending). */
  private showFormError(message: string): void {
    this.formError = message;
    focusFormError(this.cdr, this.host.nativeElement);
  }

  /** Lost response: check whether it went through before saying anything (§10.1). */
  private verify(err: HttpErrorResponse): void {
    const { target, sanction } = this.data;
    this.service.state(target.type, target.id).subscribe({
      next: (state: SanctionState) => {
        const done = this.isRelease
          ? !state.payoutsOnHold
          : state.history.some(s => s.id === sanction?.id && s.status === 'Lifted');
        if (done) {
          this.succeed();
          return;
        }
        this.submitting = false;
        this.dialogRef.disableClose = false;
        this.showFormError(this.translate.instant('d3.sanctions.errors.unconfirmed'));
      },
      error: () => {
        this.submitting = false;
        this.dialogRef.disableClose = false;
        this.showFormError(`${genericSanctionError(err, this.translate)} ${this.translate.instant('d3.sanctions.errors.unconfirmed')}`);
      },
    });
  }
}

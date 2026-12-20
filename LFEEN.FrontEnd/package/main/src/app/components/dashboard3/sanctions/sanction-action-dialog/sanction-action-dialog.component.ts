import { ChangeDetectorRef, Component, DestroyRef, ElementRef, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subject, Subscription, switchMap, catchError, of, map, from, concatMap, filter, take, defaultIfEmpty } from 'rxjs';
import { DemoAccountsService } from 'src/app/pages/dashboards/dashboard3/services/demo-accounts.service';
import { DemoAccount } from 'src/app/pages/dashboards/dashboard3/interfaces/demo-account.model';
import { DEMO_DEFAULT_PAGE_SIZE } from 'src/app/pages/dashboards/dashboard3/pages-d3/demo-accounts/demo-list-state';
import { SanctionsService } from 'src/app/pages/dashboards/dashboard3/services/sanctions.service';
import {
  BookingsAction,
  CreateSanctionRequest,
  SANCTION_LEVELS,
  SANCTION_MAX_DAYS,
  SANCTION_REASON_MAX_LENGTH,
  SanctionCreated,
  SanctionLevel,
  SanctionPreview,
  SanctionTarget,
  levelKey,
  parseUtc,
  riyadhLocalToUtcIso,
} from 'src/app/pages/dashboards/dashboard3/interfaces/sanction.model';
import {
  focusFormError,
  formatSar,
  genericSanctionError,
  isUncertainFailure,
  plural,
  riyadhDate,
  sanctionErrorCode,
  sanctionServerMessage,
} from '../sanction-ui.util';
import { SanctionEndFieldComponent } from '../sanction-end-field/sanction-end-field.component';
import { RouterLink } from '@angular/router';
import { guardDialogDismiss } from 'src/app/utils/guard-dialog-dismiss.util';
import { LoginService } from 'src/app/pages/dashboards/dashboard3/services/login/login.service';
import { PAGE_ACCESS, canAccessPage } from 'src/app/guards/page-access';
import { PAGE_FLAGS } from 'src/app/config/page-flags';
import { RovingFocusDirective } from '../../../../pages/dashboards/dashboard3/directives/roving-focus.directive';
import { FieldErrorDirective } from '../../../../pages/dashboards/dashboard3/directives/field-error.directive';
import { focusFirstInvalid } from 'src/app/utils/focus-first-invalid.util';

/**
 * Search terms for finding a merchant's demo account: the phone's last 9 digits (matches both
 * 05XXXXXXXX and +9665XXXXXXXX), then the email. Results are always matched on accountId.
 */
function demoSearchTerms(contacts: (string | null | undefined)[] | undefined): string[] {
  const terms: string[] = [];
  for (const raw of contacts ?? []) {
    const value = (raw ?? '').trim();
    if (!value) continue;
    const term = value.includes('@') ? value : value.replace(/\D/g, '').slice(-9);
    if (term.length >= 6 && !terms.includes(term)) terms.push(term.slice(0, 100));
  }
  return terms;
}

export interface SanctionActionDialogData {
  target: SanctionTarget;
}

/** Closes with the created sanction, 'refresh' when the page is stale, 'notFound' when the target is gone. */
export type SanctionActionDialogResult = SanctionCreated | 'refresh' | 'notFound' | undefined;

type PreviewState = 'idle' | 'loading' | 'ready' | 'error';

@Component({
  selector: 'app-sanction-action-dialog',
  standalone: true,
  imports: [RovingFocusDirective, CommonModule, FormsModule, RouterLink, MaterialModule, TablerIconsModule, TranslateModule, SanctionEndFieldComponent, FieldErrorDirective],
  templateUrl: './sanction-action-dialog.component.html',
  styleUrls: ['../sanction-dialog.scss'],
})
export class SanctionActionDialogComponent {
  private dialogRef = inject(MatDialogRef<SanctionActionDialogComponent, SanctionActionDialogResult>);
  readonly data = inject<SanctionActionDialogData>(MAT_DIALOG_DATA);
  private service = inject(SanctionsService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  private cdr = inject(ChangeDetectorRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);

  readonly levels = SANCTION_LEVELS;
  readonly maxLength = SANCTION_REASON_MAX_LENGTH;
  readonly isClient = this.data.target.type === 'Client';

  /** No default on purpose: the admin picks the level deliberately. */
  level: SanctionLevel | null = null;
  /** datetime-local value, Riyadh time. */
  endsAtLocal = '';
  reason = '';
  bookingsAction: BookingsAction = 'Keep';
  acknowledged = false;

  previewState: PreviewState = 'idle';
  preview: SanctionPreview | null = null;

  submitting = false;
  /** Shown above the buttons: concurrency, uncertain result, or any unmapped server message. */
  formError: string | null = null;
  reasonError: string | null = null;
  endError: string | null = null;
  bookingsError: string | null = null;

  /**
   * BUG-4103: a demo account can't be sanctioned (SANCTION_DEMO_ACCOUNT). The dialog stays open
   * with the explanation instead of closing on a toast, so the admin sees why and where to go.
   * Set from the target when the API marks it as a demo, or from the preview / create answer.
   */
  demoBlocked = this.data.target.isDemo === true;

  /**
   * BUG-4103: true once a preview came back — the account can be acted on (the demo check runs
   * before anything else on the server). Until then a level's own fields (the suspension end date)
   * aren't shown, so they don't open and close again when the account turns out to be a demo.
   */
  private targetConfirmed = false;

  private preview$ = new Subject<SanctionLevel>();
  private submitSub?: Subscription;
  private login = inject(LoginService);
  private demoService = inject(DemoAccountsService);

  /** Merchant only, and only when the admin can open the demo accounts page. */
  private readonly canOpenDemoAccounts = !this.isClient && PAGE_FLAGS['demo-accounts']
    && canAccessPage(PAGE_ACCESS.demoAccounts, this.login.permissions(), this.login.sidebar());
  private readonly demoBase = ['/', this.translate.currentLang === 'en' ? 'en' : 'ar', 'd3', 'demo-accounts'];

  /**
   * The demo list has no actions — stopping is on the account's own details page. So once the
   * account is known to be a demo, it is looked up there (by phone, then email, matched on
   * accountId) to link straight to it and to tell whether it's already stopped or expired.
   */
  demoLookupPending = false;
  private demoLookupStarted = false;
  private demoAccount: DemoAccount | null = null;

  get demoLink(): string[] | null {
    if (!this.canOpenDemoAccounts) return null;
    return this.demoAccount ? [...this.demoBase, this.demoAccount.id] : this.demoBase;
  }

  get demoLinkKey(): string {
    return this.demoAccount ? 'd3.sanctions.dialog.openDemoAccount' : 'd3.sanctions.dialog.openDemoAccounts';
  }

  get demoMessageKey(): string {
    if (this.isClient) return 'd3.sanctions.errors.demoClient';
    switch (this.demoAccount?.status) {
      case 'Disabled': return 'd3.sanctions.errors.demoMerchantStopped';
      case 'Expired':  return 'd3.sanctions.errors.demoMerchantExpired';
      case undefined:
        // Not found in the demo list (or no access to it): the account's own flag still tells it's stopped.
        return this.data.target.type === 'Merchant' && this.data.target.isDisabled
          ? 'd3.sanctions.errors.demoMerchantStopped'
          : 'd3.sanctions.errors.demoMerchant';
      default:         return 'd3.sanctions.errors.demoMerchant';
    }
  }

  constructor() {
    // Esc / backdrop ask first when something was chosen or typed; never mid-request — a sent
    // sanction may still be landing (BUG-4246).
    guardDialogDismiss({
      dialogRef: this.dialogRef,
      isDirty: () => !!this.level || !!this.endsAtLocal || !!this.reason.trim()
        || this.bookingsAction !== 'Keep' || this.acknowledged,
      isBusy: () => this.submitting,
      close: () => this.close(),
    });

    if (this.demoBlocked) this.lookupDemo();

    this.preview$
      .pipe(
        switchMap(level => {
          this.previewState = 'loading';
          this.preview = null;
          return this.service.preview(this.data.target.type, this.data.target.id, level).pipe(
            map(p => ({ ok: true as const, p })),
            catchError(err => of({ ok: false as const, err })),
          );
        }),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(res => {
        if (res.ok) {
          this.targetConfirmed = true;
          this.preview = res.p;
          this.previewState = 'ready';
          // No upcoming bookings → nothing to choose; Keep is what gets sent.
          if (!this.showBookingsChoice) this.bookingsAction = 'Keep';
          return;
        }
        this.previewState = 'error';
        const code = sanctionErrorCode(res.err);
        if (code === 'SANCTION_TARGET_NOT_FOUND') this.closeNotFound();
        else if (code === 'SANCTION_DEMO_ACCOUNT') this.blockDemo();
      });
  }

  get dir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get lang(): string {
    return this.translate.currentLang || 'ar';
  }

  levelKey(l: SanctionLevel): string {
    return levelKey(l);
  }

  /** The first preview is still on its way, so it isn't known yet whether the account can be acted on. */
  get checkingTarget(): boolean {
    return !this.targetConfirmed && this.previewState === 'loading';
  }

  get restricting(): boolean {
    return this.level === 'Suspension' || this.level === 'Ban';
  }

  // ── Field rules (guide §6.4 / §7.4) ────────────────────────────────────

  get endsAtUtc(): string | null {
    return riyadhLocalToUtcIso(this.endsAtLocal);
  }

  /** Translation key of what's wrong with the end date, or null. */
  get endProblem(): string | null {
    if (this.level !== 'Suspension') return null;
    const iso = this.endsAtUtc;
    if (!iso) return 'd3.sanctions.dialog.errors.endRequired';
    const t = new Date(iso).getTime();
    if (t <= Date.now()) return 'd3.sanctions.dialog.errors.endPast';
    if (t > Date.now() + SANCTION_MAX_DAYS * 86_400_000) return 'd3.sanctions.dialog.errors.endTooFar';
    return null;
  }

  get trimmedReason(): string {
    return this.reason.trim();
  }

  get showBookingsChoice(): boolean {
    return this.isClient && this.restricting && !!this.preview && this.preview.bookingsCount > 0;
  }

  /** Merchant: bookings are always cancelled. Client: only when the admin picks Cancel. */
  get needsAck(): boolean {
    if (!this.restricting || !this.preview) return false;
    if (this.isClient) return this.showBookingsChoice && this.bookingsAction === 'Cancel';
    return this.preview.bookingsCount > 0;
  }

  get canSubmit(): boolean {
    return !this.submitting
      && !this.demoBlocked
      && !!this.level
      && this.previewState === 'ready'
      && this.trimmedReason.length > 0
      && this.trimmedReason.length <= this.maxLength
      && !this.endProblem
      && (!this.needsAck || this.acknowledged);
  }

  get confirmKey(): string {
    switch (this.level) {
      case 'Warning':    return 'd3.sanctions.dialog.confirmWarning';
      case 'Suspension': return 'd3.sanctions.dialog.confirmSuspension';
      case 'Ban':        return 'd3.sanctions.dialog.confirmBan';
      default:           return 'd3.sanctions.dialog.confirm';
    }
  }

  // ── Preview lines ─────────────────────────────────────────────────────

  /** "There's an active suspension until … and the ban will replace it" / "…stays as it is". */
  get currentSanctionLine(): string | null {
    const cur = this.preview?.currentSanction;
    if (!cur || !this.level) return null;
    const what = cur.level === 'Suspension'
      ? this.translate.instant('d3.sanctions.dialog.currentSuspension', { date: riyadhDate(cur.endsAtUtc, this.lang, false) })
      : this.translate.instant('d3.sanctions.dialog.currentBan');
    if (this.level === 'Warning') return this.translate.instant('d3.sanctions.dialog.currentStays', { what });
    return this.translate.instant('d3.sanctions.dialog.currentReplaced', {
      what,
      level: this.translate.instant(levelKey(this.level)),
    });
  }

  get bookingsLine(): string {
    const p = this.preview!;
    if (p.bookingsCount <= 0) return this.translate.instant(this.isClient ? 'd3.sanctions.dialog.noUpcoming' : 'd3.sanctions.dialog.noBookingsToCancel');
    const amount = formatSar(p.refundTotal, this.lang, this.translate);
    return plural(this.translate, this.isClient ? 'd3.sanctions.dialog.upcomingBookings' : 'd3.sanctions.dialog.bookingsToCancel', p.bookingsCount, { amount });
  }

  get staysLine(): string | null {
    const n = this.preview?.staysInProgress ?? 0;
    if (n <= 0) return null;
    // Client context: these are the client's own stays, not guests in a merchant's property.
    return plural(this.translate, this.isClient ? 'd3.sanctions.dialog.clientStaysInProgress' : 'd3.sanctions.dialog.staysInProgress', n);
  }

  /** A suspended / banned client keeps read-only access; never say they are signed out (guide decision 2/12). */
  get clientAccessLine(): string {
    if (this.level === 'Suspension' && this.endsAtUtc) {
      return this.translate.instant('d3.sanctions.dialog.clientAccessUntil', { date: riyadhDate(this.endsAtUtc, this.lang) });
    }
    return this.translate.instant('d3.sanctions.dialog.clientAccessUntilLifted');
  }

  get refundTotalLabel(): string {
    return this.preview ? formatSar(this.preview.refundTotal, this.lang, this.translate) : '';
  }

  // ── Actions ──────────────────────────────────────────────────────────

  selectLevel(l: SanctionLevel): void {
    if (this.submitting || this.demoBlocked || this.level === l) return;
    this.level = l;
    // Never send a date or a bookings choice the level doesn't allow (END_NOT_ALLOWED / BOOKINGS_ACTION_INVALID).
    if (l !== 'Suspension') this.endsAtLocal = '';
    this.bookingsAction = 'Keep';
    this.acknowledged = false;
    this.formError = null;
    this.endError = null;
    this.bookingsError = null;
    this.preview$.next(l);
  }

  retryPreview(): void {
    if (this.level && !this.demoBlocked) this.preview$.next(this.level);
  }

  onBookingsActionChange(): void {
    this.acknowledged = false;
    this.bookingsError = null;
  }

  close(result?: SanctionActionDialogResult): void {
    this.dialogRef.close(result);
  }

  submit(): void {
    if (!this.canSubmit || !this.level) return;
    const level = this.level;
    const body: CreateSanctionRequest = { level, reason: this.trimmedReason };
    if (level === 'Suspension') body.endsAtUtc = this.endsAtUtc!;
    if (this.isClient && level !== 'Warning') body.bookingsAction = this.showBookingsChoice ? this.bookingsAction : 'Keep';

    this.submitting = true;
    this.formError = null;
    this.reasonError = null;
    this.endError = null;
    this.bookingsError = null;
    const startedAt = Date.now();

    // Never retried automatically: a timed-out request may still have gone through (§10.1).
    this.submitSub = this.service.create(this.data.target.type, this.data.target.id, body).subscribe({
      next: created => this.succeed(created),
      error: (err: HttpErrorResponse) => this.fail(err, body, startedAt),
    });
  }

  private succeed(created: SanctionCreated): void {
    this.submitting = false;
    this.toastr.success(this.successMessage(created));
    this.close(created);
  }

  private successMessage(created: SanctionCreated): string {
    const s = created.sanction;
    const level = s?.level ?? this.level;
    const who = this.isClient ? 'client' : 'merchant';
    const parts: string[] = [];
    if (level === 'Warning') {
      parts.push(this.translate.instant(`d3.sanctions.toast.${who}.warning`));
    } else if (level === 'Suspension') {
      parts.push(this.translate.instant(`d3.sanctions.toast.${who}.suspended`, { date: riyadhDate(s?.endsAtUtc, this.lang) }));
    } else {
      parts.push(this.translate.instant(`d3.sanctions.toast.${who}.banned`));
    }
    const cancelled = s?.cancelledBookingsCount ?? 0;
    if (level !== 'Warning' && (this.isClient ? s?.bookingsAction === 'Cancel' && cancelled > 0 : true)) {
      parts.push(plural(this.translate, 'd3.sanctions.toast.bookingsCancelled', cancelled));
    }
    if (created.replacedSanctionId != null) parts.push(this.translate.instant('d3.sanctions.toast.replaced'));
    return parts.join(this.lang === 'en' ? ', ' : '، ');
  }

  private fail(err: HttpErrorResponse, body: CreateSanctionRequest, startedAt: number): void {
    const code = sanctionErrorCode(err);
    const message = sanctionServerMessage(err);
    const unlock = () => {
      this.submitting = false;
    };

    switch (code) {
      case 'SANCTION_REASON_REQUIRED':
        unlock();
        this.reasonError = message || this.translate.instant('d3.sanctions.dialog.errors.reasonRequired');
        // The confirm button was disabled while sending: land on the field the server refused (BUG-4210).
        focusFirstInvalid(this.cdr, this.host.nativeElement);
        return;
      case 'SANCTION_END_REQUIRED':
      case 'SANCTION_END_TOO_FAR':
        unlock();
        this.endError = message || this.translate.instant(code === 'SANCTION_END_TOO_FAR' ? 'd3.sanctions.dialog.errors.endTooFar' : 'd3.sanctions.dialog.errors.endRequired');
        focusFirstInvalid(this.cdr, this.host.nativeElement);
        return;
      case 'SANCTION_BOOKINGS_ACTION_INVALID':
        unlock();
        this.bookingsError = message || this.translate.instant('d3.toast.errorOp');
        focusFirstInvalid(this.cdr, this.host.nativeElement);
        return;
      case 'SANCTION_IN_PROGRESS':
        unlock();
        this.retryPreview();
        this.showFormError(this.translate.instant(this.isClient ? 'd3.sanctions.errors.inProgressClient' : 'd3.sanctions.errors.inProgress'));
        return;
      case 'SANCTION_DEMO_ACCOUNT':
        unlock();
        this.blockDemo();
        return;
      case 'SANCTION_TARGET_NOT_FOUND':
        unlock();
        this.closeNotFound();
        return;
    }

    if (isUncertainFailure(err)) {
      this.verifyAfterFailure(body, startedAt, err);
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

  /** The response was lost: look at the history before telling the admin anything (§10.1). */
  private verifyAfterFailure(body: CreateSanctionRequest, startedAt: number, err: HttpErrorResponse): void {
    this.service.state(this.data.target.type, this.data.target.id).subscribe({
      next: state => {
        const found = state.history.find(s =>
          s.level === body.level
          && s.reason.trim() === body.reason
          && (parseUtc(s.createdAtUtc)?.getTime() ?? 0) >= startedAt - 120_000);
        if (found) {
          // Session count isn't known here — the toast leaves it out.
          this.succeed({ sanction: found, replacedSanctionId: null });
          return;
        }
        this.submitting = false;
        this.showFormError(this.translate.instant('d3.sanctions.errors.unconfirmed'));
      },
      error: () => {
        this.submitting = false;
        this.showFormError(`${genericSanctionError(err, this.translate)} ${this.translate.instant('d3.sanctions.errors.unconfirmed')}`);
      },
    });
  }

  /** Keeps the dialog open on the demo explanation; nothing more can be sent from it. */
  private blockDemo(): void {
    this.demoBlocked = true;
    this.formError = null;
    this.acknowledged = false;
    this.lookupDemo();
  }

  private lookupDemo(): void {
    const target = this.data.target;
    if (this.demoLookupStarted || target.type !== 'Merchant' || !this.canOpenDemoAccounts) return;
    this.demoLookupStarted = true;
    const terms = demoSearchTerms(target.contacts);
    if (!terms.length) return;
    this.demoLookupPending = true;
    from(terms)
      .pipe(
        concatMap(search => this.demoService
          .list({ search, kind: 'Merchant', pageNumber: 1, pageSize: DEMO_DEFAULT_PAGE_SIZE })
          .pipe(
            map(page => page.items.find(i => i.accountId === target.id) ?? null),
            catchError(() => of(null)),
          )),
        filter((d): d is DemoAccount => !!d),
        take(1),
        defaultIfEmpty(null),
        takeUntilDestroyed(this.destroyRef),
      )
      .subscribe(found => {
        this.demoAccount = found;
        this.demoLookupPending = false;
      });
  }

  private closeNotFound(): void {
    this.toastr.error(this.translate.instant(this.isClient ? 'd3.sanctions.errors.clientNotFound' : 'd3.sanctions.errors.merchantNotFound'));
    this.close('notFound');
  }
}

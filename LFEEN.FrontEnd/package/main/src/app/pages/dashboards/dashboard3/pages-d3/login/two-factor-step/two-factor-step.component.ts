import {
  Component,
  DestroyRef,
  ElementRef,
  EventEmitter,
  Input,
  OnDestroy,
  OnInit,
  Output,
  ViewChild,
  computed,
  inject,
  signal,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormControl, ReactiveFormsModule } from '@angular/forms';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { HttpErrorResponse } from '@angular/common/http';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { finalize } from 'rxjs';
import { LoginService } from '../../../services/login/login.service';
import { retryAfterSeconds } from '../../../services/two-factor.service';
import { LoginResponse, TwoFactorChallenge, TwoFactorMethod } from '../../../interfaces/login.model';
import { normalizeTwoFactorMethods, twoFactorDeadline } from '../../../interfaces/two-factor.model';
import { extractApiErrorMessage } from '../../../utils/api-error.util';
import { sanitizeNumericText } from '../../../utils/digits.util';
import { AppPluralPipe, translatePlural } from 'src/app/pipes/app-plural.pipe';
import { RovingFocusDirective } from '../../../directives/roving-focus.directive';

/** Why the step hands back to the password form. */
export type TwoFactorExit = 'cancel' | 'expired';

const EMAIL_RESEND_SECONDS = 60;
const DIGITS_ONLY = /^\d{6}$/;

/**
 * Second sign-in step (TAS-2362): pick a method, type the code, finish the login.
 * The challenge token stays in this component's memory only; a reload drops it on purpose.
 */
@Component({
  selector: 'app-two-factor-step',
  standalone: true,
  imports: [CommonModule, ReactiveFormsModule, TablerIconsModule, TranslateModule, AppPluralPipe, RovingFocusDirective],
  templateUrl: './two-factor-step.component.html',
  styleUrls: ['../login.component.scss', '../auth-pages.scss', './two-factor-step.component.scss'],
})
export class TwoFactorStepComponent implements OnInit, OnDestroy {
  private loginService = inject(LoginService);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  @Input({ required: true }) challenge!: TwoFactorChallenge;
  /** The address the admin signed in with, shown when the code goes by email. */
  @Input() email = '';
  @Input() rememberMe = false;
  @Input() dir: 'ltr' | 'rtl' = 'rtl';

  @Output() completed = new EventEmitter<LoginResponse>();
  @Output() exit = new EventEmitter<TwoFactorExit>();

  @ViewChild('codeInput') private codeInput?: ElementRef<HTMLInputElement>;

  /** Authenticator / Email, in the order the admin may pick them. */
  primaryMethods: TwoFactorMethod[] = [];
  hasRecoveryCodes = false;

  readonly method = signal<TwoFactorMethod>('Authenticator');
  readonly isRecovery = computed(() => this.method() === 'RecoveryCode');

  readonly code = new FormControl('', { nonNullable: true });
  readonly verifying = signal(false);
  readonly sending = signal(false);
  readonly emailSent = signal(false);
  readonly error = signal<string | null>(null);
  readonly shake = signal(false);
  /** Seconds until the email code can be sent again. */
  readonly resendIn = signal(0);
  /** Seconds left of a 429 wait; sending is blocked meanwhile. */
  readonly blockedFor = signal(0);

  private ticker?: ReturnType<typeof setInterval>;
  private expiryTimer?: ReturnType<typeof setTimeout>;
  /** Local time a 429 wait ends; blockedFor is counted from it so it never ends early. */
  private blockedUntil: number | null = null;
  /** Local time the challenge token stops working (see twoFactorDeadline). */
  private deadline: number | null = null;

  ngOnInit(): void {
    const methods = normalizeTwoFactorMethods(this.challenge.twoFactorMethods);
    this.primaryMethods = methods.filter((m) => m !== 'RecoveryCode');
    this.hasRecoveryCodes = methods.includes('RecoveryCode');
    this.code.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe((value) => this.onCodeChange(value));

    this.ticker = setInterval(() => {
      if (this.resendIn() > 0) this.resendIn.update((s) => s - 1);
      this.tickBlock();
    }, 1000);

    // Waiting on this screen past the token's life can't succeed: go back with the reason.
    this.deadline = twoFactorDeadline(this.challenge.twoFactorToken);
    if (this.deadline !== null) {
      const msLeft = this.deadline - Date.now();
      if (msLeft < 2 ** 31) this.expiryTimer = setTimeout(() => this.exit.emit('expired'), Math.max(msLeft, 0));
    }

    this.selectMethod(this.primaryMethods[0] ?? 'RecoveryCode');
  }

  ngOnDestroy(): void {
    clearInterval(this.ticker);
    clearTimeout(this.expiryTimer);
  }

  /** Both live methods on and not on the recovery code: the method tabs (and their tabpanel) show. */
  get showTabs(): boolean {
    return this.primaryMethods.length > 1 && !this.isRecovery();
  }

  get methodIcon(): string {
    return { Authenticator: 'device-mobile', Email: 'mail', RecoveryCode: 'key' }[this.method()];
  }

  /** Translation key of the line under the title, per method (and whether the email went out). */
  get subtitleKey(): string {
    const method = this.method();
    if (method === 'Email') {
      return this.emailSent() ? 'd3.loginPage.twoFactor.subtitle.emailSent' : 'd3.loginPage.twoFactor.subtitle.emailSending';
    }
    return method === 'Authenticator'
      ? 'd3.loginPage.twoFactor.subtitle.authenticator'
      : 'd3.loginPage.twoFactor.subtitle.recovery';
  }

  /** Ready to send: six digits for a live code, anything non-blank for a recovery code. */
  get codeReady(): boolean {
    const value = this.cleanCode();
    return this.isRecovery() ? value.length > 0 : DIGITS_ONLY.test(value);
  }

  selectMethod(method: TwoFactorMethod): void {
    this.method.set(method);
    this.code.setValue('', { emitEvent: false });
    this.error.set(null);
    if (method === 'Email' && !this.emailSent()) this.sendEmailCode();
    this.focusCode();
  }

  useRecoveryCode(): void {
    this.selectMethod('RecoveryCode');
  }

  backToLiveCode(): void {
    this.selectMethod(this.primaryMethods[0] ?? 'RecoveryCode');
  }

  /** Typing clears the error; a full live code is sent at once. */
  private onCodeChange(value: string): void {
    this.error.set(null);
    if (this.isRecovery()) return;
    // Live codes are digits only: Arabic/Persian digits become 0–9, spaces/dashes pasted with them go.
    const digits = sanitizeNumericText(value).slice(0, 6);
    if (digits !== value) this.code.setValue(digits, { emitEvent: false });
    if (DIGITS_ONLY.test(digits)) this.verify();
  }

  sendEmailCode(): void {
    if (this.sending() || this.blockedFor() > 0) return;
    this.sending.set(true);
    this.error.set(null);
    this.loginService
      .sendTwoFactorCode(this.challenge.twoFactorToken)
      .pipe(finalize(() => this.sending.set(false)))
      .subscribe({
        next: () => {
          this.emailSent.set(true);
          this.resendIn.set(EMAIL_RESEND_SECONDS);
          this.focusCode();
        },
        error: (err) => this.handleError(err, 'd3.loginPage.twoFactor.errors.sendFailed'),
      });
  }

  /** Plain <form> (no NgForm here): stop the browser's own submit, which would reload the page. */
  onSubmit(event: Event): void {
    event.preventDefault();
    this.verify();
  }

  verify(): void {
    if (this.verifying() || this.blockedFor() > 0) return;
    if (!this.codeReady) {
      this.error.set(
        this.translate.instant(
          this.isRecovery() ? 'd3.loginPage.twoFactor.errors.recoveryRequired' : 'd3.loginPage.twoFactor.errors.codeInvalidFormat'
        )
      );
      this.shakeForm();
      return;
    }

    this.verifying.set(true);
    this.error.set(null);
    this.loginService
      .verifyTwoFactor(
        { twoFactorToken: this.challenge.twoFactorToken, method: this.method(), code: this.cleanCode() },
        this.rememberMe
      )
      .pipe(finalize(() => this.verifying.set(false)))
      .subscribe({
        next: (response) => this.completed.emit(response),
        error: (err) => {
          this.handleError(err, 'd3.loginPage.twoFactor.errors.verifyFailed');
          this.code.setValue('', { emitEvent: false });
          this.focusCode();
        },
      });
  }

  private handleError(err: unknown, fallbackKey: string): void {
    const wait = retryAfterSeconds(err);
    if (wait !== null) {
      this.blockedUntil = Date.now() + wait * 1000;
      this.blockedFor.set(wait);
      this.error.set(translatePlural(this.translate, 'd3.loginPage.twoFactor.errors.tooManyAttempts', wait));
      this.shakeForm();
      return;
    }
    if (err instanceof HttpErrorResponse && err.status === 401 && this.isChallengeExpired(err)) {
      this.exit.emit('expired');
      return;
    }
    this.error.set(extractApiErrorMessage(err, this.translate.instant(fallbackKey)));
    this.shakeForm();
  }

  /**
   * Counts a 429 wait down from its end time (BUG-4018). When it ends, the "too many attempts"
   * alert goes too: nothing else can set an error while blocked, so clearing it is safe.
   */
  private tickBlock(): void {
    if (this.blockedUntil === null) return;
    const left = Math.max(0, Math.ceil((this.blockedUntil - Date.now()) / 1000));
    this.blockedFor.set(left);
    if (left === 0) {
      this.blockedUntil = null;
      this.error.set(null);
    }
  }

  /** A 401 for the token (not the code): expired by its own clock, or named so by the server. */
  private isChallengeExpired(err: HttpErrorResponse): boolean {
    if (this.deadline !== null && this.deadline <= Date.now()) return true;
    const code = String(err.error?.errorCode ?? err.error?.code ?? '').toLowerCase();
    return code.includes('token');
  }

  private cleanCode(): string {
    const value = this.code.value.trim();
    return this.isRecovery() ? value : value.replace(/\s/g, '');
  }

  private focusCode(): void {
    setTimeout(() => this.codeInput?.nativeElement.focus());
  }

  private shakeForm(): void {
    this.shake.set(false);
    requestAnimationFrame(() => this.shake.set(true));
    setTimeout(() => this.shake.set(false), 500);
  }
}

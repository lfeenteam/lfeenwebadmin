import { Component, ElementRef, inject, signal } from '@angular/core';
import { MaterialModule } from '../../../../../material.module';
import { RouterModule } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { FormsModule, ReactiveFormsModule } from '@angular/forms';
import { CommonModule } from '@angular/common';
import { TranslateModule } from '@ngx-translate/core';

import { FormBuilder, FormGroup, Validators } from '@angular/forms';
import { LoginService } from '../../services/login/login.service';
import { SidebarService } from '../../services/sidebar.service';
import { PlatformService } from '../../services/platform.service';
import { ToastrService } from 'ngx-toastr';
import { ActivatedRoute, Router } from '@angular/router';
import { safeReturnUrl, withLang } from '../../../../../guards/return-url.util';
import { SessionEndReason, parseSessionEndReason } from '../../../../../guards/session-end.util';

import { TranslateService } from '@ngx-translate/core';
import { finalize } from 'rxjs';
import { CoreService } from '../../../../../services/core.service';
import { extractApiErrorMessage } from '../../utils/api-error.util';
import { emailWithDomainValidator } from '../../utils/email.util';
import { ThemeToggleComponent } from '../../../../../components/dashboard3/theme-toggle/theme-toggle.component';
import { AuthShowcaseComponent } from './auth-showcase/auth-showcase.component';
import { TwoFactorExit, TwoFactorStepComponent } from './two-factor-step/two-factor-step.component';
import { LoginResponse, TwoFactorChallenge, isTwoFactorChallenge } from '../../interfaces/login.model';

@Component({
  selector: 'app-login',
  standalone: true,
  imports: [
    MaterialModule,
    RouterModule,
    TablerIconsModule,
    FormsModule,
    ReactiveFormsModule,
    CommonModule,
    TranslateModule,
    AuthShowcaseComponent,
    ThemeToggleComponent,
    TwoFactorStepComponent,
  ],
  templateUrl: './login.component.html',
  styleUrl: './login.component.scss',
})
export class LoginComponent {
  readonly languages = [
    { code: 'ar', label: 'العربية', icon: '/assets/images/flag/icon-flag-es.svg' },
    { code: 'en', label: 'English', icon: '/assets/images/flag/icon-flag-en.svg' },
  ];

  loginForm: FormGroup;
  hide = true;
  loading = this.loginService.loading;
  readonly year = new Date().getFullYear();

  /** Server reasons shown above the fields: one message, or a list for several field errors. */
  readonly serverErrors = signal<string[]>([]);
  /** Why the admin was signed out, from the `reason` the interceptor/guard sent (BUG-3003). */
  readonly sessionNotice = signal<SessionEndReason | null>(null);
  readonly sessionNoticeIcons: Record<SessionEndReason, string> = {
    expired: 'clock-exclamation',
    elsewhere: 'shield-exclamation',
    passwordChanged: 'lock',
    revoked: 'logout',
    inactive: 'user-off',
    signedOut: 'logout',
  };
  readonly capsLock = signal(false);
  readonly shake = signal(false);
  /** Set when the password was right but the account asks for a 2FA code (TAS-2362). Memory only. */
  readonly twoFactorChallenge = signal<TwoFactorChallenge | null>(null);
  /** The challenge timed out: shown above the password form once the admin is sent back. */
  readonly twoFactorExpired = signal(false);
  private submitted = false;
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);

  get currentDir(): 'ltr' | 'rtl' {
    return this.translate.currentLang === 'ar' ? 'rtl' : 'ltr';
  }

  get targetLanguage() {
    const targetCode = this.translate.currentLang === 'ar' ? 'en' : 'ar';
    return this.languages.find(language => language.code === targetCode)!;
  }

  /** Translation key of the email field's error, once the admin has left the field or submitted. */
  get emailError(): string | null {
    const control = this.loginForm.controls['email'];
    if (!(this.submitted || control.touched) || control.valid) return null;
    return control.hasError('required')
      ? 'd3.loginPage.form.errors.emailRequired'
      : 'd3.loginPage.form.errors.emailInvalid';
  }

  get passwordError(): string | null {
    const control = this.loginForm.controls['password'];
    return (this.submitted || control.touched) && control.invalid
      ? 'd3.loginPage.form.errors.passwordRequired'
      : null;
  }

  /** TAS-3677: the admin's platforms, read before choosing where sign-in lands. */
  private platformService = inject(PlatformService);

  constructor(
    private fb: FormBuilder,
    private loginService: LoginService,
    private toastr: ToastrService,
    private router: Router,
    private route: ActivatedRoute,
    private translate: TranslateService,
    private settings: CoreService,
    private sidebarService: SidebarService
  ) {
    const savedEmail = localStorage.getItem('rememberedEmail');
    this.loginForm = this.fb.group({
      email: [savedEmail || '', [Validators.required, emailWithDomainValidator]],
      password: ['', [Validators.required]],
      rememberMe: [!!savedEmail],
    });
    this.sessionNotice.set(parseSessionEndReason(this.route.snapshot.queryParamMap.get('reason')));
  }

  /**
   * Typing or pasting in a field drops the messages. A browser's saved-password autofill
   * also fires `input` — as a plain Event, not an InputEvent — and Chrome only releases
   * those values on the admin's first press, i.e. on the mousedown of the sign-in button.
   * Removing the notice then moves the button away before the mouseup, so the click is
   * lost and a second one is needed. Those events are ignored: submit clears the messages.
   */
  onFieldInput(event: Event): void {
    if (event instanceof InputEvent) this.clearMessages();
  }

  /** The admin is acting on the form now: drop the sign-out notice and any server error. */
  clearMessages(): void {
    this.serverErrors.set([]);
    this.sessionNotice.set(null);
    this.twoFactorExpired.set(false);
  }

  changeLanguage(language: string): void {
    if (language === this.translate.currentLang) return;
    const dir = language === 'ar' ? 'rtl' : 'ltr';

    this.settings.setOptions({ language, dir }, true);
    this.translate.use(language);

    const urlSegments = this.router.url.split('/').filter(Boolean);
    if (urlSegments.length && ['ar', 'en'].includes(urlSegments[0])) {
      urlSegments[0] = language;
    } else {
      urlSegments.unshift(language);
    }
    this.router.navigateByUrl('/' + urlSegments.join('/'));
  }

  toggleLanguage(): void {
    this.changeLanguage(this.targetLanguage.code);
  }

  /**
   * The form is sent by Angular (no page load), so the browser can't always tell the login
   * succeeded and doesn't offer to save the password. After a successful login we hand it the
   * credentials explicitly; it then shows its own "Save password?" prompt (the admin may decline).
   * Browsers without the Credential Management API (Firefox, Safari) just skip this.
   */
  private offerToSavePassword(email: string, password: string): void {
    const PasswordCredentialCtor = (window as any).PasswordCredential;
    if (!PasswordCredentialCtor || !navigator.credentials?.store) return;
    try {
      const credential = new PasswordCredentialCtor({ id: email, password, name: email });
      navigator.credentials.store(credential).catch(() => undefined);
    } catch {
      // Not allowed here (e.g. an insecure origin) — nothing to do.
    }
  }

  checkCapsLock(event: KeyboardEvent): void {
    this.capsLock.set(!!event.getModifierState?.('CapsLock'));
  }

  /**
   * Sends keyboard and screen-reader users to the first field that failed (BUG-3732);
   * otherwise focus stays where Enter was pressed (the password). Deferred so the error
   * text and aria-invalid are rendered first and read out with the field.
   */
  private focusFirstInvalid(): void {
    const fields: [string, string][] = [['email', 'login-email'], ['password', 'login-password']];
    const id = fields.find(([name]) => this.loginForm.controls[name].invalid)?.[1];
    if (!id) return;
    setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>(`#${id}`)?.focus());
  }

  private shakeForm(): void {
    this.shake.set(false);
    requestAnimationFrame(() => this.shake.set(true));
    setTimeout(() => this.shake.set(false), 500);
  }

  onSubmit() {
    if (this.loading()) return;
    this.submitted = true;
    this.clearMessages();

    // The button stays enabled so the admin sees why the form can't be sent.
    if (this.loginForm.invalid) {
      this.loginForm.markAllAsTouched();
      this.shakeForm();
      this.focusFirstInvalid();
      return;
    }

    const { email, password, rememberMe } = this.loginForm.value;

    this.loginService.login({ email, password }, rememberMe)
      .pipe(finalize(() => this.loginService.loading.set(false)))
      .subscribe({
        next: (response) => {
          // Nothing is stored yet: the session starts once the code is verified.
          if (isTwoFactorChallenge(response)) {
            this.twoFactorChallenge.set(response);
            return;
          }
          this.completeLogin();
        },
        error: (err) => {
          // Several field errors (e.g. password rules) → a list in the alert above the fields.
          const fieldMessages: string[] = (Array.isArray(err?.error?.errors) ? err.error.errors : [])
            .map((e: any) => e?.message)
            .filter(Boolean);

          // Otherwise the server's localized reason (field error, then message); the generic
          // "Login Failed" only when there is no response body, e.g. a network failure.
          this.serverErrors.set(
            fieldMessages.length > 1
              ? fieldMessages
              : [extractApiErrorMessage(err, this.translate.instant('d3.loginPage.form.messages.error'))]
          );
          this.shakeForm();
        },
      });
  }

  /** The 2FA step verified the code; LoginService has already stored the session. */
  onTwoFactorCompleted(_response: LoginResponse): void {
    this.twoFactorChallenge.set(null);
    this.completeLogin();
  }

  /** Back to the password form: on request, or because the challenge expired. */
  onTwoFactorExit(reason: TwoFactorExit): void {
    this.twoFactorChallenge.set(null);
    this.loginForm.controls['password'].reset('');
    this.submitted = false;
    this.clearMessages();
    this.twoFactorExpired.set(reason === 'expired');
  }

  /** The session is stored (by login() or verifyTwoFactor()): remember, greet, and go in. */
  private completeLogin(): void {
    const { email, password, rememberMe } = this.loginForm.value;
    if (rememberMe) {
      localStorage.setItem('rememberedEmail', email);
    } else {
      localStorage.removeItem('rememberedEmail');
    }

    const successMsg = this.translate.instant('d3.loginPage.form.messages.success');
    this.toastr.success(successMsg, undefined, { timeOut: 6000, extendedTimeOut: 1500 });
    this.offerToSavePassword(email, password);

    // Back to the page that sent the admin here, in the language chosen on this page;
    // otherwise the first page they may open (BUG-2496 — not always the dashboard).
    const lang = this.translate.currentLang || 'en';
    const returnUrl = safeReturnUrl(this.route.snapshot.queryParamMap.get('returnUrl'));
    if (returnUrl) {
      this.router.navigateByUrl(withLang(returnUrl, lang));
      return;
    }
    // TAS-3677: the admin's platforms decide the landing page (picker or straight in), so they
    // are read first. load() never errors; with the ride flag off it answers at once.
    this.platformService.load().subscribe(() => this.router.navigateByUrl(this.sidebarService.landingUrl(lang)));
  }
}

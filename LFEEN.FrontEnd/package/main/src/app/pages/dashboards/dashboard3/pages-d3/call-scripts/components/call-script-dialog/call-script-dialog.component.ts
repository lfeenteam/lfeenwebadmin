import { ChangeDetectorRef, Component, DestroyRef, ElementRef, Inject, Injector, NgZone, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Observable, debounceTime, distinctUntilChanged, interval, startWith } from 'rxjs';
import { CommonModule } from '@angular/common';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { AbstractControl, FormArray, FormBuilder, FormControl, FormGroup, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { MatDialog, MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { DELETE_CONFIRM_A11Y, DeleteConfirmDialogComponent } from '../../../team-management/components/delete-confirm-dialog/delete-confirm-dialog.component';
import { CoreService } from 'src/app/services/core.service';
import { CallScript, CallScriptScenarioType, scenarioDisplayName, scenarioHint } from '../../interfaces/call-script.model';
import { CallScriptsService } from '../../services/call-scripts.service';
import { isCallScriptNotFound, isLastActiveConfirmRequired, resolveCallScriptError } from '../../interfaces/call-script-error.util';
import { isStaleError } from 'src/app/guards/stale-state.util';
import { callScriptVersionField } from '../../interfaces/call-script.model';
import { scrollToFirstError } from 'src/app/utils/scroll-to-error.util';
import { toLatinDigits } from '../../../../utils/digits.util';
import { RovingFocusDirective } from '../../../../directives/roving-focus.directive';
import { FieldErrorDirective } from '../../../../directives/field-error.directive';
import { focusFirstInvalid } from 'src/app/utils/focus-first-invalid.util';
import { guardDialogDismiss } from 'src/app/utils/guard-dialog-dismiss.util';

/** An option key as the API reads it: trimmed, Arabic-Indic/Persian digits as 0-9 («١» → «1», BUG-4032). */
export function normalizeOptionDigit(value: unknown): string {
  return toLatinDigits(value).trim();
}

// Validators.required lets "   " through; the API would then reject the trimmed empty value.
function requiredTrimmed(control: AbstractControl): ValidationErrors | null {
  return typeof control.value === 'string' && control.value.trim() ? null : { required: true };
}

// Mirrors the API rules for IVR scripts so bad data is caught before it reaches Voxa.
// Same list as IvrCallScriptValidation / IvrCallScriptContentRules on the API: absolute https URL,
// any host, audio extension compared case-insensitively.
export const CALL_SCRIPT_DESCRIPTION_MAX = 200;
export const CALL_SCRIPT_OPTIONS_MAX = 12;
const AUDIO_EXTENSIONS = /\.(mp3|wav|ogg|m4a|aac|wma)$/i;
const DIGIT_PATTERN = /^[0-9*#]$/;

/** https URL whose path ends with an audio extension. Empty values pass — pair with requiredTrimmed when mandatory. */
function httpsAudioUrl(control: AbstractControl): ValidationErrors | null {
  const value = typeof control.value === 'string' ? control.value.trim() : '';
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === 'https:' && !!url.hostname && AUDIO_EXTENSIONS.test(url.pathname) ? null : { audioUrl: true };
  } catch {
    return { audioUrl: true };
  }
}

function digitFormat(control: AbstractControl): ValidationErrors | null {
  const value = typeof control.value === 'string' ? normalizeOptionDigit(control.value) : '';
  return !value || DIGIT_PATTERN.test(value) ? null : { digit: true };
}

function trimmedMaxLength(max: number) {
  return (control: AbstractControl): ValidationErrors | null => {
    const value = typeof control.value === 'string' ? control.value.trim() : '';
    return value.length > max ? { maxlength: { requiredLength: max, actualLength: value.length } } : null;
  };
}

/** Array-level rules: no digit used twice, and at most CALL_SCRIPT_OPTIONS_MAX rows. */
function optionsRules(control: AbstractControl): ValidationErrors | null {
  const rows = (control as FormArray).controls;
  const errors: ValidationErrors = {};
  if (rows.length > CALL_SCRIPT_OPTIONS_MAX) errors['maxOptions'] = true;
  const seen = new Set<string>();
  for (const row of rows) {
    const digit = normalizeOptionDigit(row.get('digit')?.value);
    if (!digit) continue;
    if (seen.has(digit)) { errors['duplicateDigit'] = true; break; }
    seen.add(digit);
  }
  return Object.keys(errors).length ? errors : null;
}

/** Result of the in-browser check of the main audio file. */
export type CallScriptFileState = 'idle' | 'loading' | 'ok' | 'error';

/**
 * Which confirmation to show before saving a version that will be active although its main file
 * did not pass the in-browser check (BUG-4127): 'error' = the file failed to load, 'loading' =
 * the check has not finished yet; null = no confirmation. Inactive versions are not asked about:
 * they don't reach any call, and the field already shows the error. Not a hard block, because the
 * browser can fail on files the IVR plays (e.g. .wma in Chromium, or a host this network can't reach).
 */
export function unverifiedAudioConfirm(fileState: CallScriptFileState, willBeActive: boolean): 'error' | 'loading' | null {
  if (!willBeActive) return null;
  return fileState === 'error' || fileState === 'loading' ? fileState : null;
}

export interface CallScriptDialogData {
  /** The fixed scenario values the API accepts — used only to populate the picker. */
  scenarios: CallScriptScenarioType[];
  /** Present when editing an existing script; absent when creating a new one. */
  script?: CallScript;
}

/**
 * Returned via afterClosed(): the saved script once the API accepted the create/update, or
 * 'notFound' when the edited version was deleted meanwhile — the page then reloads its list (BUG-4359).
 */
export type CallScriptDialogResult = CallScript | 'notFound' | 'stale';

@Component({
  selector: 'app-call-script-dialog',
  standalone: true,
  imports: [RovingFocusDirective, CommonModule, MaterialModule, TablerIconsModule, TranslateModule, ReactiveFormsModule, FieldErrorDirective],
  templateUrl: './call-script-dialog.component.html',
  styleUrls: ['./call-script-dialog.component.scss', './call-script-dialog-layout.scss']
})
export class CallScriptDialogComponent {
  private translate = inject(TranslateService);
  private coreService = inject(CoreService);
  private service = inject(CallScriptsService);
  private destroyRef = inject(DestroyRef);
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private injector = inject(Injector);
  private matDialog = inject(MatDialog);
  private cdr = inject(ChangeDetectorRef);

  /** True while the create/update request is in flight — blocks double submits and closing. */
  readonly submitting = signal(false);
  /** Server/transport error shown inside the dialog so the admin can fix the form and retry. */
  readonly serverError = signal('');

  readonly dirSignal = computed(() => this.coreService.getOptionsSignal()().dir);

  readonly descriptionMax = CALL_SCRIPT_DESCRIPTION_MAX;
  readonly optionsMax = CALL_SCRIPT_OPTIONS_MAX;

  form: FormGroup;

  constructor(
    private fb: FormBuilder,
    public dialogRef: MatDialogRef<CallScriptDialogComponent, CallScriptDialogResult>,
    @Inject(MAT_DIALOG_DATA) public data: CallScriptDialogData
  ) {
    const seedOptions = this.data.script?.options?.length
      ? this.data.script.options
      : [{ digit: '', description: '', responseMessageFileUrl: null }];

    this.form = this.fb.group({
      // Fixed at creation and not part of the update payload — locked once a script exists.
      scenarioType: [{ value: this.data.script?.scenarioType || '', disabled: this.isEditMode }, [Validators.required]],
      audioFileUrl: [this.data.script?.audioFileUrl || '', [requiredTrimmed, httpsAudioUrl]],
      isActive: [this.data.script?.isActive ?? false],
      options: this.fb.array(seedOptions.map(o => this.buildOptionGroup(o)), { validators: optionsRules }),
    });

    // A stale server message would point at a field the admin may already have fixed.
    this.form.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => { if (this.serverError()) this.serverError.set(''); });

    // Check the main file can be played while the admin types its URL.
    this.form.get('audioFileUrl')!.valueChanges
      .pipe(startWith(this.form.get('audioFileUrl')!.value), debounceTime(500), distinctUntilChanged(), takeUntilDestroyed(this.destroyRef))
      .subscribe(() => this.checkMainFile());

    this.destroyRef.onDestroy(() => this.stopPreview());

    // Call timer on the phone preview (decorative).
    interval(1000).pipe(takeUntilDestroyed(this.destroyRef)).subscribe(n => this.callSec.set(n + 1));

    this.initialSnapshot = this.formSnapshot();
    // Esc / backdrop ask first when something was changed; never mid-save (BUG-4246).
    guardDialogDismiss({ dialogRef, isDirty: () => this.formSnapshot() !== this.initialSnapshot, isBusy: () => this.submitting(), close: () => this.close() });
  }

  private readonly initialSnapshot: string;

  /** The form as it would be sent (trimmed), so typing then deleting isn't an edit. */
  private formSnapshot(): string {
    const v = this.form.getRawValue();
    return JSON.stringify([
      v.scenarioType ?? '',
      `${v.audioFileUrl ?? ''}`.trim(),
      !!v.isActive,
      (v.options ?? []).map((o: { digit?: string; description?: string; responseMessageFileUrl?: string | null }) => [
        `${o.digit ?? ''}`.trim(), `${o.description ?? ''}`.trim(), `${o.responseMessageFileUrl ?? ''}`.trim(),
      ]),
    ]);
  }

  // ── Phone preview + readiness rings (display only) ──

  readonly keypad = ['1', '2', '3', '4', '5', '6', '7', '8', '9', '*', '0', '#'];
  readonly keyLetters: Record<string, string> = { '2': 'ABC', '3': 'DEF', '4': 'GHI', '5': 'JKL', '6': 'MNO', '7': 'PQRS', '8': 'TUV', '9': 'WXYZ', '0': '+' };
  readonly callSec = signal(0);
  /** Circumference of the readiness rings (r = 22). */
  readonly ringLength = 2 * Math.PI * 22;

  get activeCtrl(): FormControl {
    return this.form.get('isActive') as FormControl;
  }

  get usedDigits(): string[] {
    return this.options.controls.map(c => normalizeOptionDigit(c.get('digit')?.value)).filter(Boolean);
  }

  /** Rows whose digit and description are both valid. */
  get doneCount(): number {
    return this.options.controls.filter(c => c.get('digit')?.valid && c.get('description')?.valid).length;
  }

  get hasDuplicate(): boolean {
    return this.options.hasError('duplicateDigit');
  }

  get scenarioOk(): boolean {
    return !!this.form.getRawValue().scenarioType;
  }

  get optionsOk(): boolean {
    return this.doneCount === this.options.length && !this.hasDuplicate;
  }

  get fileRatio(): number {
    const st = this.fileState();
    return st === 'ok' || st === 'error' ? 1 : st === 'loading' ? 0.5 : 0;
  }

  get optionsRatio(): number {
    return this.hasDuplicate ? 1 : this.options.length ? this.doneCount / this.options.length : 0;
  }

  ringOffset(ratio: number): number {
    return this.ringLength * (1 - ratio);
  }

  get callTime(): string {
    const n = this.callSec();
    return `${String(Math.floor(n / 60)).padStart(2, '0')}:${String(n % 60).padStart(2, '0')}`;
  }

  // ── Layout helpers (display only) ──

  scenarioIcon(type: string): string {
    return type === 'ExtensionOfferAvailable' ? 'gift' : type === 'ExtensionNotAvailable' ? 'calendar-x' : 'phone-call';
  }

  pickScenario(type: CallScriptScenarioType): void {
    const c = this.form.get('scenarioType');
    if (!c || c.disabled) return;
    c.setValue(type);
    c.markAsTouched();
  }

  /** Digits typed so far, for the flow summary at the top. */
  get digits(): string[] {
    return this.options.controls.map(c => normalizeOptionDigit(c.get('digit')?.value) || '?');
  }

  get currentScenario(): string {
    return this.form.getRawValue().scenarioType || '';
  }

  // ── File check + preview (plays the real file in an <audio> element) ──

  private readonly zone = inject(NgZone);
  private readonly player = typeof Audio !== 'undefined' ? new Audio() : null;
  /** idle = nothing to check · loading · ok · error (the browser could not load the file). */
  readonly fileState = signal<CallScriptFileState>('idle');
  readonly fileDuration = signal(0);
  readonly previewKey = signal<string | null>(null);
  readonly previewProgress = signal(0);
  readonly previewTime = signal(0);
  private probe?: HTMLAudioElement;

  private checkMainFile(): void {
    const c = this.form.get('audioFileUrl');
    const url = `${c?.value ?? ''}`.trim();
    this.probe?.removeAttribute('src');
    if (!url || c?.invalid || typeof Audio === 'undefined') { this.fileState.set('idle'); return; }
    this.fileState.set('loading');
    const probe = new Audio();
    probe.preload = 'metadata';
    probe.addEventListener('loadedmetadata', () => this.zone.run(() => {
      if (this.probe !== probe) return;
      this.fileDuration.set(isFinite(probe.duration) ? probe.duration : 0);
      this.fileState.set('ok');
    }), { once: true });
    probe.addEventListener('error', () => this.zone.run(() => { if (this.probe === probe) this.fileState.set('error'); }), { once: true });
    this.probe = probe;
    probe.src = url;
  }

  togglePreview(key: string, url: string | null | undefined): void {
    const a = this.player;
    const src = `${url ?? ''}`.trim();
    if (!a || !src) return;
    if (this.previewKey() === key) { a.pause(); this.previewKey.set(null); return; }
    if (!a.dataset['wired']) {
      a.dataset['wired'] = '1';
      a.addEventListener('timeupdate', () => this.zone.run(() => {
        this.previewTime.set(a.currentTime);
        this.previewProgress.set(a.duration ? a.currentTime / a.duration : 0);
      }));
      a.addEventListener('ended', () => this.zone.run(() => this.stopPreview()));
      a.addEventListener('error', () => this.zone.run(() => {
        if (this.previewKey() === 'main') this.fileState.set('error');
        this.previewKey.set(null);
      }));
    }
    a.src = src;
    this.previewProgress.set(0);
    this.previewTime.set(0);
    this.previewKey.set(key);
    a.play().catch(() => { if (this.previewKey() === key) this.previewKey.set(null); });
  }

  seekPreview(ratio: number): void {
    const a = this.player;
    if (!a) return;
    if (this.previewKey() !== 'main') this.togglePreview('main', this.form.get('audioFileUrl')?.value);
    const go = () => { if (a.duration) a.currentTime = ratio * a.duration; };
    a.readyState >= 1 ? go() : a.addEventListener('loadedmetadata', go, { once: true });
  }

  private stopPreview(): void {
    this.player?.pause();
    this.previewKey.set(null);
    this.previewProgress.set(0);
    this.previewTime.set(0);
  }

  fmtTime(sec: number): string {
    const s = Math.max(0, Math.floor(sec));
    return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
  }

  readonly waveBars = Array.from({ length: 44 }, (_, i) => Math.round((0.25 + Math.abs(Math.sin(i * 0.7 + 1.3) * Math.cos(i * 0.23)) * 0.75) * 100));

  get isEditMode(): boolean {
    return !!this.data.script;
  }

  get options(): FormArray {
    return this.form.get('options') as FormArray;
  }

  private buildOptionGroup(o?: { digit: string; description: string; responseMessageFileUrl?: string | null }): FormGroup {
    return this.fb.group({
      digit: [o?.digit || '', [requiredTrimmed, digitFormat]],
      description: [o?.description || '', [requiredTrimmed, trimmedMaxLength(CALL_SCRIPT_DESCRIPTION_MAX)]],
      responseMessageFileUrl: [o?.responseMessageFileUrl || '', [httpsAudioUrl]],
    });
  }

  /** Error to show under a control once touched, as a translation key suffix — first failing rule wins. */
  controlError(control: AbstractControl | null, rules: string[][]): string | null {
    if (!control || !control.invalid || !control.touched) return null;
    const hit = rules.find(([error]) => control.hasError(error));
    return hit ? hit[1] : null;
  }

  /** True when this row's digit is also used by another row — marks both rows, not just the array. */
  isDuplicateDigit(index: number): boolean {
    const digit = normalizeOptionDigit(this.options.at(index).get('digit')?.value);
    if (!digit) return false;
    return this.options.controls.some((row, i) => i !== index && normalizeOptionDigit(row.get('digit')?.value) === digit);
  }

  descriptionLength(index: number): number {
    return (this.options.at(index).get('description')?.value ?? '').trim().length;
  }

  get canAddOption(): boolean {
    return this.options.length < CALL_SCRIPT_OPTIONS_MAX;
  }

  scenarioName(scenarioType: CallScriptScenarioType, apiLabel?: string | null): string {
    return scenarioDisplayName(this.translate, scenarioType, apiLabel);
  }

  scenarioHintText(scenarioType: CallScriptScenarioType): string {
    return scenarioHint(this.translate, scenarioType);
  }

  addOption(): void {
    if (!this.canAddOption) return;
    this.options.push(this.buildOptionGroup());
  }

  // The IVR provider requires at least one menu item, so the last row can't be removed.
  removeOption(index: number): void {
    if (this.options.length <= 1) return;
    this.options.removeAt(index);
  }

  /**
   * Saves from inside the dialog and closes only on success. On any failure (400, 5xx, network)
   * the dialog stays open with everything the admin typed, and the error is shown in place.
   */
  save(): void {
    // Known up front: ask first and send once with the confirmation, instead of a refused request.
    // The API's IVR_SCRIPT_LAST_ACTIVE_CONFIRM_REQUIRED stays handled in submit() for the cases the
    // screen can't see (e.g. the list changed since it was loaded).
    if (!this.submitting() && this.form.valid && this.leavesScenarioEmpty) {
      this.confirmLeaveScenarioEmpty();
      return;
    }
    // The two confirmations never meet: this one needs the toggle on, the one above needs it off.
    const unverified = this.unverifiedFile;
    if (!this.submitting() && this.form.valid && unverified) {
      this.confirmUnverifiedFile(unverified);
      return;
    }
    this.submit(false);
  }

  /** Set when the version will be active but its main file did not pass the check (BUG-4127). */
  get unverifiedFile(): 'error' | 'loading' | null {
    return unverifiedAudioConfirm(this.fileState(), !!this.activeCtrl.value);
  }

  private confirmUnverifiedFile(reason: 'error' | 'loading'): void {
    const type = this.form.getRawValue().scenarioType as CallScriptScenarioType;
    const scenario = this.scenarioName(type, this.data.script?.scenarioLabel);
    this.matDialog.open(DeleteConfirmDialogComponent, {
      ...DELETE_CONFIRM_A11Y,
      width: '460px',
      data: {
        title: 'd3.callScripts.unverifiedFileConfirm.title',
        message: this.translate.instant(
          reason === 'error' ? 'd3.callScripts.unverifiedFileConfirm.messageError' : 'd3.callScripts.unverifiedFileConfirm.messageLoading',
          { scenario }
        ),
        tone: 'warning',
        confirmLabel: 'd3.callScripts.unverifiedFileConfirm.action',
      },
      panelClass: ['custom-confirm-dialog', 'd3c-ink-btn'],
    }).afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(confirmed => {
      if (confirmed) this.submit(false);
    });
  }

  /**
   * True while editing the active version with the toggle switched off. Only one version per
   * scenario can be active, so saving would leave the scenario without a script — warned in place;
   * the API still decides and asks for confirmation (IVR_SCRIPT_LAST_ACTIVE_CONFIRM_REQUIRED).
   */
  get leavesScenarioEmpty(): boolean {
    return !!this.data.script?.isActive && !this.activeCtrl.value;
  }

  private submit(confirmLeaveScenarioWithoutScript: boolean): void {
    if (this.submitting()) return;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      // The footer button stays in view while the error can sit below the dialog body's fold
      // (390px: message at y≈871, body visible to y≈699), so bring the first message into view (BUG-2666).
      scrollToFirstError(this.host.nativeElement, this.injector, '.field-error-msg');
      // And put focus on that field so its reason is read out; the scroll above places the view (BUG-4210).
      focusFirstInvalid(this.cdr, this.host.nativeElement, { preventScroll: true });
      return;
    }

    // getRawValue() (not .value) so the disabled scenarioType control is still included in edit mode.
    const value = this.form.getRawValue();
    const audioFileUrl: string = value.audioFileUrl.trim();
    const options = value.options.map((o: { digit: string; description: string; responseMessageFileUrl: string }) => ({
      digit: normalizeOptionDigit(o.digit),
      description: o.description.trim(),
      responseMessageFileUrl: o.responseMessageFileUrl?.trim() || null,
    }));
    const isActive: boolean = value.isActive;

    const request$: Observable<CallScript> = this.data.script
      ? this.service.update(this.data.script.id, {
          audioFileUrl, options, isActive,
          ...(confirmLeaveScenarioWithoutScript ? { confirmLeaveScenarioWithoutScript: true } : {}),
          ...callScriptVersionField(this.data.script),
        })
      : this.service.create({ scenarioType: value.scenarioType, audioFileUrl, options, isActive });

    this.setSubmitting(true);
    this.serverError.set('');

    request$.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: saved => {
        this.setSubmitting(false);
        this.dialogRef.close(saved);
      },
      error: err => {
        this.setSubmitting(false);
        // The API saved nothing: ask once, then send the same body again with the confirmation.
        if (!confirmLeaveScenarioWithoutScript && this.data.script && isLastActiveConfirmRequired(err)) {
          this.confirmLeaveScenarioEmpty();
          return;
        }
        // The version is gone: retrying can only fail again, so close and let the page refresh (BUG-4359).
        if (this.data.script && isCallScriptNotFound(err)) {
          this.stopPreview();
          this.dialogRef.close('notFound');
          return;
        }
        // TAS-3308: saved elsewhere since this dialog opened — nothing was written. The shared
        // message is shown; close so the page reloads the saved version (never resent).
        if (this.data.script && isStaleError(err)) {
          this.stopPreview();
          this.dialogRef.close('stale');
          return;
        }
        this.serverError.set(resolveCallScriptError(err, this.translate));
      },
    });
  }

  private confirmLeaveScenarioEmpty(): void {
    const scenario = this.scenarioName(this.data.script!.scenarioType, this.data.script!.scenarioLabel);
    this.matDialog.open(DeleteConfirmDialogComponent, {
      ...DELETE_CONFIRM_A11Y,
      width: '460px',
      data: {
        title: 'd3.callScripts.lastActiveConfirm.title',
        message: this.translate.instant('d3.callScripts.lastActiveConfirm.message', { scenario }),
        tone: 'warning',
        confirmLabel: 'd3.callScripts.lastActiveConfirm.action',
      },
      panelClass: ['custom-confirm-dialog', 'd3c-ink-btn'],
    }).afterClosed().pipe(takeUntilDestroyed(this.destroyRef)).subscribe(confirmed => {
      if (confirmed) this.submit(true);
    });
  }

  close(): void {
    if (this.submitting()) return;
    this.stopPreview();
    this.dialogRef.close();
  }

  // Backdrop click / Esc are ignored while this is on (guardDialogDismiss keeps disableClose on).
  private setSubmitting(value: boolean): void {
    this.submitting.set(value);
  }
}

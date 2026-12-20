import { Component, DestroyRef, EventEmitter, OnInit, Output, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { AbstractControl, FormBuilder, ReactiveFormsModule, ValidationErrors, Validators } from '@angular/forms';
import { MatDialog } from '@angular/material/dialog';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Observable, Subscription, filter, of } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { LoginService } from '../../../services/login/login.service';
import { SingleDateCalendarComponent } from '../../all-bookings/components/single-date-calendar/single-date-calendar.component';
import { TimeSelectComponent } from '../../platform-offers/components/time-select/time-select.component';
import { OfferConfirmDialogComponent, OfferConfirmDialogData } from '../../platform-offers/components/offer-confirm-dialog/offer-confirm-dialog.component';
import {
  API_APP, CONTROL_CENTER_APP_OPTIONS, ControlCenterApp, MaintenanceTarget, ReleaseConfig, SaveMaintenanceRequest,
} from '../interfaces/control-center.model';
import { ControlCenterError, parseControlCenterError } from '../interfaces/control-center-error.util';
import { APP_RUNTIME_PERMISSIONS, hasAppRuntimePermission } from '../interfaces/control-center-permissions';
import { formatRiyadh, riyadhLocalToOffset, riyadhNowLocal, riyadhToday, utcToRiyadhLocal } from '../interfaces/riyadh-time.util';
import { ControlCenterService } from '../services/control-center.service';
import { PhoneFrameComponent } from '../phone-frame/phone-frame.component';
import { appLocale } from 'src/app/utils/locale-format.util';
import { RovingFocusDirective } from '../../../directives/roving-focus.directive';
import { confirmLeaveUnsaved } from 'src/app/utils/confirm-leave-unsaved.util';

const MESSAGE_MAX = 1000;

type ScheduleField = 'startsAt' | 'endsAt';

/**
 * What a platform is really doing, like the API's AppRuntimeRules: `isMaintenanceEnabled`
 * alone stays true after the window ended and is also true for a window still ahead.
 */
export type MaintenanceState = 'off' | 'active' | 'scheduled' | 'expired';

const toMs = (utc: string | null): number | null => {
  if (!utc) return null;
  const ms = Date.parse(utc);
  return Number.isNaN(ms) ? null : ms;
};

export function maintenanceState(r: ReleaseConfig, now = Date.now()): MaintenanceState {
  if (!r.isMaintenanceEnabled) return 'off';
  const end = toMs(r.maintenanceEndsAtUtc);
  if (end !== null && end <= now) return 'expired';
  if (r.isMaintenanceActiveNow) return 'active';
  const start = toMs(r.maintenanceStartsAtUtc);
  return start !== null && start > now ? 'scheduled' : 'active';
}

/** Two platforms "agree" when they'd behave the same; an ended window counts as off. */
function stateKey(r: ReleaseConfig): string {
  const state = maintenanceState(r);
  if (state === 'off' || state === 'expired') return 'off';
  return `${state}|${toMs(r.maintenanceStartsAtUtc) ?? ''}|${toMs(r.maintenanceEndsAtUtc) ?? ''}`;
}

/**
 * The stored messages, kept even while maintenance is off (BUG-4528). Empty, null and
 * whitespace-only all mean "the app's default text", so they count as the same.
 */
function messageKey(r: ReleaseConfig): string {
  return JSON.stringify([(r.maintenanceMessageAr ?? '').trim(), (r.maintenanceMessageEn ?? '').trim()]);
}

/**
 * A schedule needs at least one end of the window: an empty start means "from now",
 * an empty end means "until switched off". The end must follow the start and be ahead.
 * Values are Riyadh wall-clock "yyyy-MM-ddTHH:mm", so plain string comparison works.
 */
function scheduleValidator(group: AbstractControl): ValidationErrors | null {
  const { enabled, scheduled, startsAt, endsAt } = group.value as {
    enabled: boolean; scheduled: boolean; startsAt: string | null; endsAt: string | null;
  };
  if (!enabled || !scheduled) return null;
  if (!startsAt && !endsAt) return { scheduleRequired: true };
  if (startsAt && endsAt && endsAt <= startsAt) return { scheduleOrder: true };
  if (endsAt && endsAt <= riyadhNowLocal()) return { schedulePast: true };
  return null;
}

@Component({
  selector: 'app-control-center-maintenance',
  standalone: true,
  imports: [RovingFocusDirective, CommonModule, ReactiveFormsModule, MaterialModule, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent, PhoneFrameComponent, SingleDateCalendarComponent, TimeSelectComponent],
  templateUrl: './maintenance.component.html',
  styleUrl: './maintenance.component.scss'
})
export class MaintenanceComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private dialog = inject(MatDialog);
  private fb = inject(FormBuilder);
  private login = inject(LoginService);
  private service = inject(ControlCenterService);

  /** Fires after a successful save, so the page can refresh the summary. */
  @Output() saved = new EventEmitter<void>();

  readonly messageMax = MESSAGE_MAX;

  currentLang = this.translate.currentLang || 'ar';
  selectedApp: ControlCenterApp = 'client';

  loading = false;
  /** Why the releases couldn't be read (null = no error). */
  loadError: string | null = null;
  saving = false;
  /** Server-side rejection: per-field messages + the general one shown above the actions. */
  serverError: ControlCenterError | null = null;

  /** Android + iOS rows for the selected app (Web is filtered out). */
  private releases: ReleaseConfig[] = [];
  private request?: Subscription;

  readonly appOptions = CONTROL_CENTER_APP_OPTIONS;

  readonly targetOptions: { value: MaintenanceTarget; labelKey: string }[] = [
    { value: 'All', labelKey: 'd3.controlCenter.maintenance.targets.all' },
    { value: 'Ios', labelKey: 'd3.controlCenter.maintenance.targets.ios' },
    { value: 'Android', labelKey: 'd3.controlCenter.maintenance.targets.android' },
  ];

  readonly scheduleFields: { name: ScheduleField; labelKey: string; hintKey: string }[] = [
    { name: 'startsAt', labelKey: 'd3.controlCenter.maintenance.startsAt', hintKey: 'd3.controlCenter.maintenance.startsAtHint' },
    { name: 'endsAt', labelKey: 'd3.controlCenter.maintenance.endsAt', hintKey: 'd3.controlCenter.maintenance.endsAtHint' },
  ];

  readonly form = this.fb.nonNullable.group({
    target: this.fb.nonNullable.control<MaintenanceTarget>('All'),
    enabled: false,
    scheduled: false,
    startsAt: this.fb.control<string | null>(null),
    endsAt: this.fb.control<string | null>(null),
    messageAr: ['', Validators.maxLength(MESSAGE_MAX)],
    messageEn: ['', Validators.maxLength(MESSAGE_MAX)],
  }, { validators: scheduleValidator });

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => { this.currentLang = event.lang; });
    // Any edit makes a previous server rejection stale.
    this.form.valueChanges
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => { this.serverError = null; });
  }

  ngOnInit(): void {
    if (!this.canManage) this.form.disable({ emitEvent: false });
    this.load();
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get canManage(): boolean {
    return hasAppRuntimePermission(this.login, APP_RUNTIME_PERMISSIONS.manageMaintenance);
  }

  // ── Loading ─────────────────────────────────────────────────

  /**
   * Edits not saved yet (BUG-4245). False while the releases load or failed to load: the
   * form then shows nothing the admin typed for this app.
   */
  hasUnsavedChanges(): boolean {
    return this.canManage && this.form.dirty && !this.loading && !this.loadError;
  }

  /**
   * Runs `action` right away when nothing would be lost; otherwise only after the admin agrees
   * to drop the edits. Synchronous in the first case, so nothing changes for a clean form.
   */
  private afterDiscard(action: () => void): void | Promise<void> {
    if (!this.hasUnsavedChanges()) return action();
    return confirmLeaveUnsaved(this.dialog).then(leave => { if (leave) action(); });
  }

  selectApp(app: ControlCenterApp): void | Promise<void> {
    if (app === this.selectedApp || this.saving) return;
    return this.afterDiscard(() => {
      // Another pick may have landed while the confirm was open.
      if (app === this.selectedApp || this.saving) return;
      this.selectedApp = app;
      this.load();
    });
  }

  load(): void {
    this.request?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.serverError = null;
    this.request = this.service.getReleases(this.selectedApp).subscribe({
      next: rows => {
        this.releases = rows.filter(r => r.platform === 'Android' || r.platform === 'Ios');
        this.applyFromReleases(this.form.controls.target.value);
        this.loading = false;
      },
      error: err => {
        this.loading = false;
        this.loadError = parseControlCenterError(err, this.translate).message;
      },
    });
  }

  /**
   * Switching the target re-reads that platform's saved values, so pending edits are asked
   * about first (BUG-4245).
   */
  setTarget(target: MaintenanceTarget): void | Promise<void> {
    if (target === this.form.controls.target.value) return;
    return this.afterDiscard(() => {
      if (target !== this.form.controls.target.value) this.applyFromReleases(target);
    });
  }

  private rowsFor(target: MaintenanceTarget): ReleaseConfig[] {
    return target === 'All' ? this.releases : this.releases.filter(r => r.platform === target);
  }

  /**
   * Fills the form from the targeted rows. With "All" the platforms may disagree; the one
   * locking users out now wins, then a scheduled one, else iOS. `mixedNote` explains it.
   * A window that already ended is shown as off (its old dates dropped), so only the
   * message can be edited without first inventing a new future end time.
   */
  private applyFromReleases(target: MaintenanceTarget): void {
    const source = this.sourceFor(target);
    const live = !!source && (maintenanceState(source) === 'active' || maintenanceState(source) === 'scheduled');
    const startsAt = live && source.maintenanceStartsAtUtc ? utcToRiyadhLocal(source.maintenanceStartsAtUtc) : null;
    const endsAt = live && source.maintenanceEndsAtUtc ? utcToRiyadhLocal(source.maintenanceEndsAtUtc) : null;
    this.form.reset({
      target,
      enabled: live,
      scheduled: !!(startsAt || endsAt),
      startsAt,
      endsAt,
      messageAr: source?.maintenanceMessageAr ?? '',
      messageEn: source?.maintenanceMessageEn ?? '',
    }, { emitEvent: false });
    if (!this.canManage) this.form.disable({ emitEvent: false });
    this.serverError = null;
  }

  /** The row whose values fill the form: the one locking users out now, then a scheduled one, else iOS. */
  private sourceFor(target: MaintenanceTarget): ReleaseConfig | undefined {
    const rows = this.rowsFor(target);
    return rows.find(r => maintenanceState(r) === 'active')
      ?? rows.find(r => maintenanceState(r) === 'scheduled')
      ?? rows.find(r => r.platform === 'Ios')
      ?? rows[0];
  }

  /** iOS and Android would behave differently (state or window). */
  private get statesDiffer(): boolean {
    return this.releases.length >= 2 && new Set(this.releases.map(stateKey)).size > 1;
  }

  /** iOS and Android keep different messages — "All" shows only one of them (BUG-4528). */
  private get messagesDiffer(): boolean {
    return this.releases.length >= 2 && new Set(this.releases.map(messageKey)).size > 1;
  }

  /** The platforms disagree on state, window or message — "All" can show only one. */
  get platformsDiffer(): boolean {
    return this.statesDiffer || this.messagesDiffer;
  }

  /** "Settings differ — Android: …, iOS: …" — shown under "All" when the platforms disagree. */
  get mixedNote(): string | null {
    if (this.form.controls.target.value !== 'All' || !this.platformsDiffer) return null;
    const parts = this.statesDiffer
      ? this.releases.map(r => `${this.platformLabel(r)}: ${this.describeState(r)}`)
      : [];
    const shown = this.sourceFor('All');
    if (this.messagesDiffer && shown) {
      parts.push(this.translate.instant('d3.controlCenter.maintenance.messagesDiffer', { platform: this.platformLabel(shown) }));
    }
    const details = parts.join(this.currentLang === 'en' ? '; ' : '، ');
    return this.translate.instant('d3.controlCenter.maintenance.mixedNote', { details });
  }

  /**
   * "The scheduled maintenance on Android ended on …" — the window passed, so the form shows
   * it as off. Not shown when another targeted platform is still on (`mixedNote` covers it).
   */
  get expiredNote(): string | null {
    const rows = this.rowsFor(this.form.controls.target.value);
    if (rows.some(r => maintenanceState(r) === 'active' || maintenanceState(r) === 'scheduled')) return null;
    const notes = rows
      .filter(r => maintenanceState(r) === 'expired')
      .map(r => this.translate.instant('d3.controlCenter.maintenance.expiredNote', {
        platform: this.platformLabel(r),
        end: formatRiyadh(r.maintenanceEndsAtUtc!, this.currentLang),
      }));
    return notes.length ? notes.join(' ') : null;
  }

  private platformLabel(r: ReleaseConfig): string {
    return this.translate.instant(`d3.controlCenter.platforms.${r.platform}`);
  }

  private describeState(r: ReleaseConfig): string {
    const key = 'd3.controlCenter.maintenance.states';
    const start = r.maintenanceStartsAtUtc ? formatRiyadh(r.maintenanceStartsAtUtc, this.currentLang) : null;
    const end = r.maintenanceEndsAtUtc ? formatRiyadh(r.maintenanceEndsAtUtc, this.currentLang) : null;
    switch (maintenanceState(r)) {
      case 'active':
        return end ? this.translate.instant(`${key}.activeUntil`, { end }) : this.translate.instant(`${key}.activeOpen`);
      case 'scheduled':
        return end
          ? this.translate.instant(`${key}.scheduledWindow`, { start, end })
          : this.translate.instant(`${key}.scheduledFrom`, { start });
      case 'expired':
        return this.translate.instant(`${key}.expired`);
      default:
        return this.translate.instant(`${key}.off`);
    }
  }

  /** Locked out right now on at least one targeted platform. */
  get isActiveNow(): boolean {
    return this.rowsFor(this.form.controls.target.value).some(r => r.isMaintenanceActiveNow);
  }

  // ── Schedule date/time (Riyadh wall-clock "yyyy-MM-ddTHH:mm") ─

  datePart(value: string | null): string {
    return value ? value.slice(0, 10) : '';
  }

  timePart(value: string | null): string {
    return value && value.length >= 16 ? value.slice(11, 16) : '';
  }

  minDateFor(name: ScheduleField): string {
    const today = riyadhToday();
    if (name === 'startsAt') return today;
    const start = this.datePart(this.form.controls.startsAt.value);
    return start > today ? start : today;
  }

  setDatePart(name: ScheduleField, iso: string): void {
    const control = this.form.controls[name];
    control.setValue(`${iso}T${this.timePart(control.value) || '00:00'}`);
    control.markAsDirty();
  }

  setTimePart(name: ScheduleField, time: string): void {
    const control = this.form.controls[name];
    control.setValue(`${this.datePart(control.value) || riyadhToday()}T${time}`);
    control.markAsDirty();
  }

  clearDate(name: ScheduleField): void {
    const control = this.form.controls[name];
    control.setValue(null);
    control.markAsDirty();
  }

  dateTimeLabel(value: string | null): string {
    const iso = this.datePart(value);
    if (!iso) return '';
    const [y, m, d] = iso.split('-').map(Number);
    const [h, min] = (this.timePart(value) || '00:00').split(':').map(Number);
    // Built as a UTC date and formatted in UTC so the browser's own zone never shifts it.
    const at = new Date(Date.UTC(y, m - 1, d, h, min));
    const locale = appLocale(this.currentDir === 'rtl' ? 'ar' : 'en');
    const date = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', day: 'numeric', month: 'short', year: 'numeric', calendar: 'gregory' }).format(at);
    const time = new Intl.DateTimeFormat(locale, { timeZone: 'UTC', hour: 'numeric', minute: '2-digit', hour12: true }).format(at);
    return `${date} · ${time}`;
  }

  get scheduleError(): string | null {
    const server = this.serverError?.fieldErrors;
    if (server?.['startsAt'] || server?.['endsAt']) return null;
    const errors = this.form.errors;
    if (!errors) return null;
    const touched = this.form.controls.startsAt.touched || this.form.controls.endsAt.touched || this.form.controls.scheduled.dirty;
    if (!touched) return null;
    if (errors['scheduleRequired']) return 'd3.controlCenter.maintenance.errors.scheduleRequired';
    if (errors['scheduleOrder']) return 'd3.controlCenter.maintenance.errors.scheduleOrder';
    if (errors['schedulePast']) return 'd3.controlCenter.maintenance.errors.schedulePast';
    return null;
  }

  /**
   * What the app shows in the panel's language, like the API: English falls back to the
   * Arabic message; empty means the app's own default text.
   */
  get previewMessage(): string {
    const ar = this.form.controls.messageAr.value.trim();
    return this.currentLang === 'en' ? this.form.controls.messageEn.value.trim() || ar : ar;
  }

  /** A server error that isn't tied to a schedule or message field — shown above the actions. */
  get generalServerError(): string | null {
    const e = this.serverError;
    if (!e) return null;
    const claimed = ['startsAt', 'endsAt', 'messageAr', 'messageEn'].some(f => e.fieldErrors[f]);
    return claimed ? null : e.message;
  }

  fieldServerError(name: string): string | null {
    return this.serverError?.fieldErrors[name] ?? null;
  }

  // ── Save ────────────────────────────────────────────────────

  get canSave(): boolean {
    return this.canManage && this.form.dirty && !this.saving && !this.loading;
  }

  onCancel(): void {
    this.applyFromReleases(this.form.controls.target.value);
  }

  onSave(): void {
    if (!this.canSave) return;
    if (!this.revalidate()) return;

    const v = this.form.getRawValue();
    // Turning maintenance on locks every user of the targeted platforms out — confirm first.
    // A window that already ended counts as off: re-enabling it locks users out again.
    const turningOn = v.enabled && this.rowsFor(v.target).some(r => {
      const state = maintenanceState(r);
      return state === 'off' || state === 'expired';
    });
    const scheduledStart = v.scheduled && !!v.startsAt;
    // Saving "All" over platforms that disagree overwrites one of them — say so first.
    const unifying = v.target === 'All' && this.platformsDiffer;
    const confirmed$: Observable<boolean> = unifying
      ? this.confirmUnify(turningOn, scheduledStart)
      : turningOn ? this.confirmEnable(v.target, scheduledStart) : of(true);
    confirmed$.pipe(filter(Boolean), takeUntilDestroyed(this.destroyRef)).subscribe(() => {
      // The end time may have passed while the confirmation was open — check "now" again.
      if (!this.revalidate()) return;
      this.submit(this.buildBody());
    });
  }

  /**
   * The schedule check compares against "now", but Angular only re-runs validators when a value
   * changes — so a form left open past its end time would still look valid. Re-run it before
   * sending (without emitting, so a shown server error isn't cleared) and reveal any error.
   */
  private revalidate(): boolean {
    this.form.updateValueAndValidity({ emitEvent: false });
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      return false;
    }
    return true;
  }

  private buildBody(): SaveMaintenanceRequest {
    const v = this.form.getRawValue();
    // Both messages always go: the API overwrites each with what it receives (a missing one is
    // wiped), and with "All" it would otherwise copy one platform's stored text onto both.
    const body: SaveMaintenanceRequest = {
      target: v.target,
      isEnabled: v.enabled,
      messageAr: v.messageAr.trim(),
      messageEn: v.messageEn.trim(),
    };
    if (v.enabled) {
      // Explicit nulls: "start now" / "until switched off".
      body.startsAt = v.scheduled && v.startsAt ? riyadhLocalToOffset(v.startsAt) : null;
      body.endsAt = v.scheduled && v.endsAt ? riyadhLocalToOffset(v.endsAt) : null;
    }
    return body;
  }

  private enableMessage(target: MaintenanceTarget, scheduled: boolean): string {
    return this.translate.instant(scheduled ? 'd3.controlCenter.maintenance.confirm.scheduledMessage' : 'd3.controlCenter.maintenance.confirm.message', {
      app: this.translate.instant(`d3.controlCenter.apps.${API_APP[this.selectedApp]}`),
      platforms: this.translate.instant(`d3.controlCenter.maintenance.targets.${target.toLowerCase()}`),
    });
  }

  private confirmEnable(target: MaintenanceTarget, scheduled: boolean): Observable<boolean> {
    const data: OfferConfirmDialogData = {
      title: 'd3.controlCenter.maintenance.confirm.title',
      message: this.enableMessage(target, scheduled),
      confirmLabel: 'd3.controlCenter.maintenance.confirm.action',
      icon: 'tool',
      tone: 'warning',
    };
    return this.dialog.open(OfferConfirmDialogComponent, { width: '420px', data }).afterClosed();
  }

  /** One dialog for "All" over differing platforms; it also carries the lock-out warning when turning on. */
  private confirmUnify(turningOn: boolean, scheduled: boolean): Observable<boolean> {
    const unify = this.translate.instant('d3.controlCenter.maintenance.confirmUnify.message', { details: this.mixedNote ?? '' });
    const data: OfferConfirmDialogData = {
      title: 'd3.controlCenter.maintenance.confirmUnify.title',
      message: turningOn ? `${unify} ${this.enableMessage('All', scheduled)}` : unify,
      confirmLabel: 'd3.controlCenter.maintenance.confirmUnify.action',
      icon: 'tool',
      tone: 'warning',
    };
    return this.dialog.open(OfferConfirmDialogComponent, { width: '420px', data }).afterClosed();
  }

  private submit(body: SaveMaintenanceRequest): void {
    this.saving = true;
    this.serverError = null;
    this.service.saveMaintenance(this.selectedApp, body).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: updated => {
        this.saving = false;
        // Merge the returned platforms in, then re-read the form from the stored truth.
        this.releases = this.releases.map(r => updated.find(u => u.platform === r.platform) ?? r);
        this.applyFromReleases(body.target);
        this.toastr.success(this.translate.instant('d3.controlCenter.maintenance.saveSuccess'));
        this.saved.emit();
      },
      error: err => {
        this.saving = false;
        const parsed = parseControlCenterError(err, this.translate);
        // The end time can pass between the click and the server's check: if the schedule is
        // now invalid here too, show our own translated message under the schedule instead of
        // the server's text in the general box.
        if (parsed.status === 400 && !this.revalidate() && this.scheduleError) {
          this.serverError = null;
          return;
        }
        this.serverError = parsed;
        if (parsed.status === 403 || parsed.status >= 500 || !parsed.status) this.toastr.error(parsed.message);
      },
    });
  }
}

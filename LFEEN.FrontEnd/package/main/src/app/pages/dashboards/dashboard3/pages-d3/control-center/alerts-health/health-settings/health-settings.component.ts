import { Component, DestroyRef, OnInit, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MaterialModule } from 'src/app/material.module';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Subscription } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { ControlCenterError, parseControlCenterError } from '../../interfaces/control-center-error.util';
import { SettingBounds, SettingField, applySettings, fieldGroup, fieldLabel, settingBounds, settingFields } from '../../interfaces/health-view.util';
import { JsonObject } from '../../interfaces/ops-alerts.model';
import { ControlCenterService } from '../../services/control-center.service';
import { NumericInputDirective } from '../../../../directives/numeric-input.directive';

type SettingValue = number | boolean | string | null;

/**
 * Alert thresholds (GET/PUT insights/health/settings). Rendered only for
 * AppRuntime.ManageAlerts holders. The form is built from whatever fields the server
 * returns, and the whole object is sent back with the edits applied.
 */
@Component({
  selector: 'app-health-settings',
  standalone: true,
  imports: [CommonModule, FormsModule, MaterialModule, TablerIconsModule, TranslateModule, NumericInputDirective, DashboardEmptyComponent, DashboardLoadingComponent],
  templateUrl: './health-settings.component.html',
  styleUrl: './health-settings.component.scss'
})
export class HealthSettingsComponent implements OnInit {
  private readonly destroyRef = inject(DestroyRef);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private service = inject(ControlCenterService);

  currentLang = this.translate.currentLang || 'ar';

  loading = false;
  loadError: string | null = null;
  saving = false;
  serverError: ControlCenterError | null = null;

  fields: SettingField[] = [];
  values: Record<string, SettingValue> = {};
  private original: JsonObject | null = null;
  private request?: Subscription;

  constructor() {
    this.translate.onLangChange
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(event => { this.currentLang = event.lang; });
    this.destroyRef.onDestroy(() => this.request?.unsubscribe());
  }

  ngOnInit(): void {
    this.load();
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  load(): void {
    this.request?.unsubscribe();
    this.loading = true;
    this.loadError = null;
    this.serverError = null;
    this.request = this.service.getHealthSettings().subscribe({
      next: body => {
        this.loading = false;
        this.applyStored(body);
      },
      error: err => {
        this.loading = false;
        this.loadError = parseControlCenterError(err, this.translate).message;
      },
    });
  }

  private applyStored(body: JsonObject): void {
    this.original = body;
    this.fields = settingFields(body);
    this.values = Object.fromEntries(this.fields.map(f => [f.path, f.value]));
  }

  label(path: string): string {
    return fieldLabel(path, this.translate);
  }

  group(path: string): string {
    return fieldGroup(path);
  }

  /** A new group heading is shown when the dotted prefix changes. */
  startsGroup(index: number): boolean {
    const g = fieldGroup(this.fields[index].path);
    return !!g && (index === 0 || fieldGroup(this.fields[index - 1].path) !== g);
  }

  setValue(path: string, value: SettingValue): void {
    this.values = { ...this.values, [path]: value };
    this.serverError = null;
  }

  /** Number inputs give null while empty or half-typed. */
  missing(field: SettingField): boolean {
    if (field.kind !== 'number') return false;
    const v = this.values[field.path];
    return v === null || v === undefined || (typeof v === 'number' && !Number.isFinite(v));
  }

  bounds(field: SettingField): SettingBounds | null {
    return field.kind === 'number' ? settingBounds(field.path) : null;
  }

  /** A number the core would refuse (e.g. windowMinutes 0 or errorRatePercent 500). */
  outOfRange(field: SettingField): boolean {
    const b = this.bounds(field);
    if (!b || this.missing(field)) return false;
    const v = this.values[field.path] as number;
    return v < b.min || v > b.max;
  }

  invalid(field: SettingField): boolean {
    return this.missing(field) || this.outOfRange(field);
  }

  /** Local message under the field: empty first, then out of range. */
  localError(field: SettingField): string | null {
    if (this.missing(field)) return this.translate.instant('d3.controlCenter.alerts.settings.numberRequired');
    if (this.outOfRange(field)) {
      const b = this.bounds(field)!;
      const fmt = (n: number) => n.toLocaleString('en-US');
      return this.translate.instant('d3.controlCenter.alerts.settings.outOfRange', { min: fmt(b.min), max: fmt(b.max) });
    }
    return null;
  }

  get dirty(): boolean {
    return this.fields.some(f => this.values[f.path] !== f.value);
  }

  /** Threshold edits not saved yet — the page asks before they are dropped (BUG-4245). */
  hasUnsavedChanges(): boolean {
    return this.dirty && !this.loading;
  }

  get canSave(): boolean {
    return this.dirty && !this.saving && !this.loading && !this.fields.some(f => this.invalid(f));
  }

  fieldError(path: string): string | null {
    const leaf = path.split('.').pop() ?? path;
    return this.serverError?.fieldErrors[leaf] ?? this.serverError?.fieldErrors[path] ?? null;
  }

  get generalServerError(): string | null {
    const e = this.serverError;
    if (!e) return null;
    return this.fields.some(f => this.fieldError(f.path)) ? null : e.message;
  }

  reset(): void {
    this.values = Object.fromEntries(this.fields.map(f => [f.path, f.value]));
    this.serverError = null;
  }

  save(): void {
    if (!this.canSave) return;
    const body = applySettings(this.original, this.values);
    this.saving = true;
    this.serverError = null;
    this.service.saveHealthSettings(body).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: stored => {
        this.saving = false;
        // Some endpoints answer 200/204 without a body — keep what was sent then.
        this.applyStored(stored && typeof stored === 'object' && Object.keys(stored).length ? stored : body);
        this.toastr.success(this.translate.instant('d3.controlCenter.alerts.settings.saveSuccess'));
      },
      error: err => {
        this.saving = false;
        const parsed = parseControlCenterError(err, this.translate);
        this.serverError = parsed;
        if (parsed.status === 403 || parsed.status >= 500 || !parsed.status) this.toastr.error(parsed.message);
      },
    });
  }

  trackField(_: number, f: SettingField): string {
    return f.path;
  }
}

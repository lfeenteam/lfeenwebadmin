import { Component, DestroyRef, EventEmitter, HostListener, Input, OnInit, Output, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { A11yModule } from '@angular/cdk/a11y';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { formatAppNumber } from 'src/app/utils/locale-format.util';
import { BidiIsolatePipe } from 'src/app/pipes/bidi-isolate.pipe';
import { FeatureSwitchesService } from '../../../services/feature-switches.service';
import {
  FEATURE_SWITCH_NOTE_MAX, FeatureSwitch, FeatureSwitchImpact, featureIcon, pickText,
} from '../feature-switches.model';
import { featureErrorMessage } from '../feature-switches-errors';
import { FieldErrorDirective } from '../../../directives/field-error.directive';

/**
 * Switch-off confirmation (TAS-2929). Loads GET {key} for `impact` — what runs on the
 * feature now — and shows it with offEffect and an optional note. Confirming sends
 * PUT {key} { enabled: false, confirm: true, note }.
 */
@Component({
  selector: 'app-feature-switch-confirm',
  standalone: true,
  imports: [CommonModule, FormsModule, A11yModule, TablerIconsModule, TranslateModule, BidiIsolatePipe, FieldErrorDirective],
  templateUrl: './feature-switch-confirm.component.html',
  styleUrl: './feature-switch-confirm.component.scss',
})
export class FeatureSwitchConfirmComponent implements OnInit {
  private destroyRef = inject(DestroyRef);
  private service = inject(FeatureSwitchesService);
  private translate = inject(TranslateService);

  @Input({ required: true }) feature!: FeatureSwitch;
  @Output() closed = new EventEmitter<void>();
  @Output() locked = new EventEmitter<void>();

  readonly noteMax = FEATURE_SWITCH_NOTE_MAX;
  note = '';

  /** null while loading or when it failed. */
  impact: FeatureSwitchImpact[] | null = null;
  impactLoading = false;
  impactFailed = false;

  saving = false;
  saveError: string | null = null;

  lang = this.translate.currentLang || 'ar';

  ngOnInit(): void {
    this.loadImpact();
  }

  loadImpact(): void {
    this.impactLoading = true;
    this.impactFailed = false;
    this.service.get(this.feature.key)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: detail => {
          // The detail may carry newer text than the list did.
          this.feature = { ...this.feature, ...detail };
          this.impact = detail.impact ?? [];
          this.impactLoading = false;
        },
        error: () => {
          // Not a blocker: the effect text is already known from the list, so locking stays possible.
          this.impact = null;
          this.impactLoading = false;
          this.impactFailed = true;
        },
      });
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }

  get name(): string {
    return pickText(this.lang, this.feature.nameAr, this.feature.nameEn) || this.feature.key;
  }

  get offEffect(): string {
    return pickText(this.lang, this.feature.offEffectAr, this.feature.offEffectEn);
  }

  get icon(): string {
    return featureIcon(this.feature.key);
  }

  get noteLength(): number {
    return this.note.length;
  }

  get noteTooLong(): boolean {
    return this.note.trim().length > FEATURE_SWITCH_NOTE_MAX;
  }

  label(i: FeatureSwitchImpact): string {
    return pickText(this.lang, i.labelAr, i.labelEn);
  }

  fmt(n: number | null | undefined): string {
    return formatAppNumber(n ?? 0, this.lang);
  }

  confirm(): void {
    if (this.saving || this.noteTooLong) return;
    this.saving = true;
    this.saveError = null;
    const note = this.note.trim();
    this.service.set(this.feature.key, { enabled: false, confirm: true, note: note || null })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.saving = false;
          this.locked.emit();
        },
        error: (err: HttpErrorResponse) => {
          this.saving = false;
          this.saveError = featureErrorMessage(err, this.translate);
        },
      });
  }

  @HostListener('document:keydown.escape')
  close(): void {
    if (this.saving) return;
    this.closed.emit();
  }
}

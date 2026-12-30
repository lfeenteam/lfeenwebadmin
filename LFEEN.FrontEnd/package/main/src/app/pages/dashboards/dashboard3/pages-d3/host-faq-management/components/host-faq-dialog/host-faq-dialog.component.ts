import { ChangeDetectorRef, Component, DestroyRef, ElementRef, Inject, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { AbstractControl, FormBuilder, FormGroup, ReactiveFormsModule, ValidationErrors, ValidatorFn, Validators } from '@angular/forms';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { finalize } from 'rxjs/operators';
import { MaterialModule } from 'src/app/material.module';
import { CoreService } from 'src/app/services/core.service';
import { wholeNumberValidator } from '../../../../utils/number-validators';
import {
  HOST_FAQ_ANSWER_MAX_LENGTH,
  HOST_FAQ_ORDER_MAX,
  HOST_FAQ_ORDER_MIN,
  HOST_FAQ_QUESTION_MAX_LENGTH,
  HostFaqDto,
  SaveHostFaqRequest,
} from '../../interfaces/host-faq.model';
import { HostFaqFormField, parseHostFaqError } from '../../interfaces/host-faq-error.util';
import { HostFaqService } from '../../services/host-faq.service';
import { NumericInputDirective } from '../../../../directives/numeric-input.directive';
import { guardDialogDismiss, valueSnapshot } from 'src/app/utils/guard-dialog-dismiss.util';

export interface HostFaqDialogData {
  faq?: HostFaqDto;
  nextOrder: number;
}

/** Required + max length on the trimmed text, so whitespace-only input counts as empty. */
function trimmedText(max: number): ValidatorFn {
  return (control: AbstractControl): ValidationErrors | null => {
    const length = String(control.value ?? '').trim().length;
    if (!length) return { required: true };
    if (length > max) return { maxlength: { requiredLength: max } };
    return null;
  };
}

type TextField = 'questionAr' | 'questionEn' | 'answerAr' | 'answerEn';

/** Element id of each field, in the order they appear on screen (top to bottom). */
const FIELD_IDS: ReadonlyArray<readonly [HostFaqFormField, string]> = [
  ['questionAr', 'hfq-questionAr'],
  ['questionEn', 'hfq-questionEn'],
  ['answerAr', 'hfq-answerAr'],
  ['answerEn', 'hfq-answerEn'],
  ['displayOrder', 'hfq-order'],
];

/**
 * Adds or edits one host FAQ question and stays open until the server answers, so a rejection
 * keeps what was typed and shows the server's message under the field.
 * Closes with the saved HostFaqDto (or 'notFound' when the row was deleted meanwhile).
 */
@Component({
  selector: 'app-host-faq-dialog',
  standalone: true,
  imports: [CommonModule, MaterialModule, TablerIconsModule, TranslateModule, ReactiveFormsModule, NumericInputDirective],
  templateUrl: './host-faq-dialog.component.html',
  styleUrls: [
    '../../../faq-management/components/add-faq-dialog/add-faq-dialog.component.scss',
    '../../../service-faq-management/components/service-faq-dialog/service-faq-dialog.component.scss',
  ],
})
export class HostFaqDialogComponent {
  readonly questionMax = HOST_FAQ_QUESTION_MAX_LENGTH;
  readonly answerMax = HOST_FAQ_ANSWER_MAX_LENGTH;

  readonly dir = computed(() => this.coreService.getOptionsSignal()().dir);

  form: FormGroup;
  saving = false;
  /** A save error that no single field claims. */
  formError: string | null = null;
  /** Esc/backdrop can close the dialog while the request is in flight — then there's nothing to focus. */
  private destroyed = false;

  constructor(
    private fb: FormBuilder,
    private api: HostFaqService,
    private translate: TranslateService,
    private coreService: CoreService,
    private host: ElementRef<HTMLElement>,
    private cdr: ChangeDetectorRef,
    public dialogRef: MatDialogRef<HostFaqDialogComponent, HostFaqDto | 'notFound'>,
    @Inject(MAT_DIALOG_DATA) public data: HostFaqDialogData,
    destroyRef: DestroyRef,
  ) {
    destroyRef.onDestroy(() => (this.destroyed = true));
    const f = data.faq;
    this.form = this.fb.group({
      questionAr: [f?.questionAr ?? '', trimmedText(HOST_FAQ_QUESTION_MAX_LENGTH)],
      questionEn: [f?.questionEn ?? '', trimmedText(HOST_FAQ_QUESTION_MAX_LENGTH)],
      answerAr: [f?.answerAr ?? '', trimmedText(HOST_FAQ_ANSWER_MAX_LENGTH)],
      answerEn: [f?.answerEn ?? '', trimmedText(HOST_FAQ_ANSWER_MAX_LENGTH)],
      displayOrder: [f?.displayOrder ?? data.nextOrder, [
        Validators.required,
        Validators.min(HOST_FAQ_ORDER_MIN),
        Validators.max(HOST_FAQ_ORDER_MAX),
        wholeNumberValidator,
      ]],
      isActive: [f?.isActive ?? true],
    });

    const initial = valueSnapshot(this.form.getRawValue());
    // Esc / backdrop ask first when something was changed; never mid-save (BUG-4246).
    guardDialogDismiss({
      dialogRef,
      isDirty: () => valueSnapshot(this.form.getRawValue()) !== initial,
      isBusy: () => this.saving,
      close: () => this.close(),
    });
  }

  get isEditMode(): boolean {
    return !!this.data.faq;
  }

  showError(name: HostFaqFormField): boolean {
    const control = this.form.get(name);
    return !!control && control.invalid && (control.touched || control.hasError('server'));
  }

  length(name: TextField): number {
    return String(this.form.get(name)?.value ?? '').length;
  }

  /** The message under a field: the server's own text wins over the local rule. */
  fieldError(name: HostFaqFormField): string {
    const errors = this.form.get(name)?.errors;
    if (!errors) return '';
    if (errors['server']) return errors['server'];
    const t = (k: string, p?: object) => this.translate.instant(`d3.hostFaq.dialog.validation.${k}`, p);
    if (name === 'displayOrder') {
      if (errors['required']) return t('orderRequired');
      if (errors['min']) return t('orderMin', { min: HOST_FAQ_ORDER_MIN });
      if (errors['max']) return t('orderMax', { max: HOST_FAQ_ORDER_MAX });
      if (errors['wholeNumber']) return t('orderWholeNumber');
      return '';
    }
    if (errors['required']) return t(`required.${name}`);
    if (errors['maxlength']) return t('maxLength', { max: errors['maxlength'].requiredLength });
    return '';
  }

  close(): void {
    if (!this.saving) this.dialogRef.close();
  }

  save(): void {
    if (this.saving) return;
    this.formError = null;
    if (this.form.invalid) {
      this.form.markAllAsTouched();
      this.focusFirstInvalid();
      return;
    }

    const v = this.form.value;
    const body: SaveHostFaqRequest = {
      questionAr: v.questionAr.trim(),
      questionEn: v.questionEn.trim(),
      // Line breaks in the answer are kept: the host app shows them as typed.
      answerAr: v.answerAr.trim(),
      answerEn: v.answerEn.trim(),
      displayOrder: Number(v.displayOrder),
      isActive: !!v.isActive,
    };

    const request$ = this.data.faq ? this.api.update(this.data.faq.id, body) : this.api.create(body);

    this.saving = true;
    request$
      .pipe(finalize(() => {
        this.saving = false;
      }))
      .subscribe({
        next: dto => this.dialogRef.close(dto),
        error: err => this.applySaveError(err),
      });
  }

  private applySaveError(err: unknown): void {
    const parsed = parseHostFaqError(err, this.translate);
    if (parsed.notFound && this.isEditMode) {
      this.dialogRef.close('notFound');
      return;
    }
    for (const [name, text] of Object.entries(parsed.fieldErrors)) {
      const control = this.form.get(name);
      // Cleared by the control's own validators on the next edit.
      control?.setErrors({ ...(control.errors ?? {}), server: text });
      control?.markAsTouched();
    }
    this.formError = parsed.message;
    if (Object.keys(parsed.fieldErrors).length) this.focusFirstInvalid();
  }

  /** Scrolls the first field showing an error into view and focuses it (same as BUG-3677). */
  private focusFirstInvalid(): void {
    if (this.destroyed) return;
    this.cdr.detectChanges();
    setTimeout(() => {
      if (this.destroyed) return;
      const id = FIELD_IDS.find(([name]) => this.showError(name))?.[1];
      const el = id ? this.host.nativeElement.querySelector<HTMLElement>(`#${id}`) : null;
      if (!el) return;
      el.scrollIntoView({ block: 'center' });
      el.focus({ preventScroll: true });
    });
  }
}

import { AfterViewChecked, Directive, ElementRef, Input, OnChanges, OnDestroy, inject } from '@angular/core';
import { MatSelect } from '@angular/material/select';
import { MatInput } from '@angular/material/input';

/**
 * Ties a hand-rolled inline error message to its field for screen readers, the way
 * mat-form-field/mat-error does on its own (BUG-2702):
 *  - aria-invalid="true" on the field while it has an error;
 *  - the message's id appended to aria-describedby (ids already there are kept).
 *
 * Usage — the message element must carry the same id and render under the same condition:
 *   <input formControlName="name" [appFieldError]="fieldError('name')" fieldErrorId="x-name-err" />
 *   @if (fieldError('name'); as msg) { <small id="x-name-err">{{ msg }}</small> }
 *
 * On a mat-select the error state goes through its errorStateMatcher, so its own
 * aria-invalid binding agrees instead of overwriting ours.
 *
 * On a matInput, MatInput keeps aria-describedby ids it didn't add, but its own aria-invalid
 * binding — `(empty && required) ? null : errorState` — says nothing for an empty required field
 * or a FormGroup-level error (passwords don't match). So while the message shows, aria-invalid is
 * forced to "true" after each check (after MatInput's binding); when it goes, MatInput's own value
 * is put back. The error state itself is left alone, so the form field's look doesn't change (BUG-4210).
 */
@Directive({
  selector: '[appFieldError]',
  standalone: true,
})
export class FieldErrorDirective implements OnChanges, AfterViewChecked, OnDestroy {
  /** The field's current error: any truthy value (usually the message) means invalid. */
  @Input('appFieldError') error: unknown;
  /** id of the element that shows the error message. */
  @Input({ required: true }) fieldErrorId!: string;

  private el: HTMLElement = inject(ElementRef<HTMLElement>).nativeElement;
  private select = inject(MatSelect, { self: true, optional: true });
  private matInput = inject(MatInput, { self: true, optional: true });
  private linkedId: string | null = null;
  /** matInput only: aria-invalid is currently ours, not MatInput's. */
  private forcedInvalid = false;

  constructor() {
    if (this.select) {
      this.select.errorStateMatcher = { isErrorState: () => !!this.error };
    }
  }

  ngOnChanges(): void {
    const invalid = !!this.error;
    if (!this.select && !this.matInput) {
      if (invalid) this.el.setAttribute('aria-invalid', 'true');
      else this.el.removeAttribute('aria-invalid');
    }
    this.unlink();
    if (invalid && this.fieldErrorId) this.link(this.fieldErrorId);
  }

  /** Runs after MatInput's host bindings in the same check, so the value set here is the one that stays. */
  ngAfterViewChecked(): void {
    const input = this.matInput;
    if (!input) return;
    if (this.error) {
      if (this.el.getAttribute('aria-invalid') !== 'true') this.el.setAttribute('aria-invalid', 'true');
      this.forcedInvalid = true;
    } else if (this.forcedInvalid) {
      // MatInput only writes when its own value changes, so put that value back ourselves.
      this.forcedInvalid = false;
      if (input.empty && input.required) this.el.removeAttribute('aria-invalid');
      else this.el.setAttribute('aria-invalid', String(input.errorState));
    }
  }

  ngOnDestroy(): void {
    this.unlink();
  }

  private link(id: string): void {
    const ids = this.describedBy();
    if (!ids.includes(id)) ids.push(id);
    this.writeDescribedBy(ids);
    this.linkedId = id;
  }

  private unlink(): void {
    if (!this.linkedId) return;
    const id = this.linkedId;
    this.linkedId = null;
    this.writeDescribedBy(this.describedBy().filter(x => x !== id));
  }

  private describedBy(): string[] {
    return (this.el.getAttribute('aria-describedby') ?? '').split(/\s+/).filter(Boolean);
  }

  private writeDescribedBy(ids: string[]): void {
    if (this.select) {
      this.select.setDescribedByIds(ids);
    } else if (ids.length) {
      this.el.setAttribute('aria-describedby', ids.join(' '));
    } else {
      this.el.removeAttribute('aria-describedby');
    }
  }
}

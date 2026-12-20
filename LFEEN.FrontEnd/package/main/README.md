# Spike-Angular-pro
Spike Angular Admin Dashboard

## Validation messages (accessibility)

Every inline validation message must be tied to its field, or a screen reader says nothing when a
submit is refused (BUG-2702, BUG-4210):

```html
<input id="x-amount" [(ngModel)]="amount" [class.has-error]="amountError"
  [appFieldError]="amountError" fieldErrorId="x-amount-err" />
@if (amountError) { <span class="rf-error" id="x-amount-err" role="alert">{{ amountError | translate }}</span> }
```

- `appFieldError` (`dashboard3/directives/field-error.directive.ts`) sets `aria-invalid` and
  `aria-describedby` — on plain inputs, `mat-select` and `matInput` alike.
- The message carries the same `id` and `role="alert"`.
- When a submit is refused, call `focusFirstInvalid(cdr, host)` (`src/app/utils/focus-first-invalid.util.ts`)
  so focus lands on the first wrong field.

`npm run build` runs `npm run field-errors:check` (`scripts/field-errors.mjs`), which fails on a field
that turns red without `appFieldError`, or a `fieldErrorId` with no matching `id`. Forms that predate
the check are listed in `scripts/field-errors.baseline.json`; after fixing one, run
`node scripts/field-errors.mjs --update-baseline`.

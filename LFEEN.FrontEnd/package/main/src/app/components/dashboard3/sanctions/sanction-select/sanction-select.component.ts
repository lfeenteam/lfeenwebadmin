import { Component, EventEmitter, Input, Output } from '@angular/core';
import { MatSelectModule } from '@angular/material/select';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule } from '@ngx-translate/core';

export interface SanctionSelectOption {
  value: string;
  /** Translation key. */
  label: string;
}

/**
 * The admin's dropdown look (mat-select + the shared "permission-group-select-panel" panel),
 * instead of the browser's native <select>. Used by the sanction filters.
 */
@Component({
  selector: 'app-sanction-select',
  standalone: true,
  imports: [MatSelectModule, TablerIconsModule, TranslateModule],
  template: `
    <mat-select class="ss" [class.is-set]="highlightWhenSet && !!value" [value]="value" disableOptionCentering
      panelClass="permission-group-select-panel" [aria-label]="(ariaLabel || '') | translate"
      (selectionChange)="valueChange.emit($event.value)">
      <mat-select-trigger>
        <span class="ss-trigger">
          @if (icon) { <i-tabler [name]="icon" class="ss-icon"></i-tabler> }
          <span class="ss-text">{{ selectedLabel | translate }}</span>
        </span>
      </mat-select-trigger>
      @for (o of options; track o.value) {
        <mat-option [value]="o.value">{{ o.label | translate }}</mat-option>
      }
    </mat-select>
  `,
  styles: [`
    :host { display: inline-flex; min-width: 150px; }

    .ss {
      width: 100%;
      height: 42px;
      border: 1px solid var(--d3-ink-200);
      border-radius: 12px;
      background: var(--d3-ink-0);
      font-family: 'Cairo', sans-serif;
      box-sizing: border-box;
      display: inline-flex;
      align-items: center;
      cursor: pointer;
      transition: border-color 0.2s ease;

      &:hover { border-color: var(--d3-ink-300); }
      &.mat-mdc-select-focused, &[aria-expanded='true'] { border-color: var(--d3-ink-900); }
      &.is-set { border-color: var(--d3-ink-900); }

      ::ng-deep .mat-mdc-select-trigger { height: 100%; padding: 0 12px; display: flex; align-items: center; gap: 8px; }
      ::ng-deep .mat-mdc-select-value { color: var(--d3-ink-900); font: 700 13px 'Cairo', sans-serif; }
      ::ng-deep .mat-mdc-select-arrow { color: var(--d3-ink-500); }
    }

    .ss-trigger { display: inline-flex; align-items: center; gap: 6px; min-width: 0; }
    .ss-icon { display: flex; width: 16px; height: 16px; color: var(--d3-ink-500); flex-shrink: 0; }
    .ss-text { overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
  `],
})
export class SanctionSelectComponent {
  @Input() options: SanctionSelectOption[] = [];
  @Input() value = '';
  @Input() icon = '';
  /** Translation key. */
  @Input() ariaLabel = '';
  /** Dark border while a non-default value is picked (a filter is on). */
  @Input() highlightWhenSet = false;
  @Output() valueChange = new EventEmitter<string>();

  get selectedLabel(): string {
    return this.options.find(o => o.value === this.value)?.label ?? this.options[0]?.label ?? '';
  }
}

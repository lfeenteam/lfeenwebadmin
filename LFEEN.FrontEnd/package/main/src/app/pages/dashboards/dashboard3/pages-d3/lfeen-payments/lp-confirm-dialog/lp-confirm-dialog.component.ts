import {
  Component, DestroyRef, ElementRef, EventEmitter, HostListener, Input, OnChanges, Output, SimpleChanges, ViewChild, inject,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { A11yModule } from '@angular/cdk/a11y';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule } from '@ngx-translate/core';
import { BidiIsolatePipe } from 'src/app/pipes/bidi-isolate.pipe';
import { lpFocusAfterRender } from '../lp-focus';

export const LP_REASON_MAX = 500;

/**
 * A confirmation for one Lfeen Payments action (reject a document, suspend a system, revoke a
 * key, approve a domain…), with an optional or required reason. The parent runs the call and
 * feeds `busy` / `error` back, so the dialog stays open on failure.
 *
 * BUG-4112: the confirm button stays focusable while busy (aria-disabled; `confirm()` ignores it),
 * and when a call fails focus goes back to it, so the keyboard user isn't left on <body>.
 */
@Component({
  selector: 'app-lp-confirm-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, A11yModule, TablerIconsModule, TranslateModule, BidiIsolatePipe],
  templateUrl: './lp-confirm-dialog.component.html',
  styleUrl: './lp-confirm-dialog.component.scss',
})
export class LpConfirmDialogComponent implements OnChanges {
  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private destroyed = false;

  @ViewChild('confirmBtn') private confirmBtn?: ElementRef<HTMLButtonElement>;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.destroyed = true));
  }

  @Input({ required: true }) titleKey!: string;
  @Input() titleParams: Record<string, unknown> | null = null;
  @Input() descKey: string | null = null;
  @Input() descParams: Record<string, unknown> | null = null;
  @Input() confirmKey = 'd3.lfeenPayments.confirm';
  /** The dismiss button; pass `d3.lfeenPayments.back` when the confirm label itself reads like "cancel". */
  @Input() cancelKey = 'd3.lfeenPayments.cancel';
  @Input() icon = 'alert-circle';
  @Input() tone: 'bad' | 'warn' | 'ok' | 'ink' = 'ink';
  /** none: no reason box; optional / required: shown, and required blocks confirming while empty. */
  @Input() reason: 'none' | 'optional' | 'required' = 'none';
  @Input() reasonLabelKey = 'd3.lfeenPayments.reason';
  @Input() reasonHintKey: string | null = null;
  @Input() dir: 'rtl' | 'ltr' = 'rtl';
  @Input() busy = false;
  @Input() error: string | null = null;

  @Output() confirmed = new EventEmitter<string | null>();
  @Output() closed = new EventEmitter<void>();

  readonly reasonMax = LP_REASON_MAX;
  text = '';
  touched = false;

  ngOnChanges(changes: SimpleChanges): void {
    // A call just ended with an error and the dialog stays open: focus back on the confirm button.
    const busy = changes['busy'];
    if (busy && busy.previousValue === true && !this.busy && this.error) {
      lpFocusAfterRender({
        alive: () => !this.destroyed,
        target: () => this.confirmBtn?.nativeElement,
        within: () => this.host.nativeElement,
      });
    }
  }

  get reasonMissing(): boolean {
    return this.reason === 'required' && !this.text.trim();
  }

  confirm(): void {
    this.touched = true;
    if (this.busy || this.reasonMissing) return;
    const value = this.text.trim();
    this.confirmed.emit(this.reason === 'none' ? null : value || null);
  }

  @HostListener('document:keydown.escape')
  close(): void {
    if (this.busy) return;
    this.closed.emit();
  }
}

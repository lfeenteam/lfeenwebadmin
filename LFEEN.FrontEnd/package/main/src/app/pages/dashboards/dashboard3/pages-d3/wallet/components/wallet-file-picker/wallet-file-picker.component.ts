import { Component, ElementRef, EventEmitter, Input, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { pickAcceptedFiles, WALLET_ATTACHMENT_ACCEPT } from '../../interfaces/wallet-files.util';

@Component({
  selector: 'app-wallet-file-picker',
  standalone: true,
  imports: [CommonModule, TranslateModule, TablerIconsModule],
  templateUrl: './wallet-file-picker.component.html',
  styleUrl: './wallet-file-picker.component.scss'
})
export class WalletFilePickerComponent {
  private toastr = inject(ToastrService);
  private translate = inject(TranslateService);

  @Input() files: File[] = [];
  @Output() filesChange = new EventEmitter<File[]>();
  /** How many files the entry can still take (already accounts for existing attachments). */
  @Input() slots = 5;
  @Input() disabled = false;

  private host = inject<ElementRef<HTMLElement>>(ElementRef);
  private static nextId = 0;
  /** Unique per instance — the picker can appear in several dialogs, so ARIA ids must not collide. */
  readonly uid = `wallet-file-picker-${WalletFilePickerComponent.nextId++}`;

  readonly accept = WALLET_ATTACHMENT_ACCEPT;
  isDragging = false;

  get remainingSlots(): number {
    return Math.max(0, this.slots - this.files.length);
  }

  onInputChange(event: Event): void {
    const input = event.target as HTMLInputElement;
    if (input.files?.length) this.add(Array.from(input.files));
    input.value = '';
  }

  onDrop(event: DragEvent): void {
    event.preventDefault();
    this.isDragging = false;
    if (this.disabled) return;
    const dropped = event.dataTransfer?.files;
    if (dropped?.length) this.add(Array.from(dropped));
  }

  onDragOver(event: DragEvent): void {
    event.preventDefault();
    if (!this.disabled) this.isDragging = true;
  }

  remove(index: number): void {
    if (this.disabled) return;
    this.filesChange.emit(this.files.filter((_, i) => i !== index));
    // The focused remove button disappears with its chip; a slot is now free, so the dropzone is back.
    this.restoreFocus();
  }

  formatSize(bytes: number): string {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }

  private add(incoming: File[]): void {
    const { accepted, rejection } = pickAcceptedFiles(incoming, this.remainingSlots, this.files);
    if (rejection) {
      this.toastr.error(this.translate.instant(`d3.wallet.files.${rejection}Error`));
    }
    if (!accepted.length) return;
    // Picked via the focused dropzone: if this fills the last slot the dropzone disappears — keep focus in the picker.
    // A mouse drop doesn't focus the dropzone, so drag-and-drop doesn't move focus.
    const dropzoneHadFocus = document.activeElement === this.dropzone();
    this.filesChange.emit([...this.files, ...accepted]);
    if (dropzoneHadFocus) this.restoreFocus();
  }

  private dropzone(): HTMLElement | null {
    return this.host.nativeElement.querySelector<HTMLElement>('.upload-dropzone');
  }

  /** After the parent re-renders the picker: dropzone if it is shown, otherwise the last remove button. */
  private restoreFocus(): void {
    setTimeout(() => {
      if (this.host.nativeElement.contains(document.activeElement)) return;
      const buttons = this.host.nativeElement.querySelectorAll<HTMLElement>('.remove-file-btn');
      (this.dropzone() ?? buttons[buttons.length - 1])?.focus();
    });
  }
}

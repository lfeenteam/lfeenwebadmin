import { Component, EventEmitter, Input, OnDestroy, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { A11yModule } from '@angular/cdk/a11y';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule } from '@ngx-translate/core';
import { CopyService } from '../../../services/copy.service';

/**
 * The secret key of a connected system, shown once (contract §3.3 / §3.5). It is never stored,
 * logged or put in the URL; the dialog doesn't close on the backdrop or Escape, and asks the
 * admin to confirm they saved it. The reference is dropped when the dialog goes away.
 */
@Component({
  selector: 'app-lp-secret-once-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, A11yModule, TablerIconsModule, TranslateModule],
  templateUrl: './secret-once-dialog.component.html',
  styleUrl: './secret-once-dialog.component.scss',
})
export class LpSecretOnceDialogComponent implements OnDestroy {
  private readonly copier = inject(CopyService);
  @Input({ required: true }) secret!: string;
  /** The public client id (cli_…), shown next to it for convenience. */
  @Input() clientId: string | null = null;
  @Input() systemName: string | null = null;
  /** 'created' = first key of a new system; 'rotated' = a new key (older ones work 24 more hours). */
  @Input() mode: 'created' | 'rotated' = 'created';
  @Input() dir: 'rtl' | 'ltr' = 'rtl';
  @Output() closed = new EventEmitter<void>();

  saved = false;
  revealed = false;
  copied: 'secret' | 'clientId' | null = null;
  copyFailed = false;
  private timer?: ReturnType<typeof setTimeout>;

  ngOnDestroy(): void {
    clearTimeout(this.timer);
    this.secret = '';
  }

  get masked(): string {
    const s = this.secret ?? '';
    return s.length > 12 ? `${s.slice(0, 8)}${'•'.repeat(Math.min(24, s.length - 12))}${s.slice(-4)}` : '•'.repeat(s.length);
  }

  copy(which: 'secret' | 'clientId'): void {
    const value = which === 'secret' ? this.secret : this.clientId;
    if (!value) return;
    this.copyFailed = false;
    // Silent: this dialog explains the failure inline and reveals the value instead of a toast.
    if (!this.copier.copy(value, { silent: true })) {
      // Clipboard blocked: show it so the admin can select it by hand.
      this.copyFailed = true;
      this.revealed = true;
      return;
    }
    this.copied = which;
    clearTimeout(this.timer);
    this.timer = setTimeout(() => (this.copied = null), 2000);
  }

  close(): void {
    if (!this.saved) return;
    this.closed.emit();
  }
}

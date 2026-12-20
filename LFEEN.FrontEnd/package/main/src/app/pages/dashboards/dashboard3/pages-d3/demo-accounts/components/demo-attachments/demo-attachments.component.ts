import { ChangeDetectorRef, Component, Input, NgZone, OnDestroy, OnInit, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { Subscription, finalize } from 'rxjs';
import { DemoAccountsService } from '../../../../services/demo-accounts.service';
import { DEMO_ATTACHMENT_LIMITS, DemoAttachment, attachmentSize } from '../../../../interfaces/demo-account.model';
import { demoErrorMessage, demoFileIcon, formatFileSize, readDemoError } from '../../demo-accounts.util';

interface AttachmentItem {
  /** Set once the upload returned; missing while it runs. */
  id?: string;
  fileName: string;
  contentType: string;
  size: number;
  /** name|size|lastModified of the picked file; missing for files already saved (resend). */
  pickKey?: string;
}

const pickKey = (f: File): string => `${f.name}|${f.size}|${f.lastModified}`;

// The email invitation file picker (§5.3), shared by create and resend.
// Files upload as soon as they are chosen (one request per pick, never retried);
// removing a file only drops its id. The parent reads `ids`, `uploading` and `touched`.
@Component({
  selector: 'app-demo-attachments',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule],
  templateUrl: './demo-attachments.component.html',
  styleUrl: './demo-attachments.component.scss'
})
export class DemoAttachmentsComponent implements OnInit, OnDestroy {
  private readonly service = inject(DemoAccountsService);
  private readonly translate = inject(TranslateService);
  private readonly zone = inject(NgZone);
  private readonly cdr = inject(ChangeDetectorRef);

  /** Files already saved on the account (resend). */
  @Input() initial: DemoAttachment[] = [];
  @Input() disabled = false;
  @Input() inputId = 'da-attachments';

  readonly limits = DEMO_ATTACHMENT_LIMITS;
  readonly fileSize = formatFileSize;
  readonly fileIcon = demoFileIcon;

  items: AttachmentItem[] = [];
  error: string | null = null;
  uploading = false;
  /** True once the admin added or removed a file. */
  touched = false;

  private upload?: Subscription;

  ngOnInit(): void {
    this.items = this.initial.map(a => ({
      id: a.id, fileName: a.fileName, contentType: a.contentType, size: attachmentSize(a),
    }));
  }

  ngOnDestroy(): void {
    this.upload?.unsubscribe();
  }

  get ids(): string[] {
    return this.items.filter(i => i.id).map(i => i.id!);
  }

  get totalSize(): number {
    return this.items.reduce((sum, i) => sum + i.size, 0);
  }

  get full(): boolean {
    return this.items.length >= DEMO_ATTACHMENT_LIMITS.maxCount;
  }

  /** Shows a server error (create/resend) under the picker. */
  setError(message: string | null): void {
    this.error = message;
    this.cdr.markForCheck();
  }

  // BUG-4044: the file input's (change) did not refresh the view: the list, "uploading" and
  // any error only showed after the next keystroke elsewhere. Running the pick in the Angular
  // zone (a no-op when already inside) makes it, and the upload callbacks, trigger change
  // detection for the whole page (the parent reads `uploading`/`error`); markForCheck also
  // schedules a refresh if a callback still lands outside the zone.
  onPick(input: HTMLInputElement): void {
    this.zone.run(() => {
      this.pick(input);
      this.cdr.markForCheck();
    });
  }

  private pick(input: HTMLInputElement): void {
    const chosen = Array.from(input.files ?? []);
    input.value = ''; // the same file can be picked again after removing it
    if (!chosen.length || this.disabled || this.uploading) return;

    // BUG-4021: a file already in the list (or chosen twice at once) is skipped, so it
    // neither counts against the limits nor uploads again.
    const { picked, duplicate } = this.dropDuplicates(chosen);
    const duplicateError = duplicate
      ? `${this.translate.instant('d3.demoAccounts.validation.attachmentDuplicate')} (${duplicate.name})`
      : null;
    if (!picked.length) {
      this.error = duplicateError;
      return;
    }

    this.error = this.validate(picked);
    if (this.error) return;
    this.error = duplicateError; // the new files still upload; the skipped one is named

    const pending: AttachmentItem[] = picked.map(f => ({
      fileName: f.name, contentType: f.type, size: f.size, pickKey: pickKey(f),
    }));
    this.items = [...this.items, ...pending];
    this.touched = true;
    this.uploading = true;

    this.upload = this.service.uploadAttachments(picked).pipe(
      finalize(() => this.cdr.markForCheck()),
    ).subscribe({
      next: uploaded => {
        this.uploading = false;
        // The server answers in the order the files were sent.
        uploaded.forEach((a, i) => {
          const item = pending[i];
          if (!item) return;
          item.id = a.id;
          item.fileName = a.fileName || item.fileName;
          item.contentType = a.contentType || item.contentType;
          item.size = attachmentSize(a) || item.size;
        });
        // Anything the server did not return is dropped.
        this.items = this.items.filter(i => !pending.includes(i) || i.id);
      },
      error: err => {
        this.uploading = false;
        this.items = this.items.filter(i => !pending.includes(i));
        const e = readDemoError(err);
        this.error = demoErrorMessage(e, this.translate);
      },
    });
  }

  remove(index: number): void {
    if (this.disabled || this.uploading) return;
    this.zone.run(() => {
      this.items = this.items.filter((_, i) => i !== index);
      this.touched = true;
      this.error = null;
      this.cdr.markForCheck();
    });
  }

  /**
   * Splits out files already in the list: a file picked here is matched by name, size and
   * last-modified time; a file already saved on the account (resend) has no last-modified
   * time, so it is matched by name and size.
   */
  private dropDuplicates(chosen: File[]): { picked: File[]; duplicate: File | null } {
    const keys = new Set(this.items.filter(i => i.pickKey).map(i => i.pickKey!));
    const saved = this.items.filter(i => !i.pickKey);
    const picked: File[] = [];
    let duplicate: File | null = null;
    for (const f of chosen) {
      const key = pickKey(f);
      if (keys.has(key) || saved.some(i => i.fileName === f.name && i.size === f.size)) {
        duplicate = f;
        continue;
      }
      keys.add(key);
      picked.push(f);
    }
    return { picked, duplicate };
  }

  private validate(picked: File[]): string | null {
    const t = (key: string) => this.translate.instant(`d3.demoAccounts.validation.${key}`);
    const exts = DEMO_ATTACHMENT_LIMITS.extensions as readonly string[];

    const bad = picked.find(f => !exts.includes('.' + (f.name.split('.').pop() ?? '').toLowerCase()));
    if (bad) return `${t('attachmentType')} (${bad.name})`;
    const empty = picked.find(f => f.size === 0);
    if (empty) return `${t('attachmentEmpty')} (${empty.name})`;
    if (this.items.length + picked.length > DEMO_ATTACHMENT_LIMITS.maxCount) return t('attachmentsCount');
    const total = this.totalSize + picked.reduce((s, f) => s + f.size, 0);
    if (total > DEMO_ATTACHMENT_LIMITS.maxTotalBytes) return t('attachmentsSize');
    return null;
  }
}

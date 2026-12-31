import { Component, Inject, computed, inject, signal } from '@angular/core';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { MatDialogRef, MAT_DIALOG_DATA } from '@angular/material/dialog';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Observable } from 'rxjs';
import { MaterialModule } from 'src/app/material.module';
import { CoreService } from 'src/app/services/core.service';
import { guardDialogDismiss } from 'src/app/utils/guard-dialog-dismiss.util';
import { transportErrorMessage } from '../../../../utils/transport-error.util';
import {
  HOST_FAQ_BULK_MAX_ITEMS,
  HOST_FAQ_REPLACE_CONFIRM,
  HostFaqBulkItem,
  HostFaqBulkMode,
  HostFaqBulkRequest,
} from '../../interfaces/host-faq.model';
import {
  BulkError,
  BulkFileProblem,
  BulkPreview,
  BulkPreviewEntry,
  describeBulkErrorLine,
  isEmptyPreview,
  parseBulkError,
  parseBulkFile,
  parseBulkPreview,
} from '../../interfaces/host-faq-bulk.util';
import { HostFaqService } from '../../services/host-faq.service';

export interface HostFaqBulkDialogData {
  /** version of the last export taken on this page — used when the file carries none. */
  lastExportVersion: string | null;
  /** Downloads a fresh export; emits its version (null when the body had none). */
  exportNow: () => Observable<string | null>;
}

/** Closes with the applied result, or nothing when cancelled. */
export type HostFaqBulkDialogResult = BulkPreview | undefined;

/** A file over this size is not a host FAQ export (200 questions × 4000 chars stays well below). */
const MAX_FILE_BYTES = 5 * 1024 * 1024;

type LocalProblem = BulkFileProblem | 'tooLarge' | 'unreadable' | 'noVersion';

/**
 * Bulk upload of the host FAQ (TAS-4096, Core TAS-4093):
 * 1. pick a JSON file and a mode (merge / replace);
 * 2. preview — the same request with dryRun: true; nothing is saved;
 * 3. apply — the same request with dryRun: false (+ confirm for replace, after an explicit warning).
 * Any change to the file or the mode after a preview throws the preview away, so what is applied
 * is always exactly what was previewed. All or nothing on the server: a 400 saves nothing.
 */
@Component({
  selector: 'app-host-faq-bulk-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, MaterialModule, TablerIconsModule, TranslateModule],
  templateUrl: './host-faq-bulk-dialog.component.html',
  styleUrls: [
    '../../../faq-management/components/add-faq-dialog/add-faq-dialog.component.scss',
    './host-faq-bulk-dialog.component.scss',
  ],
})
export class HostFaqBulkDialogComponent {
  private api = inject(HostFaqService);
  private translate = inject(TranslateService);
  private coreService = inject(CoreService);

  readonly maxItems = HOST_FAQ_BULK_MAX_ITEMS;
  readonly dir = computed(() => this.coreService.getOptionsSignal()().dir);
  private readonly isEn = computed(() => this.coreService.getOptionsSignal()().language === 'en');

  readonly fileName = signal<string | null>(null);
  private readonly items = signal<HostFaqBulkItem[]>([]);
  private readonly fileVersion = signal<string | null>(null);
  private readonly deleteIds = signal<string[]>([]);
  private readonly lastExportVersion = signal<string | null>(null);

  readonly mode = signal<HostFaqBulkMode>('merge');
  readonly busy = signal<'preview' | 'apply' | 'export' | null>(null);
  readonly preview = signal<BulkPreview | null>(null);
  readonly localProblem = signal<LocalProblem | null>(null);
  readonly serverError = signal<BulkError | null>(null);
  /** Network / 5xx / unexpected text for the banner. */
  readonly otherError = signal<string | null>(null);
  /** The fresh export after a 409 was downloaded. */
  readonly reexported = signal(false);
  /** Replace only: the admin ticked "I understand the missing questions will be deleted". */
  readonly replaceAck = signal(false);
  readonly replaceAckMissing = signal(false);

  readonly itemCount = computed(() => this.items().length);
  readonly deleteIdCount = computed(() => (this.mode() === 'merge' ? this.deleteIds().length : 0));
  /** The file's own version wins: it is the state the file was taken from. */
  readonly version = computed(() => this.fileVersion() ?? this.lastExportVersion());
  readonly versionFromFile = computed(() => !!this.fileVersion());
  readonly hasFile = computed(() => this.itemCount() > 0);
  readonly canPreview = computed(() => this.hasFile() && !!this.version() && !this.busy());
  readonly emptyPreview = computed(() => {
    const p = this.preview();
    return !!p && isEmptyPreview(p);
  });
  readonly canApply = computed(() => !!this.preview() && !this.emptyPreview() && !this.busy());

  constructor(
    public dialogRef: MatDialogRef<HostFaqBulkDialogComponent, HostFaqBulkDialogResult>,
    @Inject(MAT_DIALOG_DATA) public data: HostFaqBulkDialogData,
  ) {
    this.lastExportVersion.set(data.lastExportVersion);
    // Esc / backdrop ask first once a file is chosen; never while a request is in flight.
    guardDialogDismiss({
      dialogRef,
      isDirty: () => this.hasFile(),
      isBusy: () => !!this.busy(),
      close: () => this.close(),
    });
  }

  // ── Step 1: file and mode ──────────────────────────────────────────────────

  async onFileChange(event: Event): Promise<void> {
    const input = event.target as HTMLInputElement;
    const file = input.files?.[0];
    // Lets the same file be picked again after it was edited on disk.
    input.value = '';
    if (!file) return;
    this.resetFile();
    this.fileName.set(file.name);
    if (file.size > MAX_FILE_BYTES) {
      this.localProblem.set('tooLarge');
      return;
    }
    let text: string;
    try {
      text = await file.text();
    } catch {
      this.localProblem.set('unreadable');
      return;
    }
    const parsed = parseBulkFile(text);
    if (!parsed.ok) {
      this.localProblem.set(parsed.problem);
      return;
    }
    this.items.set(parsed.items);
    this.fileVersion.set(parsed.version);
    this.deleteIds.set(parsed.deleteIds);
    this.reexported.set(false);
    if (!this.version()) this.localProblem.set('noVersion');
  }

  setMode(mode: HostFaqBulkMode): void {
    if (mode === this.mode() || this.busy()) return;
    this.mode.set(mode);
    // The preview was for the other mode.
    this.clearPreview();
  }

  // ── Step 2: preview (dryRun: true) ─────────────────────────────────────────

  runPreview(): void {
    if (!this.canPreview()) return;
    this.clearPreview();
    this.busy.set('preview');
    this.api.bulk(this.body(true)).subscribe({
      next: res => {
        this.busy.set(null);
        this.preview.set(parseBulkPreview(res));
      },
      error: err => {
        this.busy.set(null);
        this.showError(err);
      },
    });
  }

  // ── Step 3: apply (dryRun: false) ──────────────────────────────────────────

  apply(): void {
    if (!this.canApply()) return;
    if (this.mode() === 'replace' && !this.replaceAck()) {
      this.replaceAckMissing.set(true);
      return;
    }
    this.serverError.set(null);
    this.otherError.set(null);
    this.busy.set('apply');
    this.api.bulk(this.body(false)).subscribe({
      next: res => {
        this.busy.set(null);
        this.dialogRef.close(parseBulkPreview(res));
      },
      error: err => {
        this.busy.set(null);
        this.showError(err);
        // Nothing was saved (all or nothing): the admin fixes the file and previews again.
        this.preview.set(null);
      },
    });
  }

  onReplaceAckChange(checked: boolean): void {
    this.replaceAck.set(checked);
    if (checked) this.replaceAckMissing.set(false);
  }

  /** 409 STALE_STATE: take a fresh export to edit and upload again. */
  exportAgain(): void {
    if (this.busy()) return;
    this.busy.set('export');
    this.data.exportNow().subscribe({
      next: version => {
        this.busy.set(null);
        this.lastExportVersion.set(version);
        this.reexported.set(true);
        this.serverError.set(null);
      },
      error: err => {
        this.busy.set(null);
        this.otherError.set(transportErrorMessage(err, this.translate) ?? this.translate.instant('d3.hostFaq.bulk.exportFailed'));
      },
    });
  }

  close(): void {
    if (!this.busy()) this.dialogRef.close();
  }

  // ── View helpers ───────────────────────────────────────────────────────────

  entryLabel(e: BulkPreviewEntry): string {
    const main = this.isEn() ? e.questionEn || e.questionAr : e.questionAr || e.questionEn;
    return main || e.id || '—';
  }

  /** "questionAr" → «السؤال بالعربية»; a field the screen doesn't know is shown as the server named it. */
  fieldLabel(field: string): string {
    const key = `d3.hostFaq.bulk.fields.${field.charAt(0).toLowerCase()}${field.slice(1)}`;
    const text = this.translate.instant(key);
    return text === key ? field : text;
  }

  /**
   * A BULK_FAQ_INVALID line in the UI language: «السؤال 2 · السؤال بالعربية: مطلوب».
   * An unknown code keeps the server's own text; a line in an unknown shape is shown as is.
   */
  errorText(raw: string): string {
    const line = describeBulkErrorLine(raw);
    if (!line.code && line.item === null && !line.field) return raw;
    const t = (key: string, params?: object) => this.translate.instant(`d3.hostFaq.bulk.errorCodes.${key}`, params);
    const where = [
      line.item !== null ? this.translate.instant('d3.hostFaq.bulk.errorItem', { n: line.item }) : null,
      line.field ? this.fieldLabel(line.field) : null,
    ].filter(Boolean).join(' · ');

    let what: string;
    const max = line.detail?.match(/\d[\d,]*/)?.[0];
    switch (line.code) {
      case 'REQUIRED': what = t('required'); break;
      case 'TOO_LONG': what = max ? t('tooLongMax', { max }) : t('tooLong'); break;
      case 'OUT_OF_RANGE': what = line.detail ? t('outOfRangeDetail', { range: line.detail }) : t('outOfRange'); break;
      case 'SAME_QUESTION_AS': what = line.otherItem ? t('sameAs', { n: line.otherItem }) : t('sameAsOther'); break;
      case 'DUPLICATE_OF_EXISTING': what = t('duplicateOfExisting'); break;
      default: what = raw.slice(raw.indexOf(':') + 1).trim() || raw;
    }
    return where ? `${where}: ${what}` : what;
  }

  problemKey(p: LocalProblem): string {
    return `d3.hostFaq.bulk.problems.${p}`;
  }

  // ── Internals ──────────────────────────────────────────────────────────────

  private body(dryRun: boolean): HostFaqBulkRequest {
    const mode = this.mode();
    const body: HostFaqBulkRequest = { mode, dryRun, version: this.version() ?? '', items: this.items() };
    if (mode === 'merge' && this.deleteIds().length) body.deleteIds = this.deleteIds();
    // Core runs a replace only with this exact sentence; never sent on a preview or a merge.
    if (!dryRun && mode === 'replace') body.confirm = HOST_FAQ_REPLACE_CONFIRM;
    return body;
  }

  private showError(err: unknown): void {
    const transport = transportErrorMessage(err, this.translate);
    if (transport) {
      this.otherError.set(transport);
      return;
    }
    const parsed = parseBulkError(err);
    if (parsed.kind === 'other') {
      const status = parsed.status;
      this.otherError.set(
        status && status < 500 && parsed.message ? parsed.message : this.translate.instant('d3.toast.errorOp'));
      return;
    }
    this.serverError.set(parsed);
  }

  private clearPreview(): void {
    this.preview.set(null);
    this.serverError.set(null);
    this.otherError.set(null);
    this.replaceAck.set(false);
    this.replaceAckMissing.set(false);
  }

  private resetFile(): void {
    this.clearPreview();
    this.localProblem.set(null);
    this.fileName.set(null);
    this.items.set([]);
    this.fileVersion.set(null);
    this.deleteIds.set([]);
  }
}

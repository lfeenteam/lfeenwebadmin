import { Component, DestroyRef, EventEmitter, HostListener, Input, OnDestroy, OnInit, Output, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { DomSanitizer, SafeResourceUrl } from '@angular/platform-browser';
import { A11yModule } from '@angular/cdk/a11y';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { LfeenPaymentsService } from '../../../services/lfeen-payments.service';
import { transportErrorMessage } from '../../../utils/transport-error.util';
import { MerchantDocument, documentTypeKey, lpErrorKey } from '../lfeen-payments.model';

/**
 * Shows a merchant document (contract §4.7: PDF / PNG / JPEG ≤ 10 MB, no-store). It needs the
 * admin's token, so it is fetched as a blob and shown from an object URL that is revoked on
 * close — the file is kept nowhere. Accept / reject stay on the merchant page.
 */
@Component({
  selector: 'app-lp-document-viewer',
  standalone: true,
  imports: [CommonModule, A11yModule, TablerIconsModule, TranslateModule],
  templateUrl: './document-viewer.component.html',
  styleUrl: './document-viewer.component.scss',
})
export class LpDocumentViewerComponent implements OnInit, OnDestroy {
  private service = inject(LfeenPaymentsService);
  private translate = inject(TranslateService);
  private sanitizer = inject(DomSanitizer);
  private destroyRef = inject(DestroyRef);

  @Input({ required: true }) document!: MerchantDocument;
  @Input() dir: 'rtl' | 'ltr' = 'rtl';
  @Output() closed = new EventEmitter<void>();

  loading = true;
  error: string | null = null;
  kind: 'pdf' | 'image' | 'other' = 'other';
  objectUrl: string | null = null;
  safeUrl: SafeResourceUrl | null = null;

  ngOnInit(): void {
    this.load();
  }

  ngOnDestroy(): void {
    this.revoke();
  }

  get title(): string {
    const key = documentTypeKey(this.document.type);
    return key ? this.translate.instant(key) : this.document.type;
  }

  load(): void {
    this.loading = true;
    this.error = null;
    this.revoke();
    this.service.documentFile(this.document.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: blob => {
        const type = (blob.type || this.document.contentType || '').toLowerCase();
        this.kind = type.includes('pdf') ? 'pdf' : type.startsWith('image/') ? 'image' : 'other';
        // Re-wrap so the browser uses the declared type even when the stream came untyped.
        const typed = blob.type ? blob : new Blob([blob], { type: this.document.contentType || 'application/octet-stream' });
        this.objectUrl = URL.createObjectURL(typed);
        this.safeUrl = this.sanitizer.bypassSecurityTrustResourceUrl(this.objectUrl);
        this.loading = false;
      },
      error: async (err: HttpErrorResponse) => {
        // With responseType 'blob' the error body is a Blob too — read it for the errorCode.
        const parsed = await this.readBlobError(err);
        this.loading = false;
        const key = lpErrorKey(parsed, 'document');
        this.error = key
          ? this.translate.instant(key)
          : transportErrorMessage(parsed, this.translate) ?? this.translate.instant('d3.lfeenPayments.documents.viewFailed');
      },
    });
  }

  /** Opens the same in-memory copy in a new tab (for zoom / print). */
  openInTab(): void {
    if (this.objectUrl) window.open(this.objectUrl, '_blank', 'noopener');
  }

  private async readBlobError(err: HttpErrorResponse): Promise<HttpErrorResponse> {
    if (!(err?.error instanceof Blob)) return err;
    try {
      const body = JSON.parse(await err.error.text());
      return new HttpErrorResponse({ error: body, status: err.status, statusText: err.statusText, headers: err.headers, url: err.url ?? undefined });
    } catch {
      return new HttpErrorResponse({ error: null, status: err.status, statusText: err.statusText, headers: err.headers, url: err.url ?? undefined });
    }
  }

  private revoke(): void {
    if (this.objectUrl) URL.revokeObjectURL(this.objectUrl);
    this.objectUrl = null;
    this.safeUrl = null;
  }

  @HostListener('document:keydown.escape')
  close(): void {
    this.closed.emit();
  }
}

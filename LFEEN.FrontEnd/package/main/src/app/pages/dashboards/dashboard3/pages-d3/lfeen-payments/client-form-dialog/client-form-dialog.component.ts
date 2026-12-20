import { Component, DestroyRef, EventEmitter, HostListener, Input, OnInit, Output, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { A11yModule } from '@angular/cdk/a11y';
import { MatDialog } from '@angular/material/dialog';
import { confirmLeaveUnsaved } from 'src/app/utils/confirm-leave-unsaved.util';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { LfeenPaymentsService } from '../../../services/lfeen-payments.service';
import { transportErrorMessage } from '../../../utils/transport-error.util';
import { CLIENT_SCOPES, PayClient, PayClientWithSecret, isUncertainWrite, lpErrorKey } from '../lfeen-payments.model';

export const CLIENT_NAME_MAX = 120;

/**
 * Create a connected system (contract §3.3: name + scopes → its first key, shown once) or edit
 * one (§3.4: name / scopes). The API treats empty scopes as "every scope", so the form sends
 * the full list explicitly instead of ever sending an empty one.
 */
@Component({
  selector: 'app-lp-client-form-dialog',
  standalone: true,
  imports: [CommonModule, FormsModule, A11yModule, TablerIconsModule, TranslateModule],
  templateUrl: './client-form-dialog.component.html',
  styleUrl: './client-form-dialog.component.scss',
})
export class LpClientFormDialogComponent implements OnInit {
  private service = inject(LfeenPaymentsService);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);
  private dialog = inject(MatDialog);
  /** A "leave without saving?" confirm is already showing. */
  private confirmingLeave = false;

  /** null = create. */
  @Input() client: PayClient | null = null;
  @Input() dir: 'rtl' | 'ltr' = 'rtl';

  /** Create: the reply with the one-time secret. */
  @Output() created = new EventEmitter<PayClientWithSecret>();
  /** Edit: the reply (a client, or anything — the parent reloads then). */
  @Output() updated = new EventEmitter<unknown>();
  @Output() closed = new EventEmitter<void>();

  readonly scopes = CLIENT_SCOPES;
  readonly nameMax = CLIENT_NAME_MAX;
  name = '';
  selected = new Set<string>();
  touched = false;
  busy = false;
  error: string | null = null;

  ngOnInit(): void {
    if (this.client) {
      this.name = this.client.name ?? '';
      const allowed = this.client.allowedScopes ?? [];
      // A system saved with no scopes holds every scope.
      this.selected = new Set(allowed.length ? allowed : CLIENT_SCOPES);
    } else {
      // Least privilege (TAS-3055 review, 10/12): a new system starts with no scope ticked, so the
      // admin grants only what it needs. Creating stays blocked until at least one is chosen.
      this.selected = new Set();
    }
  }

  get isEdit(): boolean {
    return !!this.client;
  }

  get nameMissing(): boolean {
    return !this.name.trim();
  }

  get noScopes(): boolean {
    return this.selected.size === 0;
  }

  /** Scopes the client holds that this frontend doesn't list — kept untouched. */
  get unknownScopes(): string[] {
    return (this.client?.allowedScopes ?? []).filter(s => !(CLIENT_SCOPES as readonly string[]).includes(s));
  }

  /** Unknown scopes as one line, joined with the separator of the current language. */
  get unknownScopesText(): string {
    return this.unknownScopes.join(this.translate.currentLang === 'en' ? ', ' : '، ');
  }

  get allSelected(): boolean {
    return CLIENT_SCOPES.every(s => this.selected.has(s));
  }

  toggle(scope: string): void {
    if (this.busy) return;
    const next = new Set(this.selected);
    next.has(scope) ? next.delete(scope) : next.add(scope);
    this.selected = next;
  }

  toggleAll(): void {
    if (this.busy) return;
    this.selected = this.allSelected ? new Set() : new Set(CLIENT_SCOPES);
  }

  scopeKey(scope: string): string {
    return `d3.lfeenPayments.scopes.${scope.replace('.', '_')}`;
  }

  submit(): void {
    this.touched = true;
    if (this.busy || this.nameMissing || this.noScopes) return;
    this.busy = true;
    this.error = null;
    const name = this.name.trim();
    const scopes = [...CLIENT_SCOPES.filter(s => this.selected.has(s)), ...this.unknownScopes];

    if (!this.client) {
      this.service.createClient({ name, scopes }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
        next: reply => {
          this.busy = false;
          this.created.emit(reply);
        },
        error: err => this.fail(err),
      });
      return;
    }

    const body: { name?: string; scopes?: string[] } = {};
    if (name !== (this.client.name ?? '')) body.name = name;
    const before = [...(this.client.allowedScopes ?? [])].sort().join('|');
    if ([...scopes].sort().join('|') !== before) body.scopes = scopes;
    if (!body.name && !body.scopes) {
      this.busy = false;
      this.closed.emit();
      return;
    }
    this.service.updateClient(this.client.id, body).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: reply => {
        this.busy = false;
        this.updated.emit(reply);
      },
      error: err => this.fail(err),
    });
  }

  private fail(err: unknown): void {
    this.busy = false;
    if (isUncertainWrite(err)) {
      this.error = this.translate.instant(this.isEdit ? 'd3.lfeenPayments.errors.uncertain' : 'd3.lfeenPayments.clients.createUncertain');
      return;
    }
    const key = lpErrorKey(err, 'client');
    this.error = key ? this.translate.instant(key)
      : transportErrorMessage(err, this.translate) ?? this.translate.instant('d3.lfeenPayments.errors.generic');
  }

  /** Cancel / ✕: a deliberate choice, closes right away. */
  close(): void {
    if (this.busy) return;
    this.closed.emit();
  }

  /** Name / scopes differ from what the form opened with. */
  private get isDirty(): boolean {
    const initialName = this.client?.name ?? '';
    const allowed = this.client?.allowedScopes ?? [];
    const initialScopes = this.client ? (allowed.length ? allowed : CLIENT_SCOPES) : [];
    const sameScopes = this.selected.size === new Set(initialScopes).size
      && initialScopes.every(s => this.selected.has(s));
    return this.name.trim() !== initialName.trim() || !sameScopes;
  }

  /**
   * Esc / backdrop: never mid-request; asks "leave without saving?" first when something was
   * changed (BUG-4246). While that confirm is open its own Esc closes only the confirm.
   */
  @HostListener('document:keydown.escape')
  dismiss(): void {
    if (this.busy || this.confirmingLeave) return;
    if (!this.isDirty) {
      this.close();
      return;
    }
    this.confirmingLeave = true;
    confirmLeaveUnsaved(this.dialog).then(leave => {
      this.confirmingLeave = false;
      if (leave) this.close();
    });
  }
}

import { Component, DestroyRef, OnInit, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { FormsModule } from '@angular/forms';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, RouterLink } from '@angular/router';
import { MatSelectModule } from '@angular/material/select';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Observable, Subscription, forkJoin } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { hasPermission } from 'src/app/guards/page-access';
import { DataMigrationRequestsService } from '../../../services/data-migration-requests.service';
import { LoginService } from '../../../services/login/login.service';
import { classifyLoadError, LoadFailure } from '../../../utils/api-error.util';
import { transportErrorMessage } from '../../../utils/transport-error.util';
import {
  DATA_MIGRATION_PERMISSIONS, ImportCell, ImportChoiceValue, ImportField, ImportIssueGroup, ImportPreview, ImportReport,
  ImportRow, ImportRowField, ImportRowsPage, ImportSheet, ImportValueChoice, MigrationRequest, ROWS_FILTERS, RowsFilter,
  STALE_STATE, SheetChange, errorCodeOf,
} from '../data-integration.model';
import { dataIntegrationErrorMessage } from '../data-integration-errors';
import { diDateTime, diNumber, diStatusText } from '../data-integration-format';

export type ImportTab = 'report' | 'columns' | 'values' | 'rows' | 'preview';

/** A file column on the columns tab: what the server took, or did not understand. */
export interface ColumnRow {
  column: number;
  header: string;
  samples: string[];
  /** Field key, 'note', or '' (undecided). */
  decision: string;
  confidence: number | null;
  source: string | null;
}

const ROWS_PAGE_SIZE = 50;
const SHEET_KINDS = ['Properties', 'Units', 'Customers', 'Bookings', 'Staff', 'Unknown'];
/** Select value for an unresolved file value (sends null = back to automatic matching). */
export const UNRESOLVED = '__unresolved';

/**
 * Preparing the host's import (TAS-3900): the same parts as the host's import screens — report, columns, values,
 * rows, preview — on the relay's api/admin/data-migration-requests/{id}/import. Editable only while the request is
 * in progress (and the import itself editable); every change is written with the member's name. Every write sends
 * the last `version`; a STALE_STATE reloads the report and leaves the admin to redo the step (never retried).
 * There is no «ابدأ الاستيراد» and no guests' consent: the host runs it with his PIN.
 */
@Component({
  selector: 'app-migration-import',
  standalone: true,
  imports: [CommonModule, FormsModule, MatSelectModule, RouterLink, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent],
  templateUrl: './migration-import.component.html',
  styleUrls: ['../data-integration.scss'],
})
export class MigrationImportComponent implements OnInit {
  private destroyRef = inject(DestroyRef);
  private service = inject(DataMigrationRequestsService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private route = inject(ActivatedRoute);
  private login = inject(LoginService);

  readonly canManage = computed(() => hasPermission(this.login.permissions(), DATA_MIGRATION_PERMISSIONS.manage));
  readonly tabs: ImportTab[] = ['report', 'columns', 'values', 'rows', 'preview'];
  readonly rowFilters = ROWS_FILTERS;
  readonly kinds = SHEET_KINDS;
  readonly unresolved = UNRESOLVED;

  id = '';
  request: MigrationRequest | null = null;
  report: ImportReport | null = null;
  sheetId: string | null = null;
  tab: ImportTab = 'report';

  loading = false;
  loadError: LoadFailure | 'noImport' | null = null;
  errorDetail: string | null = null;
  /** A write in flight: everything editable waits. */
  saving = false;

  /** Columns the admin ignored on this visit — the report drops them; kept here so the step can be undone. */
  ignored: { sheetId: string; column: number; header: string }[] = [];
  /** «Value for every row» drafts by field key. */
  defaults: Record<string, string | undefined> = {};
  headerRowDraft: number | null = null;

  // Rows tab
  rowsFilter: RowsFilter = 'all';
  rowsCode: string | null = null;
  rowsField: string | null = null;
  rowsCodeLabel: string | null = null;
  rowsPageNumber = 1;
  rows: ImportRowsPage | null = null;
  rowsLoading = false;
  rowsError: string | null = null;
  editing: { row: number; field: string } | null = null;
  editValue = '';
  private rowsSub?: Subscription;

  // Preview tab
  preview: ImportPreview | null = null;
  previewLoading = false;
  previewError: string | null = null;

  lang = this.translate.currentLang || 'ar';

  constructor() {
    this.translate.onLangChange.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(e => (this.lang = e.lang));
  }

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
      this.id = p.get('id') ?? '';
      this.report = null;
      this.request = null;
      this.load();
    });
  }

  // ── Loading ──

  load(): void {
    this.loading = true;
    this.loadError = null;
    this.errorDetail = null;
    forkJoin({ request: this.service.get(this.id), report: this.service.report(this.id) })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ request, report }) => {
          this.loading = false;
          this.request = request;
          this.setReport(report);
        },
        error: (err: HttpErrorResponse) => {
          this.loading = false;
          const code = errorCodeOf(err);
          if (code === 'IMPORT_MIGRATION_IMPORT_MISSING') this.loadError = 'noImport';
          else if (code === 'IMPORT_MIGRATION_NOT_FOUND') this.loadError = 'notFound';
          else this.loadError = classifyLoadError(err);
          if (this.loadError === 'error') this.errorDetail = transportErrorMessage(err, this.translate);
        },
      });
  }

  /** After STALE_STATE or a refused step: the request (status) and the report as they are now. */
  private reload(): void {
    forkJoin({ request: this.service.get(this.id), report: this.service.report(this.id) })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ request, report }) => {
          this.request = request;
          this.setReport(report);
          this.afterReport();
        },
        error: (err: HttpErrorResponse) => this.toastr.error(this.errorText(err)),
      });
  }

  private setReport(report: ImportReport): void {
    this.report = report;
    if (!this.sheetId || !report.sheets.some(s => s.sheetId === this.sheetId)) {
      this.sheetId = (report.sheets.find(s => s.kind !== 'Unknown') ?? report.sheets[0])?.sheetId ?? null;
    }
    this.headerRowDraft = this.sheet?.headerRowNumber ?? null;
    this.defaults = Object.fromEntries((this.sheet?.missing ?? []).map(m => [m.fieldKey, m.valueForAllRows ?? '']));
    this.preview = null;
  }

  /** Each write replies with the whole report (new version): reload what the open tab shows from it. */
  private afterReport(): void {
    if (this.tab === 'rows') this.loadRows();
    if (this.tab === 'preview') this.loadPreview();
  }

  get sheet(): ImportSheet | null {
    return this.report?.sheets.find(s => s.sheetId === this.sheetId) ?? null;
  }

  /** The admin may change the import: Manage, request in progress, import still editable. */
  get canEdit(): boolean {
    return this.canManage() && this.request?.statusKey === 'in_progress' && !!this.report?.canEdit;
  }

  selectSheet(id: string): void {
    if (id === this.sheetId) return;
    this.sheetId = id;
    this.headerRowDraft = this.sheet?.headerRowNumber ?? null;
    this.defaults = Object.fromEntries((this.sheet?.missing ?? []).map(m => [m.fieldKey, m.valueForAllRows ?? '']));
    this.clearRowsFilter(false);
    this.afterReport();
  }

  setTab(tab: ImportTab): void {
    this.tab = tab;
    this.editing = null;
    if (tab === 'rows') this.loadRows();
    if (tab === 'preview' && !this.preview) this.loadPreview();
  }

  // ── Writes ──

  private write(call: Observable<ImportReport>, successKey: string | null, after?: () => void): void {
    if (this.saving || !this.canEdit) return;
    this.saving = true;
    call.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: report => {
        this.saving = false;
        this.setReport(report);
        after?.();
        this.afterReport();
        if (successKey) this.toastr.success(this.translate.instant(successKey));
      },
      error: (err: HttpErrorResponse) => {
        this.saving = false;
        this.toastr.error(this.errorText(err));
        const code = errorCodeOf(err);
        // Changed from another tab / member, closed, or the import ended: show it as it is now.
        if (code === STALE_STATE || err?.status === 409 || err?.status === 404
          || ['IMPORT_COLUMN_INVALID', 'IMPORT_FIELD_INVALID'].includes(code)) {
          this.reload();
        }
      },
    });
  }

  private sheetChange(change: SheetChange, successKey: string | null, after?: () => void): void {
    const sheet = this.sheet;
    if (!sheet || !this.report) return;
    this.write(this.service.updateSheet(this.id, sheet.sheetId, change, this.report.version), successKey, after);
  }

  setColumn(col: ColumnRow, decision: string): void {
    const value = decision === '' ? null : decision;
    const sheet = this.sheet;
    if (!sheet) return;
    this.sheetChange({ columns: { [String(col.column)]: value } }, 'd3.dataIntegration.toast.saved', () => {
      if (value === 'ignore') this.ignored.push({ sheetId: sheet.sheetId, column: col.column, header: col.header });
    });
  }

  undoIgnore(i: { sheetId: string; column: number; header: string }): void {
    this.sheetChange({ columns: { [String(i.column)]: null } }, 'd3.dataIntegration.toast.saved', () => {
      this.ignored = this.ignored.filter(x => x !== i);
    });
  }

  setKind(kind: string): void {
    if (kind === this.sheet?.kind) return;
    this.sheetChange({ kind }, 'd3.dataIntegration.toast.saved');
  }

  saveHeaderRow(): void {
    const n = Math.floor(Number(this.headerRowDraft));
    if (!n || n < 1 || n === this.sheet?.headerRowNumber) return;
    this.sheetChange({ headerRowNumber: n }, 'd3.dataIntegration.toast.saved');
  }

  setDateOrder(order: 'DayFirst' | 'MonthFirst'): void {
    if (order === this.sheet?.dateOrder) return;
    this.sheetChange({ dateOrder: order }, 'd3.dataIntegration.toast.saved');
  }

  saveDefault(fieldKey: string): void {
    const value = (this.defaults[fieldKey] ?? '').trim();
    this.sheetChange({ valuesForAllRows: { [fieldKey]: value || null } }, 'd3.dataIntegration.toast.saved');
  }

  setValueChoice(choice: ImportValueChoice, value: ImportChoiceValue, selected: string): void {
    if (!this.report) return;
    const optionId = selected === UNRESOLVED ? null : selected;
    this.write(
      this.service.setValueChoice(this.id, choice.fieldKey, value.fileValue, optionId, this.report.version),
      'd3.dataIntegration.toast.saved',
    );
  }

  // ── Columns tab ──

  get columnRows(): ColumnRow[] {
    const s = this.sheet;
    if (!s) return [];
    const taken: ColumnRow[] = s.taken.map(t => ({
      column: t.column, header: t.header, samples: t.samples, decision: t.fieldKey,
      confidence: t.confidence, source: t.source,
    }));
    const other: ColumnRow[] = s.notUnderstood.map(n => ({
      column: n.column, header: n.header, samples: n.samples, decision: n.keptAsNote ? 'note' : '',
      confidence: null, source: null,
    }));
    return [...taken, ...other].sort((a, b) => a.column - b.column);
  }

  get sheetIgnored(): { sheetId: string; column: number; header: string }[] {
    return this.ignored.filter(i => i.sheetId === this.sheetId);
  }

  fieldTakenNote(f: ImportField, col: ColumnRow): string {
    return f.takenByColumn != null && f.takenByColumn !== col.column
      ? ' — ' + this.translate.instant('d3.dataIntegration.columns.takenBy', { column: f.takenByColumn + 1 })
      : '';
  }

  // ── Values tab ──

  choiceSelection(v: ImportChoiceValue): string {
    return v.resolvedTo === null || v.resolvedTo === undefined ? UNRESOLVED : v.resolvedTo;
  }

  get unresolvedCount(): number {
    return (this.sheet?.valueChoices ?? []).reduce((n, c) => n + c.values.filter(v => v.resolvedTo == null).length, 0);
  }

  // ── Rows tab ──

  loadRows(): void {
    const sheet = this.sheet;
    if (!sheet) return;
    this.rowsSub?.unsubscribe();
    this.rowsLoading = true;
    this.rowsError = null;
    this.rowsSub = this.service.rows(this.id, sheet.sheetId, {
      filter: this.rowsFilter, code: this.rowsCode, fieldKey: this.rowsField,
      pageNumber: this.rowsPageNumber, pageSize: ROWS_PAGE_SIZE,
    }).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: page => {
        this.rows = page;
        this.rowsLoading = false;
      },
      error: (err: HttpErrorResponse) => {
        this.rowsLoading = false;
        this.rows = null;
        this.rowsError = this.errorText(err);
      },
    });
  }

  setRowsFilter(f: RowsFilter): void {
    this.rowsFilter = f;
    this.rowsPageNumber = 1;
    this.loadRows();
  }

  /** «اعرض الصفوف» on an issue group: the rows with that problem only. */
  showGroupRows(g: ImportIssueGroup): void {
    this.rowsFilter = 'all';
    this.rowsCode = g.code;
    this.rowsField = g.fieldKey;
    this.rowsCodeLabel = g.fieldName ? `${g.message} (${g.fieldName})` : g.message;
    this.rowsPageNumber = 1;
    this.setTab('rows');
  }

  clearRowsFilter(reload = true): void {
    this.rowsCode = null;
    this.rowsField = null;
    this.rowsCodeLabel = null;
    this.rowsPageNumber = 1;
    if (reload && this.tab === 'rows') this.loadRows();
  }

  rowsPage(n: number): void {
    if (!this.rows || n < 1 || n > this.rows.totalPages) return;
    this.rowsPageNumber = n;
    this.loadRows();
  }

  cell(row: ImportRow, field: ImportRowField): ImportCell | null {
    return row.cells.find(c => c.fieldKey === field.key) ?? null;
  }

  cellIssue(row: ImportRow, field: ImportRowField): string | null {
    return row.issues.find(i => i.fieldKey === field.key && i.severity === 'Blocking')?.message
      ?? row.issues.find(i => i.fieldKey === field.key)?.message ?? null;
  }

  cellBlocking(row: ImportRow, field: ImportRowField): boolean {
    return row.issues.some(i => i.fieldKey === field.key && i.severity === 'Blocking');
  }

  rowIssues(row: ImportRow): string[] {
    return row.issues.filter(i => !i.fieldKey).map(i => i.message);
  }

  isEditing(row: ImportRow, field: ImportRowField): boolean {
    return this.editing?.row === row.rowNumber && this.editing.field === field.key;
  }

  startEdit(row: ImportRow, field: ImportRowField): void {
    if (!this.canEdit || this.saving || row.isExcluded) return;
    const c = this.cell(row, field);
    this.editing = { row: row.rowNumber, field: field.key };
    this.editValue = c?.editedValue ?? c?.fileValue ?? '';
    // The input is rendered on the next change detection; focus it then.
    setTimeout(() => (document.getElementById('di-cell-edit') as HTMLInputElement | null)?.focus());
  }

  cancelEdit(): void {
    this.editing = null;
  }

  saveEdit(row: ImportRow, field: ImportRowField): void {
    if (!this.isEditing(row, field)) return;
    const c = this.cell(row, field);
    const value = this.editValue;
    this.editing = null;
    if (value === (c?.editedValue ?? c?.fileValue ?? '')) return;
    this.editRow(row, { fieldKey: field.key, value });
  }

  revertCell(row: ImportRow, field: ImportRowField): void {
    this.editRow(row, { fieldKey: field.key, value: null });
  }

  toggleExclude(row: ImportRow): void {
    this.editRow(row, { exclude: !row.isExcluded });
  }

  private editRow(row: ImportRow, edit: { fieldKey?: string; value?: string | null; exclude?: boolean }): void {
    const sheet = this.sheet;
    if (!sheet || !this.report) return;
    this.write(this.service.editRow(this.id, sheet.sheetId, row.rowNumber, edit, this.report.version), null);
  }

  // ── Preview tab ──

  loadPreview(): void {
    if (!this.report) return;
    this.previewLoading = true;
    this.previewError = null;
    this.service.preview(this.id, this.report.version).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: p => {
        this.preview = p;
        this.previewLoading = false;
      },
      error: (err: HttpErrorResponse) => {
        this.previewLoading = false;
        this.previewError = this.errorText(err);
        if (errorCodeOf(err) === STALE_STATE) this.reload();
      },
    });
  }

  // ── Display ──

  private errorText(err: unknown): string {
    return dataIntegrationErrorMessage(err, this.translate, 'd3.dataIntegration.errors.actionFailed');
  }

  issueCount(sheet: ImportSheet | null, severity: 'Blocking' | 'Warning'): number {
    return (sheet?.issueGroups ?? []).filter(g => g.severity === severity).reduce((n, g) => n + g.rowCount, 0);
  }

  statusText(r: MigrationRequest): string {
    return diStatusText(r, this.translate);
  }

  when(iso: string | null): string {
    return diDateTime(iso, this.lang);
  }

  fmt(n: number | null | undefined): string {
    return diNumber(n, this.lang);
  }

  kindLabel(kind: string): string {
    return this.translate.instant(`d3.dataIntegration.kinds.${kind}`);
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }
}

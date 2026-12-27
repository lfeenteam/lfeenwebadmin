import { Component, DestroyRef, OnInit, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule, DOCUMENT } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Observable, defer, finalize, tap } from 'rxjs';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { hasPermission } from 'src/app/guards/page-access';
import { DataMigrationRequestsService, MigrationFile } from '../../../services/data-migration-requests.service';
import { LoginService } from '../../../services/login/login.service';
import { classifyLoadError, LoadFailure } from '../../../utils/api-error.util';
import { transportErrorMessage } from '../../../utils/transport-error.util';
import {
  DATA_MIGRATION_PERMISSIONS, MigrationActions, MigrationEvent, MigrationRequest, errorCodeOf, migrationActions, sameAdmin,
} from '../data-integration.model';
import { dataIntegrationErrorMessage } from '../data-integration-errors';
import {
  diDateTime, diEventAction, diEventActor, diEventDetail, diFileSize, diStatusText,
} from '../data-integration-format';
import {
  DataIntegrationNoteDialogComponent, DataIntegrationNoteDialogData, NOTE_DIALOG_A11Y,
} from '../data-integration-note-dialog/data-integration-note-dialog.component';

type Busy = 'take' | 'import' | 'ready' | 'cancel' | 'download' | null;

/** Core's limits for the note / reason (cleaned and clipped at 500). */
const NOTE_MAX = 500;

/** The request changed elsewhere (closed, taken, import gone). */
const isStale = (err: HttpErrorResponse | null | undefined): boolean => err?.status === 409 || err?.status === 404;

/**
 * One «انقلولي بياناتي» request (TAS-3900): the host's notes, the file (download), every step (who / what / when),
 * and the team's steps: take → prepare the import from the file → ready (note to the host) | close (reason to the
 * host). No step runs the import or gives the guests' consent: those stay the host's.
 */
@Component({
  selector: 'app-migration-request-detail',
  standalone: true,
  imports: [CommonModule, RouterLink, TablerIconsModule, TranslateModule, DashboardEmptyComponent, DashboardLoadingComponent],
  templateUrl: './migration-request-detail.component.html',
  styleUrls: ['../data-integration.scss'],
})
export class MigrationRequestDetailComponent implements OnInit {
  private destroyRef = inject(DestroyRef);
  private service = inject(DataMigrationRequestsService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private dialog = inject(MatDialog);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private login = inject(LoginService);
  private document = inject(DOCUMENT);

  readonly canManage = computed(() => hasPermission(this.login.permissions(), DATA_MIGRATION_PERMISSIONS.manage));

  id = '';
  request: MigrationRequest | null = null;
  loading = false;
  loadError: LoadFailure | null = null;
  errorDetail: string | null = null;
  busy: Busy = null;
  lang = this.translate.currentLang || 'ar';

  constructor() {
    this.translate.onLangChange.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(e => (this.lang = e.lang));
  }

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
      this.id = p.get('id') ?? '';
      this.request = null;
      this.load();
    });
  }

  load(): void {
    this.loading = true;
    this.loadError = null;
    this.errorDetail = null;
    this.service.get(this.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: r => {
        this.request = r;
        this.loading = false;
      },
      error: (err: HttpErrorResponse) => {
        this.loading = false;
        if (this.request) {
          this.toastr.error(this.errorText(err, 'd3.dataIntegration.errors.loadFailed'));
          return;
        }
        this.loadError = errorCodeOf(err) === 'IMPORT_MIGRATION_NOT_FOUND' ? 'notFound' : classifyLoadError(err);
        if (this.loadError === 'error') this.errorDetail = transportErrorMessage(err, this.translate);
      },
    });
  }

  get isMine(): boolean {
    return sameAdmin(this.request?.assignedTo, this.login.currentUser()?.fullName);
  }

  get actions(): MigrationActions | null {
    return this.request ? migrationActions(this.request, this.canManage(), this.isMine) : null;
  }

  /** The import screen is editable for this admin only while the request is in progress (Core's rule). */
  get importEditable(): boolean {
    return this.canManage() && this.request?.statusKey === 'in_progress';
  }

  // ── Steps ──

  take(): void {
    this.run('take', this.service.take(this.id), 'd3.dataIntegration.toast.taken');
  }

  prepareImport(): void {
    if (this.busy) return;
    this.busy = 'import';
    this.service.prepareImport(this.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.busy = null;
        this.toastr.success(this.translate.instant('d3.dataIntegration.toast.importPrepared'));
        this.router.navigate(['/', this.lang, 'd3', 'data-migration-requests', this.id, 'import']);
      },
      error: (err: HttpErrorResponse) => this.failed(err),
    });
  }

  markReady(): void {
    this.askNote({
      title: 'd3.dataIntegration.ready.title',
      message: 'd3.dataIntegration.ready.message',
      label: 'd3.dataIntegration.ready.label',
      confirmLabel: 'd3.dataIntegration.ready.confirm',
      tone: 'success',
      icon: 'send',
      required: false,
      maxLength: NOTE_MAX,
      ...this.sentByDialog('ready', note => this.service.ready(this.id, note || null)),
    }).subscribe(note => {
      if (note !== undefined) this.stepDone('d3.dataIntegration.toast.ready');
    });
  }

  close(): void {
    this.askNote({
      title: 'd3.dataIntegration.cancel.title',
      message: 'd3.dataIntegration.cancel.message',
      label: 'd3.dataIntegration.cancel.label',
      confirmLabel: 'd3.dataIntegration.cancel.confirm',
      tone: 'danger',
      icon: 'lock',
      required: true,
      maxLength: NOTE_MAX,
      ...this.sentByDialog('cancel', note => this.service.cancel(this.id, note)),
    }).subscribe(note => {
      if (note !== undefined) this.stepDone('d3.dataIntegration.toast.cancelled');
    });
  }

  download(): void {
    if (this.busy) return;
    this.busy = 'download';
    this.service.file(this.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: file => {
        this.busy = null;
        this.save(file);
        // The download is written on the request: show it in the steps.
        this.load();
      },
      error: (err: HttpErrorResponse) => this.failed(err),
    });
  }

  private run(kind: Exclude<Busy, null>, call: Observable<MigrationRequest>, successKey: string): void {
    if (this.busy) return;
    this.busy = kind;
    call.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.busy = null;
        this.stepDone(successKey);
      },
      error: (err: HttpErrorResponse) => this.failed(err),
    });
  }

  private stepDone(successKey: string): void {
    this.toastr.success(this.translate.instant(successKey));
    // The step's reply has no events[]: read the request again for the new step.
    this.load();
  }

  /**
   * BUG-5081: a step with a note is sent from its dialog, which stays open until the reply and keeps the text on a
   * failure (shown inside it). The page's button shows busy meanwhile. 409 / 404 (the request changed elsewhere):
   * a retry can't help, so the dialog closes and the page says why and shows the request as it is now.
   */
  private sentByDialog(kind: Exclude<Busy, null>, call: (note: string) => Observable<MigrationRequest>)
    : Pick<DataIntegrationNoteDialogData, 'submit' | 'closeOnError'> {
    return {
      submit: note => defer(() => {
        this.busy = kind;
        return call(note);
      }).pipe(
        tap({ error: (err: HttpErrorResponse) => { if (isStale(err)) this.failed(err); } }),
        finalize(() => { if (this.busy === kind) this.busy = null; }),
      ),
      closeOnError: err => isStale(err as HttpErrorResponse),
    };
  }

  private failed(err: HttpErrorResponse): void {
    this.busy = null;
    this.toastr.error(this.errorText(err, 'd3.dataIntegration.errors.actionFailed'));
    // The request changed elsewhere (closed, taken, import gone): show it as it is now.
    if (isStale(err)) this.load();
  }

  private errorText(err: unknown, fallbackKey: string): string {
    return dataIntegrationErrorMessage(err, this.translate, fallbackKey);
  }

  private askNote(data: DataIntegrationNoteDialogData): Observable<string | undefined> {
    return this.dialog
      .open<DataIntegrationNoteDialogComponent, DataIntegrationNoteDialogData, string | undefined>(
        DataIntegrationNoteDialogComponent, { ...NOTE_DIALOG_A11Y, width: '480px', data })
      .afterClosed();
  }

  private save(file: MigrationFile): void {
    const url = URL.createObjectURL(file.blob);
    const a = this.document.createElement('a');
    a.href = url;
    a.download = file.fileName !== 'file' ? file.fileName : this.request?.fileName || 'file';
    this.document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  // ── Display ──

  statusText(r: MigrationRequest): string {
    return diStatusText(r, this.translate);
  }

  when(iso: string | null): string {
    return diDateTime(iso, this.lang);
  }

  size(r: MigrationRequest): string {
    return diFileSize(r.fileSizeBytes, this.lang);
  }

  actor(e: MigrationEvent): string {
    return diEventActor(e, this.translate);
  }

  action(e: MigrationEvent): string {
    return diEventAction(e, this.translate);
  }

  detail(e: MigrationEvent): string | null {
    return diEventDetail(e);
  }

  extension(name: string): string {
    const ext = name.split('.').pop() ?? '';
    return ext && ext !== name ? ext.toUpperCase() : 'FILE';
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }
}

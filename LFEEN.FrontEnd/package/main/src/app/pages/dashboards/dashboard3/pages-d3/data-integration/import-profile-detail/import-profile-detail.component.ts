import { Component, DestroyRef, OnInit, computed, inject } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { CommonModule } from '@angular/common';
import { HttpErrorResponse } from '@angular/common/http';
import { ActivatedRoute, Router, RouterLink } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { ToastrService } from 'ngx-toastr';
import { Observable, Subscription, defer, of } from 'rxjs';
import { finalize, tap } from 'rxjs/operators';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { DashboardLoadingComponent } from 'src/app/components/dashboard3/dashboard-loading/dashboard-loading.component';
import { hasPermission } from 'src/app/guards/page-access';
import { AppPluralPipe, translatePlural } from 'src/app/pipes/app-plural.pipe';
import { DataImportProfilesService } from '../../../services/data-import-profiles.service';
import { LoginService } from '../../../services/login/login.service';
import { classifyLoadError, LoadFailure } from '../../../utils/api-error.util';
import { transportErrorMessage } from '../../../utils/transport-error.util';
import { CoreService } from 'src/app/services/core.service';
import { languageSwitches } from '../../../utils/language-switch.util';
import {
  DATA_IMPORT_PROFILE_PERMISSIONS, ImportProfile, ImportProfileColumn, ImportProfileDetail, PROFILE_NAME_MAX,
  ProfileAccountLabel, errorCodeOf, profileAccountLabel, profileFieldName,
} from '../data-integration.model';
import { dataIntegrationErrorMessage } from '../data-integration-errors';
import { diDate, diNumber } from '../data-integration-format';
import {
  DataIntegrationNoteDialogComponent, DataIntegrationNoteDialogData, NOTE_DIALOG_A11Y,
} from '../data-integration-note-dialog/data-integration-note-dialog.component';

type Busy = 'promote' | 'rename' | 'toggle' | null;

/**
 * One saved column mapping (TAS-3900): each file header and the Lfeen field it maps to. An account's mapping can be
 * made general (it then reads every host's file with the same columns, unless the host's own mapping fits; a
 * general one for the same columns is replaced). A general mapping is renamed or switched off — never deleted.
 */
@Component({
  selector: 'app-import-profile-detail',
  standalone: true,
  imports: [CommonModule, RouterLink, TablerIconsModule, TranslateModule, AppPluralPipe, DashboardEmptyComponent, DashboardLoadingComponent],
  templateUrl: './import-profile-detail.component.html',
  styleUrls: ['../data-integration.scss'],
})
export class ImportProfileDetailComponent implements OnInit {
  private destroyRef = inject(DestroyRef);
  private service = inject(DataImportProfilesService);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private dialog = inject(MatDialog);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private login = inject(LoginService);
  private core = inject(CoreService);

  readonly canManage = computed(() => hasPermission(this.login.permissions(), DATA_IMPORT_PROFILE_PERMISSIONS.manage));

  id = '';
  detail: ImportProfileDetail | null = null;
  loading = false;
  loadError: LoadFailure | null = null;
  errorDetail: string | null = null;
  busy: Busy = null;
  lang = this.translate.currentLang || 'ar';
  private loadSub?: Subscription;

  constructor() {
    this.translate.onLangChange.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(e => (this.lang = e.lang));
  }

  ngOnInit(): void {
    this.route.paramMap.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(p => {
      this.id = p.get('id') ?? '';
      this.detail = null;
      this.load();
    });
    // TAS-4095: accountName and the field names come in the request's language — read them again on a switch,
    // keeping the page on screen meanwhile (a failure is a toast then).
    languageSwitches(this.translate, this.core.getLanguage() || this.lang)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => { if (this.id) this.load(); });
  }

  account(p: ImportProfile): ProfileAccountLabel {
    return profileAccountLabel(p);
  }

  /** The server's own name for the field; null → the screen's words for `ignore` / `note` (older relay). */
  fieldName(m: ImportProfileColumn): string | null {
    return profileFieldName(m);
  }

  load(): void {
    this.loading = true;
    this.loadError = null;
    this.errorDetail = null;
    // A newer load (another id, or a language switch) wins over one still on its way.
    this.loadSub?.unsubscribe();
    this.loadSub = this.service.get(this.id).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: d => {
        this.detail = d;
        this.loading = false;
      },
      error: (err: HttpErrorResponse) => {
        this.loading = false;
        if (this.detail) {
          this.toastr.error(dataIntegrationErrorMessage(err, this.translate, 'd3.dataIntegration.errors.loadFailed'));
          return;
        }
        this.loadError = errorCodeOf(err) === 'DATA_IMPORT_PROFILE_NOT_FOUND' ? 'notFound' : classifyLoadError(err);
        if (this.loadError === 'error') this.errorDetail = transportErrorMessage(err, this.translate);
      },
    });
  }

  promote(): void {
    const p = this.detail?.profile;
    if (!p || p.scope !== 'account') return;
    this.askName({
      title: 'd3.dataIntegration.profiles.promoteTitle',
      // BUG-5151: plural object (one / two / few / many…) picked by the count, formatted by translatePlural.
      message: translatePlural(this.translate, 'd3.dataIntegration.profiles.promoteMessage', p.accountsWithSameColumns),
      label: 'd3.dataIntegration.profiles.nameLabel',
      confirmLabel: 'd3.dataIntegration.profiles.promote',
      tone: 'info',
      icon: 'world',
      required: true,
      singleLine: true,
      // BUG-5138: the general name is the admin's own — never prefilled with the host's mapping name (his old
      // system or file name), which would then show to every other host.
      value: '',
      maxLength: PROFILE_NAME_MAX,
      ...this.sentByDialog('promote', name => this.service.promote(p.id, name), d => {
        this.toastr.success(this.translate.instant('d3.dataIntegration.toast.promoted'));
        // Promote creates (or replaces) the general row: open it.
        if (d.profile.id && d.profile.id !== this.id) this.router.navigate(['/', this.lang, 'd3', 'data-import-profiles', d.profile.id]);
      }),
    }).subscribe();
  }

  rename(): void {
    const p = this.detail?.profile;
    if (!p || p.scope !== 'platform') return;
    this.askName({
      title: 'd3.dataIntegration.profiles.renameTitle',
      message: 'd3.dataIntegration.profiles.renameMessage',
      label: 'd3.dataIntegration.profiles.nameLabel',
      confirmLabel: 'common.save',
      tone: 'info',
      icon: 'pencil',
      required: true,
      singleLine: true,
      value: p.name,
      maxLength: PROFILE_NAME_MAX,
      ...this.sentByDialog(
        'rename',
        // The same name again: nothing to send.
        name => (name === p.name ? of(this.detail as ImportProfileDetail) : this.service.update(p.id, { name })),
        () => this.toastr.success(this.translate.instant('d3.dataIntegration.toast.renamed')),
      ),
    }).subscribe();
  }

  toggleActive(): void {
    const p = this.detail?.profile;
    if (!p || p.scope !== 'platform') return;
    this.run('toggle', this.service.update(p.id, { isActive: !p.isActive }),
      p.isActive ? 'd3.dataIntegration.toast.switchedOff' : 'd3.dataIntegration.toast.switchedOn');
  }

  private run(kind: Exclude<Busy, null>, call: Observable<ImportProfileDetail>, successKey: string,
              after?: (d: ImportProfileDetail) => void): void {
    if (this.busy || !this.canManage()) return;
    this.busy = kind;
    call.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: d => {
        this.busy = null;
        if (d.profile.id === this.id) this.detail = d;
        this.toastr.success(this.translate.instant(successKey));
        after?.(d);
      },
      error: (err: HttpErrorResponse) => {
        this.busy = null;
        this.toastr.error(dataIntegrationErrorMessage(err, this.translate, 'd3.dataIntegration.errors.actionFailed'));
        if (err?.status === 409 || err?.status === 404) this.load();
      },
    });
  }

  /**
   * Like the requests' notes (BUG-5081): the name is sent from its dialog, which stays open until the reply and keeps
   * the text on a refusal (DATA_IMPORT_PROFILE_INVALID shown inside it). 404 / 409 (the mapping changed elsewhere):
   * a retry can't help, so the dialog closes and the page reloads.
   */
  private sentByDialog(kind: Exclude<Busy, null>, call: (name: string) => Observable<ImportProfileDetail>,
                       done: (d: ImportProfileDetail) => void): Pick<DataIntegrationNoteDialogData, 'submit' | 'closeOnError'> {
    const gone = (err: unknown) => [404, 409].includes((err as HttpErrorResponse)?.status);
    return {
      submit: name => defer(() => {
        this.busy = kind;
        return call(name);
      }).pipe(
        tap({
          next: d => {
            if (d.profile.id === this.id) this.detail = d;
            done(d);
          },
          error: (err: HttpErrorResponse) => {
            if (!gone(err)) return;
            this.toastr.error(dataIntegrationErrorMessage(err, this.translate, 'd3.dataIntegration.errors.actionFailed'));
            this.load();
          },
        }),
        finalize(() => { if (this.busy === kind) this.busy = null; }),
      ),
      closeOnError: gone,
    };
  }

  private askName(data: DataIntegrationNoteDialogData): Observable<string | undefined> {
    return this.dialog
      .open<DataIntegrationNoteDialogComponent, DataIntegrationNoteDialogData, string | undefined>(
        DataIntegrationNoteDialogComponent, { ...NOTE_DIALOG_A11Y, width: '480px', data })
      .afterClosed();
  }

  kindLabel(kind: string): string {
    return kind ? this.translate.instant(`d3.dataIntegration.kinds.${kind}`) : '—';
  }

  date(iso: string | null): string {
    return diDate(iso, this.lang);
  }

  fmt(n: number): string {
    return diNumber(n, this.lang);
  }

  get dir(): 'rtl' | 'ltr' {
    return this.lang === 'en' ? 'ltr' : 'rtl';
  }
}

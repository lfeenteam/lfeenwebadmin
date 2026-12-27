import { Component, DestroyRef, ElementRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subscription, combineLatest, forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { hasPermission } from 'src/app/guards/page-access';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { LoginService } from '../../../../../services/login/login.service';
import {
  RIDE_DRIVER_TERMS_RULES, RideDriverTermsAcceptancesPage, RideDriverTermsBody, RideDriverTermsDetail, RideDriverTermsField,
  RideDriverTermsSummary,
} from '../../../interfaces/ride-driver-terms.model';
import { RideDriverTermsApi } from '../../../services/ride-driver-terms.service';
import {
  RideDriverTermsPageStatus, driverTermsPageStatus, parseRideDriverTermsError, rideDriverTermsErrorText,
} from '../../../utils/ride-driver-terms-errors';
import {
  RideDriverTermsFieldIssue, checkDriverTermsBody, currentTermsVersion, draftTermsVersion, readTermsVersion,
  sameDriverTermsBody, termsBaseUrl, termsDate, termsPercent, termsState, termsTime, termsTitle, trimDriverTermsBody,
} from '../ride-driver-terms-format';
import { RideDriverTermsPublishDialogComponent } from '../publish/ride-driver-terms-publish-dialog.component';

/** A field pair: its Arabic and English halves. */
type Kind = 'title' | 'body';
const EMPTY: RideDriverTermsBody = { titleAr: '', titleEn: '', bodyAr: '', bodyEn: '' };
const CLOSED: Record<Kind, boolean> = { title: false, body: false };

/**
 * TAS-3736: one version of the captain terms (/d3/ride/captain-terms/:version), or a new draft
 * (/d3/ride/captain-terms/new, ?from=<version> starts it from that version's text).
 *
 * Each field shows the page's language; a small button inside it opens the other language under
 * it (as on the rider terms). All four are required (title ≤ 200, text ≤ 50,000), checked here
 * before the request; a missing other-language field opens by itself. A draft is edited and saved (RideDrivers.Review),
 * then published from "Before publishing" once all four are filled and saved. A published version
 * is read only: its text never changes; "New version from this text" starts a draft from it
 * (only while no draft exists: one draft at a time).
 */
@Component({
  selector: 'app-ride-driver-terms-editor',
  standalone: true,
  imports: [TranslateModule, AppPluralPipe, TablerIconsModule, RideDriverTermsPublishDialogComponent],
  templateUrl: './ride-driver-terms-editor.component.html',
  styleUrls: ['../../safety/ride-safety.component.scss', '../ride-driver-terms.component.scss', '../../rider-terms/ride-rider-terms.component.scss'],
})
export class RideDriverTermsEditorComponent implements OnInit {
  private api = inject(RideDriverTermsApi);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly rules = RIDE_DRIVER_TERMS_RULES;

  readonly status = signal<RideDriverTermsPageStatus>('loading');
  /** null on /new until the first save. */
  readonly detail = signal<RideDriverTermsDetail | null>(null);
  /** Every version (best effort): the version in force and whether a draft exists. */
  readonly versions = signal<RideDriverTermsSummary[]>([]);
  readonly values = signal<RideDriverTermsBody>({ ...EMPTY });
  /** What the server holds now; "unsaved" compares the form against it. */
  readonly saved = signal<RideDriverTermsBody>({ ...EMPTY });
  /** Whether each pair's other-language field is open. */
  readonly secondaryOpen = signal<Record<Kind, boolean>>({ ...CLOSED });
  readonly kinds: readonly Kind[] = ['title', 'body'];
  readonly errors = signal<Partial<Record<RideDriverTermsField, string>>>({});
  readonly formError = signal<string | null>(null);
  readonly saving = signal(false);
  /** The version the new draft's text came from (?from=). */
  readonly fromVersion = signal<number | null>(null);
  /** A published version's acceptance counts (best effort; null hides the ring). */
  readonly stats = signal<RideDriverTermsAcceptancesPage | null>(null);

  readonly isNew = computed(() => !this.detail());
  readonly canWrite = computed(() => hasPermission(this.login.permissions(), 'RideDrivers.Review'));
  readonly locked = computed(() => !!this.detail()?.isPublished);
  readonly readOnly = computed(() => this.locked() || !this.canWrite());
  readonly currentVersion = computed(() => currentTermsVersion(this.versions()));
  /** Another draft than this page's own. */
  readonly otherDraft = computed(() => {
    const d = draftTermsVersion(this.versions());
    return d && d.version !== this.detail()?.version ? d : null;
  });
  readonly dirty = computed(() => !this.readOnly() && !sameDriverTermsBody(this.values(), this.saved()));
  readonly issues = computed(() => checkDriverTermsBody(this.values()));
  readonly checklist = computed(() => {
    const i = this.issues();
    return [
      { key: 'titleAr', done: !i.titleAr },
      { key: 'bodyAr', done: !i.bodyAr },
      { key: 'titleEn', done: !i.titleEn },
      { key: 'bodyEn', done: !i.bodyEn },
      { key: 'saved', done: !this.isNew() && !this.dirty() },
    ];
  });
  readonly readyToPublish = computed(() => this.checklist().every((c) => c.done));

  // ── Publish ─────────────────────────────────────────────────────────────────
  readonly publishOpen = signal(false);
  readonly publishBusy = signal(false);
  readonly publishError = signal<string | null>(null);

  private loadSub: Subscription | null = null;

  ngOnInit(): void {
    // One version's page opens another (a published one → the draft) on the same component.
    combineLatest([this.route.paramMap, this.route.queryParamMap])
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe(() => {
        this.secondaryOpen.set({ ...CLOSED });
        this.publishOpen.set(false);
        this.load();
      });
  }

  /** Leaving the page (closing the tab, reloading) with unsaved text asks first. */
  @HostListener('window:beforeunload', ['$event'])
  onBeforeUnload(event: BeforeUnloadEvent): void {
    if (this.dirty() && !this.saving()) event.preventDefault();
  }

  load(): void {
    const params = this.route.snapshot.paramMap;
    const query = this.route.snapshot.queryParamMap;
    const version = params.has('version') ? readTermsVersion(params.get('version')) : null;
    if (params.has('version') && version === null) {
      this.status.set('notFound');
      return;
    }
    const from = version === null ? readTermsVersion(query.get('from')) : null;
    const source = version ?? from;

    this.status.set('loading');
    this.loadSub?.unsubscribe();
    this.loadSub = forkJoin({
      list: this.api.list().pipe(catchError(() => of(null))),
      detail: source === null ? of(null) : this.api.get(source),
    })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: ({ list, detail }) => {
          if (list) this.versions.set(list);
          if (source !== null && !detail) {
            this.status.set('notFound');
            return;
          }
          const body = detail ? this.bodyOf(detail) : { ...EMPTY };
          if (version !== null) {
            this.detail.set(detail);
            this.saved.set(body);
          } else {
            // A new draft: nothing is on the server yet, even when it starts from another text.
            this.detail.set(null);
            this.saved.set({ ...EMPTY });
            this.fromVersion.set(from && detail ? detail.version : null);
          }
          this.values.set(body);
          this.errors.set({});
          this.formError.set(null);
          // The other language shows when it already has text (or the page is read only).
          this.secondaryOpen.set({
            title: this.readOnly() || !!body[this.secondaryOf('title')].trim(),
            body: this.readOnly() || !!body[this.secondaryOf('body')].trim(),
          });
          this.status.set('ready');
          this.loadStats();
        },
        error: (err) => this.status.set(driverTermsPageStatus(parseRideDriverTermsError(err))),
      });
  }

  // ── Form ────────────────────────────────────────────────────────────────────

  /** The page's language half of a pair (Arabic on /ar, English on /en). */
  primaryOf(k: Kind): RideDriverTermsField {
    return this.translate.currentLang === 'en' ? `${k}En` : `${k}Ar`;
  }

  /** The other half, opened on demand. */
  secondaryOf(k: Kind): RideDriverTermsField {
    return this.translate.currentLang === 'en' ? `${k}Ar` : `${k}En`;
  }

  isOpen(k: Kind): boolean {
    return this.secondaryOpen()[k];
  }

  /** The fields a pair shows now: its page-language half, then the other when open. */
  fieldsOf(k: Kind): RideDriverTermsField[] {
    return this.isOpen(k) ? [this.primaryOf(k), this.secondaryOf(k)] : [this.primaryOf(k)];
  }

  toggleSecondary(k: Kind): void {
    this.secondaryOpen.update((o) => ({ ...o, [k]: !o[k] }));
  }

  private openFor(fields: RideDriverTermsField[]): void {
    const open = { ...this.secondaryOpen() };
    for (const k of this.kinds) if (fields.includes(this.secondaryOf(k))) open[k] = true;
    this.secondaryOpen.set(open);
  }

  setValue(f: RideDriverTermsField, v: string): void {
    this.values.update((x) => ({ ...x, [f]: v }));
    if (this.errors()[f]) this.errors.update((e) => ({ ...e, [f]: undefined }));
    this.formError.set(null);
  }

  length(f: RideDriverTermsField): number {
    return this.values()[f].trim().length;
  }

  max(f: RideDriverTermsField): number {
    return f.startsWith('title') ? this.rules.titleMax : this.rules.bodyMax;
  }

  save(): void {
    if (this.saving() || this.readOnly()) return;
    const issues = checkDriverTermsBody(this.values());
    const keys = Object.keys(issues) as RideDriverTermsField[];
    if (keys.length) {
      this.errors.set(Object.fromEntries(keys.map((k) => [k, this.issueText(issues[k]!)])));
      // A problem in the other language opens that field, so it can be seen and fixed.
      this.openFor(keys);
      this.focusFirstError();
      return;
    }

    const body = trimDriverTermsBody(this.values());
    const d = this.detail();
    this.saving.set(true);
    this.formError.set(null);
    (d ? this.api.update(d.version, body) : this.api.create(body))
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.saving.set(false);
          if (!d) {
            const v = res?.version;
            this.toastr.success(this.t('d3.ride.driverTerms.editor.created', { v: v ?? '' }));
            this.values.set(body);
            this.saved.set(body);
            // The new draft's own page (its number comes from the server).
            if (v) this.router.navigateByUrl(`${termsBaseUrl(this.router.url)}/${v}`, { replaceUrl: true });
            else this.router.navigateByUrl(termsBaseUrl(this.router.url));
            return;
          }
          const next = res ?? { ...d, ...body };
          this.detail.set(next);
          this.saved.set(this.bodyOf(next));
          this.values.set(this.bodyOf(next));
          this.toastr.success(this.t('d3.ride.driverTerms.editor.saved'));
        },
        error: (err) => {
          this.saving.set(false);
          const e = parseRideDriverTermsError(err);
          this.formError.set(rideDriverTermsErrorText(this.translate, e));
          // Published meanwhile (by someone else): show it as it is now, read only.
          if (e.target === 'published' && d) this.reloadDetail(d.version);
        },
      });
  }

  /** Back to the saved text. */
  discard(): void {
    this.values.set({ ...this.saved() });
    this.errors.set({});
    this.formError.set(null);
  }

  // ── Navigation ──────────────────────────────────────────────────────────────

  toList(): void {
    this.router.navigateByUrl(termsBaseUrl(this.router.url));
  }

  toAcceptances(): void {
    const d = this.detail();
    if (d) this.router.navigateByUrl(`${termsBaseUrl(this.router.url)}/${d.version}/acceptances`);
  }

  toVersion(v: number): void {
    this.router.navigateByUrl(`${termsBaseUrl(this.router.url)}/${v}`);
  }

  /** A new draft starting from this (published) version's text. */
  newFromThis(): void {
    const d = this.detail();
    if (d) this.router.navigateByUrl(`${termsBaseUrl(this.router.url)}/new?from=${d.version}`);
  }

  // ── Publish ─────────────────────────────────────────────────────────────────

  askPublish(): void {
    if (!this.canWrite() || this.locked() || !this.readyToPublish()) return;
    this.publishError.set(null);
    this.publishOpen.set(true);
  }

  closePublish(): void {
    if (!this.publishBusy()) this.publishOpen.set(false);
  }

  confirmPublish(): void {
    const d = this.detail();
    if (!d || this.publishBusy()) return;
    this.publishBusy.set(true);
    this.publishError.set(null);
    this.api
      .publish(d.version)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (res) => {
          this.publishBusy.set(false);
          this.publishOpen.set(false);
          this.toastr.success(this.t('d3.ride.driverTerms.publish.done', { v: d.version }));
          if (res) {
            this.detail.set(res);
            this.saved.set(this.bodyOf(res));
            this.values.set(this.bodyOf(res));
          }
          this.load();
        },
        error: (err) => {
          this.publishBusy.set(false);
          const e = parseRideDriverTermsError(err);
          this.publishError.set(rideDriverTermsErrorText(this.translate, e));
          if (e.target === 'published') this.reloadDetail(d.version);
        },
      });
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  state(): 'current' | 'previous' | 'draft' {
    const d = this.detail();
    return d ? termsState(d, this.currentVersion()) : 'draft';
  }

  date(utc: string | null): string {
    return termsDate(this.translate, utc);
  }

  time(utc: string | null): string {
    return termsTime(this.translate, utc);
  }

  /** The header's title in the page's language. */
  title(t: { titleAr: string; titleEn: string }): string {
    return termsTitle(this.translate, t);
  }

  percent(part: number, whole: number): number {
    return termsPercent(part, whole);
  }

  nextNumber(): number {
    return this.versions().reduce((m, v) => Math.max(m, v.version), 0) + 1;
  }

  private loadStats(): void {
    const d = this.detail();
    this.stats.set(null);
    if (!d?.isPublished) return;
    this.api
      .acceptances(d.version, 1, 1)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (p) => this.stats.set(p), error: () => this.stats.set(null) });
  }

  private reloadDetail(version: number): void {
    this.api
      .get(version)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          if (!d) return;
          this.detail.set(d);
          this.saved.set(this.bodyOf(d));
          this.values.set(this.bodyOf(d));
          // Now read only: both languages show.
          if (this.readOnly()) this.secondaryOpen.set({ title: true, body: true });
        },
        error: () => undefined,
      });
  }

  private bodyOf(d: RideDriverTermsDetail): RideDriverTermsBody {
    return { titleAr: d.titleAr, titleEn: d.titleEn, bodyAr: d.bodyAr, bodyEn: d.bodyEn };
  }

  private issueText(issue: RideDriverTermsFieldIssue): string {
    return this.t(`d3.ride.driverTerms.errors.${issue}`, { max: issue === 'titleTooLong' ? '200' : '50,000' });
  }

  private focusFirstError(): void {
    setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('.rdt-fields .is-bad')?.focus());
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}

import { Component, DestroyRef, ElementRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { ActivatedRoute, Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { Subscription, combineLatest, forkJoin, of } from 'rxjs';
import { catchError } from 'rxjs/operators';
import { hasPermission } from 'src/app/guards/page-access';
import { LoginService } from '../../../../../services/login/login.service';
import {
  RIDE_RIDER_TERMS_RULES, RIDE_RIDER_TERMS_WRITE_PERMISSION, RideRiderTermsBody, RideRiderTermsDetail, RideRiderTermsField,
  RideRiderTermsSummary,
} from '../../../interfaces/ride-rider-terms.model';
import { RideRiderTermsApi } from '../../../services/ride-rider-terms.service';
import {
  RideRiderTermsPageStatus, parseRideRiderTermsError, rideRiderTermsErrorText, riderTermsPageStatus,
} from '../../../utils/ride-rider-terms-errors';
import {
  RideRiderTermsFieldIssue, checkRiderTermsBody, currentTermsVersion, draftTermsVersion, readTermsVersion, riderTermsBaseUrl,
  sameRiderTermsBody, termsDate, termsState, termsTime, termsTitle, trimRiderTermsBody,
} from '../ride-rider-terms-format';
import { RideRiderTermsPublishDialogComponent } from '../publish/ride-rider-terms-publish-dialog.component';
import { RideRiderTermsPreviewComponent, RideRiderTermsPreviewLang } from '../preview/ride-rider-terms-preview.component';
import { RideRiderTermsCompareDialogComponent } from '../compare/ride-rider-terms-compare-dialog.component';

/** How long the save bar shows "saved" with its tick after a save. */
const JUST_SAVED_MS = 2500;

/** A field pair: its Arabic and English halves. */
type Kind = 'title' | 'body';
const EMPTY: RideRiderTermsBody = { titleAr: '', titleEn: '', bodyAr: '', bodyEn: '' };
const CLOSED: Record<Kind, boolean> = { title: false, body: false };

/**
 * TAS-3815: one version of the rider terms (/d3/ride/rider-terms/:version), or a new draft
 * (/d3/ride/rider-terms/new, ?from=<version> starts it from that version's text).
 *
 * Each field shows the page's language; a small button by its label opens the other language
 * under it (as on the roles page). All four are required (title ≤ 200, text ≤ 50,000), checked
 * here before the request; a missing or refused other-language field opens by itself. A draft is edited and saved (RideTrips.Manage),
 * then published from "Before publishing" once all four are filled and saved. A published version
 * is read only: its text never changes; "New version from this text" starts a draft from it
 * (only while no draft exists: one draft at a time). Calls: the list + this version only.
 */
@Component({
  selector: 'app-ride-rider-terms-editor',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, RideRiderTermsPublishDialogComponent, RideRiderTermsPreviewComponent, RideRiderTermsCompareDialogComponent],
  templateUrl: './ride-rider-terms-editor.component.html',
  styleUrls: ['../../safety/ride-safety.component.scss', '../../driver-terms/ride-driver-terms.component.scss', '../ride-rider-terms.component.scss'],
})
export class RideRiderTermsEditorComponent implements OnInit {
  private api = inject(RideRiderTermsApi);
  private login = inject(LoginService);
  private route = inject(ActivatedRoute);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);
  private host: ElementRef<HTMLElement> = inject(ElementRef);

  readonly rules = RIDE_RIDER_TERMS_RULES;

  readonly status = signal<RideRiderTermsPageStatus>('loading');
  /** null on /new until the first save. */
  readonly detail = signal<RideRiderTermsDetail | null>(null);
  /** Every version (best effort): the version in force and whether a draft exists. */
  readonly versions = signal<RideRiderTermsSummary[]>([]);
  readonly values = signal<RideRiderTermsBody>({ ...EMPTY });
  /** What the server holds now; "unsaved" compares the form against it. */
  readonly saved = signal<RideRiderTermsBody>({ ...EMPTY });
  /** Whether each pair's other-language field is open. */
  readonly secondaryOpen = signal<Record<Kind, boolean>>({ ...CLOSED });
  readonly kinds: readonly Kind[] = ['title', 'body'];
  readonly errors = signal<Partial<Record<RideRiderTermsField, string>>>({});
  readonly formError = signal<string | null>(null);
  readonly saving = signal(false);
  /** The version the new draft's text came from (?from=). */
  readonly fromVersion = signal<number | null>(null);

  readonly isNew = computed(() => !this.detail());
  readonly canWrite = computed(() => hasPermission(this.login.permissions(), RIDE_RIDER_TERMS_WRITE_PERMISSION));
  readonly locked = computed(() => !!this.detail()?.isPublished);
  readonly readOnly = computed(() => this.locked() || !this.canWrite());
  readonly currentVersion = computed(() => currentTermsVersion(this.versions()));
  /** Another draft than this page's own. */
  readonly otherDraft = computed(() => {
    const d = draftTermsVersion(this.versions());
    return d && d.version !== this.detail()?.version ? d : null;
  });
  readonly dirty = computed(() => !this.readOnly() && !sameRiderTermsBody(this.values(), this.saved()));
  readonly issues = computed(() => checkRiderTermsBody(this.values()));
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
  readonly doneCount = computed(() => this.checklist().filter((c) => c.done).length);
  /** What "Publish" still waits for, in words (under the button while it's off). */
  readonly missingText = computed(() => this.checklist()
    .filter((c) => !c.done)
    .map((c) => this.t(`d3.ride.riderTerms.editor.check.${c.key}`))
    .join(this.translate.currentLang === 'en' ? ', ' : '، '));

  /** The save bar shows "saved" with a tick for a moment after a save. */
  readonly justSaved = signal(false);
  private justSavedTimer: ReturnType<typeof setTimeout> | undefined;
  private readonly stopJustSaved = this.destroyRef.onDestroy(() => clearTimeout(this.justSavedTimer));

  /** The language of the field being written in: the phone preview turns to it. */
  readonly focusLang = signal<RideRiderTermsPreviewLang | null>(null);

  // ── Changes against the published version ───────────────────────────────────
  /** Shown on a draft while a version is in force, once the draft has some text to compare. */
  readonly canCompare = computed(() => {
    const v = this.values();
    return !this.locked() && !!this.currentVersion() && this.currentVersion() !== this.detail()?.version
      && !!(v.bodyAr.trim() || v.bodyEn.trim());
  });
  readonly compareOpen = signal(false);
  readonly compareBase = signal<{ version: number; body: RideRiderTermsBody } | null>(null);
  readonly compareFailed = signal(false);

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
            this.fromVersion.set(null);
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
        },
        error: (err) => this.status.set(riderTermsPageStatus(parseRideRiderTermsError(err))),
      });
  }

  // ── Form ────────────────────────────────────────────────────────────────────

  /** The language the preview starts on: the page's own. */
  pageLang(): RideRiderTermsPreviewLang {
    return this.translate.currentLang === 'en' ? 'en' : 'ar';
  }

  /** The page's language half of a pair (Arabic on /ar, English on /en). */
  primaryOf(k: Kind): RideRiderTermsField {
    return this.translate.currentLang === 'en' ? `${k}En` : `${k}Ar`;
  }

  /** The other half, opened on demand. */
  secondaryOf(k: Kind): RideRiderTermsField {
    return this.translate.currentLang === 'en' ? `${k}Ar` : `${k}En`;
  }

  isOpen(k: Kind): boolean {
    return this.secondaryOpen()[k];
  }

  /** The fields a pair shows now: its page-language half, then the other when open. */
  fieldsOf(k: Kind): RideRiderTermsField[] {
    return this.isOpen(k) ? [this.primaryOf(k), this.secondaryOf(k)] : [this.primaryOf(k)];
  }

  toggleSecondary(k: Kind): void {
    this.secondaryOpen.update((o) => ({ ...o, [k]: !o[k] }));
  }

  private openFor(fields: RideRiderTermsField[]): void {
    const open = { ...this.secondaryOpen() };
    for (const k of this.kinds) if (fields.includes(this.secondaryOf(k))) open[k] = true;
    this.secondaryOpen.set(open);
  }

  setValue(f: RideRiderTermsField, v: string): void {
    this.values.update((x) => ({ ...x, [f]: v }));
    if (this.errors()[f]) this.errors.update((e) => ({ ...e, [f]: undefined }));
    this.formError.set(null);
  }

  length(f: RideRiderTermsField): number {
    return this.values()[f].trim().length;
  }

  max(f: RideRiderTermsField): number {
    return f.startsWith('title') ? this.rules.titleMax : this.rules.bodyMax;
  }

  save(): void {
    if (this.saving() || this.readOnly()) return;
    const issues = checkRiderTermsBody(this.values());
    const keys = Object.keys(issues) as RideRiderTermsField[];
    if (keys.length) {
      this.errors.set(Object.fromEntries(keys.map((k) => [k, this.issueText(issues[k]!)])));
      // A problem in the other language opens that field, so it can be seen and fixed.
      this.openFor(keys);
      this.focusFirstError();
      return;
    }

    const body = trimRiderTermsBody(this.values());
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
            this.toastr.success(this.t('d3.ride.riderTerms.editor.created', { v: v ?? '' }));
            this.values.set(body);
            this.saved.set(body);
            // The new draft's own page (its number comes from the server).
            if (v) this.router.navigateByUrl(`${riderTermsBaseUrl(this.router.url)}/${v}`, { replaceUrl: true });
            else this.router.navigateByUrl(riderTermsBaseUrl(this.router.url));
            return;
          }
          const next = res ?? { ...d, ...body };
          this.detail.set(next);
          this.saved.set(this.bodyOf(next));
          this.values.set(this.bodyOf(next));
          this.markSaved();
          this.toastr.success(this.t('d3.ride.riderTerms.editor.saved'));
        },
        error: (err) => {
          this.saving.set(false);
          const e = parseRideRiderTermsError(err);
          this.formError.set(rideRiderTermsErrorText(this.translate, e));
          // A title / body refusal marks that kind of field in both languages.
          if (e.target === 'title' || e.target === 'body') {
            const msg = rideRiderTermsErrorText(this.translate, e);
            const pair: RideRiderTermsField[] = e.target === 'title' ? ['titleAr', 'titleEn'] : ['bodyAr', 'bodyEn'];
            this.errors.update((x) => ({ ...x, [pair[0]]: msg, [pair[1]]: msg }));
            this.openFor(pair);
          }
          // Published meanwhile (by someone else): show it as it is now, read only.
          if (e.target === 'published' && d) this.reloadDetail(d.version);
        },
      });
  }

  private markSaved(): void {
    clearTimeout(this.justSavedTimer);
    this.justSaved.set(true);
    this.justSavedTimer = setTimeout(() => this.justSaved.set(false), JUST_SAVED_MS);
  }

  /** Opens the changes against the version in force, reading that version once. */
  openCompare(): void {
    const v = this.currentVersion();
    if (!v || !this.canCompare()) return;
    this.compareOpen.set(true);
    if (this.compareBase()?.version === v) return;
    this.compareFailed.set(false);
    this.compareBase.set(null);
    this.api
      .get(v)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (d) => {
          if (d) this.compareBase.set({ version: v, body: this.bodyOf(d) });
          else this.compareFailed.set(true);
        },
        error: () => this.compareFailed.set(true),
      });
  }

  closeCompare(): void {
    this.compareOpen.set(false);
  }

  /** Back to the saved text. */
  discard(): void {
    this.values.set({ ...this.saved() });
    this.errors.set({});
    this.formError.set(null);
  }

  // ── Navigation ──────────────────────────────────────────────────────────────

  toList(): void {
    this.router.navigateByUrl(riderTermsBaseUrl(this.router.url));
  }

  toAcceptances(): void {
    const d = this.detail();
    if (d) this.router.navigateByUrl(`${riderTermsBaseUrl(this.router.url)}/${d.version}/acceptances`);
  }

  toVersion(v: number): void {
    this.router.navigateByUrl(`${riderTermsBaseUrl(this.router.url)}/${v}`);
  }

  /** A new draft starting from this (published) version's text. */
  newFromThis(): void {
    const d = this.detail();
    if (d) this.router.navigateByUrl(`${riderTermsBaseUrl(this.router.url)}/new?from=${d.version}`);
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
          this.toastr.success(this.t('d3.ride.riderTerms.publish.done', { v: d.version }));
          if (res) {
            this.detail.set(res);
            this.saved.set(this.bodyOf(res));
            this.values.set(this.bodyOf(res));
          }
          this.load();
        },
        error: (err) => {
          this.publishBusy.set(false);
          const e = parseRideRiderTermsError(err);
          this.publishError.set(rideRiderTermsErrorText(this.translate, e));
          if (e.target === 'published') this.reloadDetail(d.version);
          // A newer version is out: the list (and so this page's state) is stale.
          if (e.target === 'outdated') this.api.list().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({ next: (l) => this.versions.set(l), error: () => undefined });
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

  /** The header's title in the page's language (not the editing tab's: that is lang()). */
  title(t: { titleAr: string; titleEn: string }): string {
    return termsTitle(this.translate, t);
  }

  nextNumber(): number {
    return this.versions().reduce((m, v) => Math.max(m, v.version), 0) + 1;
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

  private bodyOf(d: RideRiderTermsDetail): RideRiderTermsBody {
    return { titleAr: d.titleAr, titleEn: d.titleEn, bodyAr: d.bodyAr, bodyEn: d.bodyEn };
  }

  private issueText(issue: RideRiderTermsFieldIssue): string {
    return this.t(`d3.ride.riderTerms.errors.${issue}`, { max: issue === 'titleTooLong' ? '200' : '50,000' });
  }

  private focusFirstError(): void {
    setTimeout(() => this.host.nativeElement.querySelector<HTMLElement>('.rdt-fields .is-bad')?.focus());
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}

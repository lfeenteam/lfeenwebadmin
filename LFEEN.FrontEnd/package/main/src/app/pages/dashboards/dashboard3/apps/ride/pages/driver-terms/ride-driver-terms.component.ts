import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { hasPermission } from 'src/app/guards/page-access';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';
import { LoginService } from '../../../../services/login/login.service';
import { RideDriverTermsAcceptancesPage, RideDriverTermsSummary } from '../../interfaces/ride-driver-terms.model';
import { RideDriverTermsApi } from '../../services/ride-driver-terms.service';
import {
  RideDriverTermsPageStatus, driverTermsPageStatus, parseRideDriverTermsError, rideDriverTermsErrorText,
} from '../../utils/ride-driver-terms-errors';
import {
  currentTermsVersion, draftTermsVersion, termsBaseUrl, termsDate, termsPercent, termsState, termsTime,
} from './ride-driver-terms-format';
import { RideDriverTermsPublishDialogComponent } from './publish/ride-driver-terms-publish-dialog.component';

/**
 * TAS-3736: the captain terms of service (route /d3/ride/captain-terms, sidebar key
 * ride-driver-terms under the captains). Every version, newest first: its state (in force /
 * earlier / draft), when it was published and how many accepted it. Counts on top for the
 * version in force (from its acceptances: approved captains and who hasn't accepted yet).
 *
 * RideDrivers.Review: a new draft (only while none is being written, so one draft at a time),
 * edit the draft, publish it after the confirmation dialog.
 */
@Component({
  selector: 'app-ride-driver-terms',
  standalone: true,
  imports: [TranslateModule, AppPluralPipe, TablerIconsModule, RideDriverTermsPublishDialogComponent],
  templateUrl: './ride-driver-terms.component.html',
  styleUrls: ['../safety/ride-safety.component.scss', './ride-driver-terms.component.scss'],
})
export class RideDriverTermsComponent implements OnInit {
  private api = inject(RideDriverTermsApi);
  private login = inject(LoginService);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  readonly status = signal<RideDriverTermsPageStatus>('loading');
  readonly versions = signal<RideDriverTermsSummary[]>([]);
  /** The version in force's acceptances (counts only); null until read or when it fails. */
  readonly currentStats = signal<RideDriverTermsAcceptancesPage | null>(null);

  readonly canWrite = computed(() => hasPermission(this.login.permissions(), 'RideDrivers.Review'));
  readonly currentVersion = computed(() => currentTermsVersion(this.versions()));
  readonly current = computed(() => this.versions().find((v) => v.version === this.currentVersion()) ?? null);
  readonly draft = computed(() => draftTermsVersion(this.versions()));

  // ── Publish ─────────────────────────────────────────────────────────────────
  readonly publishing = signal<RideDriverTermsSummary | null>(null);
  readonly publishBusy = signal(false);
  readonly publishError = signal<string | null>(null);

  ngOnInit(): void {
    this.load();
  }

  load(): void {
    this.status.set('loading');
    this.api
      .list()
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (list) => {
          this.versions.set(list);
          this.status.set('ready');
          this.loadCurrentStats();
        },
        error: (err) => this.status.set(driverTermsPageStatus(parseRideDriverTermsError(err))),
      });
  }

  /** Best effort: the counts card hides its numbers when this fails. */
  private loadCurrentStats(): void {
    const v = this.currentVersion();
    this.currentStats.set(null);
    if (!v) return;
    this.api
      .acceptances(v, 1, 1)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({ next: (p) => this.currentStats.set(p), error: () => this.currentStats.set(null) });
  }

  // ── Navigation ──────────────────────────────────────────────────────────────

  open(v: RideDriverTermsSummary): void {
    this.go(String(v.version));
  }

  openAcceptances(v: RideDriverTermsSummary, event?: Event): void {
    event?.stopPropagation();
    this.go(`${v.version}/acceptances`);
  }

  edit(v: RideDriverTermsSummary, event?: Event): void {
    event?.stopPropagation();
    this.go(String(v.version));
  }

  newDraft(): void {
    const d = this.draft();
    this.go(d ? String(d.version) : 'new');
  }

  onRowKey(event: KeyboardEvent, v: RideDriverTermsSummary): void {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.open(v);
    }
  }

  private go(rest: string): void {
    this.router.navigateByUrl(`${termsBaseUrl(this.router.url)}/${rest}`);
  }

  // ── Publish ─────────────────────────────────────────────────────────────────

  askPublish(v: RideDriverTermsSummary, event?: Event): void {
    event?.stopPropagation();
    if (!this.canWrite() || v.isPublished) return;
    this.publishError.set(null);
    this.publishing.set(v);
  }

  closePublish(): void {
    if (!this.publishBusy()) this.publishing.set(null);
  }

  confirmPublish(): void {
    const v = this.publishing();
    if (!v || this.publishBusy()) return;
    this.publishBusy.set(true);
    this.publishError.set(null);
    this.api
      .publish(v.version)
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: () => {
          this.publishBusy.set(false);
          this.publishing.set(null);
          this.toastr.success(this.translate.instant('d3.ride.driverTerms.publish.done', { v: v.version }));
          this.load();
        },
        error: (err) => {
          this.publishBusy.set(false);
          const e = parseRideDriverTermsError(err);
          this.publishError.set(rideDriverTermsErrorText(this.translate, e));
          // Someone else published it (or a newer one) meanwhile: the list shows how things are now.
          if (e.target === 'published' || e.target === 'outdated' || e.target === 'notFound') this.load();
        },
      });
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  state(v: RideDriverTermsSummary): 'current' | 'previous' | 'draft' {
    return termsState(v, this.currentVersion());
  }

  date(utc: string | null): string {
    return termsDate(this.translate, utc);
  }

  time(utc: string | null): string {
    return termsTime(this.translate, utc);
  }

  percent(part: number, whole: number): number {
    return termsPercent(part, whole);
  }
}

import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed } from '@angular/core/rxjs-interop';
import { Router } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { hasPermission } from 'src/app/guards/page-access';
import { LoginService } from '../../../../services/login/login.service';
import { RIDE_RIDER_TERMS_WRITE_PERMISSION, RideRiderTermsSummary } from '../../interfaces/ride-rider-terms.model';
import { RideRiderTermsApi } from '../../services/ride-rider-terms.service';
import {
  RideRiderTermsPageStatus, parseRideRiderTermsError, rideRiderTermsErrorText, riderTermsPageStatus,
} from '../../utils/ride-rider-terms-errors';
import {
  currentTermsVersion, draftTermsVersion, riderTermsBaseUrl, termsDate, termsState, termsTime, termsTitle,
} from './ride-rider-terms-format';
import { RideRiderTermsPublishDialogComponent } from './publish/ride-rider-terms-publish-dialog.component';

/**
 * TAS-3815: the rider terms of use (route /d3/ride/rider-terms, sidebar key ride-rider-terms after
 * the trips). Everything here comes from the versions list alone (GET rider-terms, no other call):
 * three counts on top (the version in force and since when, how many accepted it, the draft being
 * written), then every version once, newest first, with its state and its actions at the row's end
 * (view the text, acceptances; for the draft, edit and publish).
 *
 * RideTrips.Manage: a new draft (only while none is being written, so one draft at a time), edit
 * the draft, publish it after the confirmation dialog.
 */
@Component({
  selector: 'app-ride-rider-terms',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, RideRiderTermsPublishDialogComponent],
  templateUrl: './ride-rider-terms.component.html',
  styleUrls: ['../safety/ride-safety.component.scss', '../driver-terms/ride-driver-terms.component.scss', './ride-rider-terms.component.scss'],
})
export class RideRiderTermsComponent implements OnInit {
  private api = inject(RideRiderTermsApi);
  private login = inject(LoginService);
  private router = inject(Router);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  readonly status = signal<RideRiderTermsPageStatus>('loading');
  readonly versions = signal<RideRiderTermsSummary[]>([]);

  readonly canWrite = computed(() => hasPermission(this.login.permissions(), RIDE_RIDER_TERMS_WRITE_PERMISSION));
  readonly currentVersion = computed(() => currentTermsVersion(this.versions()));
  readonly current = computed(() => this.versions().find((v) => v.version === this.currentVersion()) ?? null);
  readonly draft = computed(() => draftTermsVersion(this.versions()));

  // ── Publish ─────────────────────────────────────────────────────────────────
  readonly publishing = signal<RideRiderTermsSummary | null>(null);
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
        },
        error: (err) => this.status.set(riderTermsPageStatus(parseRideRiderTermsError(err))),
      });
  }

  // ── Navigation ──────────────────────────────────────────────────────────────

  open(v: RideRiderTermsSummary): void {
    this.go(String(v.version));
  }

  openAcceptances(v: RideRiderTermsSummary, event?: Event): void {
    event?.stopPropagation();
    this.go(`${v.version}/acceptances`);
  }

  edit(v: RideRiderTermsSummary, event?: Event): void {
    event?.stopPropagation();
    this.go(String(v.version));
  }

  newDraft(): void {
    const d = this.draft();
    this.go(d ? String(d.version) : 'new');
  }

  onRowKey(event: KeyboardEvent, v: RideRiderTermsSummary): void {
    if (event.target !== event.currentTarget) return;
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      this.open(v);
    }
  }

  private go(rest: string): void {
    this.router.navigateByUrl(`${riderTermsBaseUrl(this.router.url)}/${rest}`);
  }

  // ── Publish ─────────────────────────────────────────────────────────────────

  askPublish(v: RideRiderTermsSummary, event?: Event): void {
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
          this.toastr.success(this.translate.instant('d3.ride.riderTerms.publish.done', { v: v.version }));
          this.load();
        },
        error: (err) => {
          this.publishBusy.set(false);
          const e = parseRideRiderTermsError(err);
          this.publishError.set(rideRiderTermsErrorText(this.translate, e));
          // Someone else published it (or a newer one) meanwhile: the list shows how things are now.
          if (e.target === 'published' || e.target === 'outdated' || e.target === 'notFound') this.load();
        },
      });
  }

  // ── View helpers ────────────────────────────────────────────────────────────

  state(v: RideRiderTermsSummary): 'current' | 'previous' | 'draft' {
    return termsState(v, this.currentVersion());
  }

  /** The title in the page's language (the other one shows under it). */
  title(v: { titleAr: string; titleEn: string }): string {
    return termsTitle(this.translate, v);
  }

  /** The title in the other language, or '' when it is the same / empty. */
  otherTitle(v: { titleAr: string; titleEn: string }): string {
    const other = (this.translate.currentLang === 'en' ? v.titleAr : v.titleEn)?.trim() ?? '';
    return other && other !== this.title(v) ? other : '';
  }

  date(utc: string | null): string {
    return termsDate(this.translate, utc);
  }

  time(utc: string | null): string {
    return termsTime(this.translate, utc);
  }
}

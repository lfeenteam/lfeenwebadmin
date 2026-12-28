import { Component, DestroyRef, HostListener, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { A11yModule } from '@angular/cdk/a11y';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { map } from 'rxjs/operators';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';
import { RideDocumentExpiry, RideExpiringDocument, RideExpiryBucket, RideExpiryDocType } from '../../interfaces/ride-admin-screens.model';
import {
  RIDE_ADMIN_SCREENS_LOCAL_DATA, RideAdminScreensApi, RideScreenOption, daysUntil, expiryBucket,
} from '../../services/ride-admin-screens.service';
import { fmtDateTime, fmtDay, fmtNumber } from '../../utils/ride-admin-screens-format';

type Status = 'loading' | 'ready' | 'error';

const BUCKETS: RideExpiryBucket[] = ['expired', 'within7', 'within30'];
const DOC_TYPES: RideExpiryDocType[] = ['driving_license', 'vehicle_registration', 'vehicle_insurance', 'national_id'];

/**
 * TAS-3674 (A-012) «انتهاء الوثائق»: captains' documents that expired or expire within 30 days, per
 * bucket, with search, city and document filters, and a renewal reminder per row or for the whole
 * filtered list (that one asks first). An expired document stops new requests only; a trip under
 * way is not cut.
 */
@Component({
  selector: 'app-ride-document-expiry',
  standalone: true,
  imports: [A11yModule, TranslateModule, TablerIconsModule],
  templateUrl: './ride-document-expiry.component.html',
  styleUrls: ['../safety/ride-safety.component.scss', './ride-document-expiry.component.scss'],
})
export class RideDocumentExpiryComponent implements OnInit {
  private api = inject(RideAdminScreensApi);
  private translate = inject(TranslateService);
  private toastr = inject(ToastrService);
  private destroyRef = inject(DestroyRef);

  private readonly lang = toSignal(this.translate.onLangChange.pipe(map((e) => e.lang)), { initialValue: this.translate.currentLang });

  readonly localData = RIDE_ADMIN_SCREENS_LOCAL_DATA;
  readonly buckets = BUCKETS;
  readonly docTypes = DOC_TYPES;

  readonly status = signal<Status>('loading');
  readonly data = signal<RideDocumentExpiry | null>(null);
  readonly zones = signal<RideScreenOption[]>([]);
  readonly bucket = signal<RideExpiryBucket>('expired');
  readonly query = signal('');
  readonly zone = signal('');
  readonly docType = signal<RideExpiryDocType | ''>('');
  /** A row id being reminded, or 'all'. */
  readonly sending = signal<string | null>(null);
  readonly confirmAll = signal(false);

  readonly kpis = computed(() => {
    const c = this.data()?.counts;
    if (!c) return [];
    return [
      { key: 'expired', icon: 'alert-triangle', n: c.expired, tone: c.expired ? 'is-danger' : '', bucket: 'expired' as RideExpiryBucket | null },
      { key: 'within7', icon: 'clock', n: c.within7, tone: c.within7 ? 'is-warn' : '', bucket: 'within7' as RideExpiryBucket | null },
      { key: 'within30', icon: 'clock', n: c.within30, tone: '', bucket: 'within30' as RideExpiryBucket | null },
      { key: 'renewalsPending', icon: 'refresh', n: c.renewalsPending, tone: '', bucket: null },
    ];
  });

  readonly rows = computed(() => {
    const q = this.query().trim().toLowerCase();
    const z = this.zone();
    const t = this.docType();
    return (this.data()?.items ?? [])
      .filter((d) => expiryBucket(d.expiresOn) === this.bucket())
      .filter((d) => (!z || d.zoneCode === z) && (!t || d.docType === t))
      .filter((d) => !q || d.driverName.toLowerCase().includes(q) || d.driverId.toLowerCase().includes(q))
      .sort((a, b) => a.expiresOn.localeCompare(b.expiresOn));
  });

  readonly hasFilters = computed(() => !!this.query().trim() || !!this.zone() || !!this.docType());

  ngOnInit(): void {
    this.load();
    this.api.zones().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((z) => this.zones.set(z));
  }

  load(): void {
    this.status.set('loading');
    this.api.documentExpiry().pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: (d) => { this.data.set(d); this.status.set('ready'); },
      error: () => this.status.set('error'),
    });
  }

  setBucket(b: RideExpiryBucket): void {
    this.bucket.set(b);
  }

  onTabKey(e: KeyboardEvent): void {
    const i = BUCKETS.indexOf(this.bucket());
    const rtl = this.lang() !== 'en';
    const step = e.key === 'ArrowLeft' ? (rtl ? 1 : -1) : e.key === 'ArrowRight' ? (rtl ? -1 : 1) : 0;
    if (!step) return;
    e.preventDefault();
    const next = BUCKETS[(i + step + BUCKETS.length) % BUCKETS.length];
    this.setBucket(next);
    queueMicrotask(() => (document.querySelector(`[data-bucket="${next}"]`) as HTMLElement | null)?.focus());
  }

  clearFilters(): void {
    this.query.set('');
    this.zone.set('');
    this.docType.set('');
  }

  remindOne(d: RideExpiringDocument): void {
    if (this.sending()) return;
    this.send(d.id, [d.id], this.t('d3.ride.screens.expiry.toast.one', { name: d.driverName }));
  }

  askRemindAll(): void {
    if (!this.rows().length || this.sending()) return;
    this.confirmAll.set(true);
  }

  remindAll(): void {
    this.confirmAll.set(false);
    const ids = this.rows().map((d) => d.id);
    this.send('all', ids, this.plural('toast.all', ids.length));
  }

  @HostListener('document:keydown.escape')
  onEscape(): void {
    this.confirmAll.set(false);
  }

  private send(key: string, ids: string[], done: string): void {
    this.sending.set(key);
    this.api.remind(ids).pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
      next: () => {
        this.sending.set(null);
        const now = new Date().toISOString();
        this.data.update((d) => (d ? { ...d, items: d.items.map((x) => (ids.includes(x.id) ? { ...x, lastReminderAtUtc: now } : x)) } : d));
        this.toastr.success(done);
      },
      error: () => {
        this.sending.set(null);
        this.toastr.error(this.t('d3.ride.screens.expiry.toast.failed'));
      },
    });
  }

  // ── View helpers ───────────────────────────────────────────────────────────

  count(n: number): string {
    return fmtNumber(this.lang(), n);
  }

  day(iso: string): string {
    return fmtDay(iso);
  }

  /** «منذ 3 أيام» / «خلال يومين» / «اليوم». */
  relative(iso: string): string {
    const d = daysUntil(iso);
    if (d === 0) return this.t('d3.ride.screens.expiry.today');
    return d < 0 ? this.plural('daysAgo', -d) : this.plural('inDays', d);
  }

  reminded(utc: string | null): string {
    if (!utc) return this.t('d3.ride.screens.expiry.never');
    const days = Math.floor((Date.now() - Date.parse(utc)) / 86_400_000);
    if (days <= 0) return this.t('d3.ride.screens.expiry.today');
    if (days === 1) return this.t('d3.ride.screens.expiry.yesterday');
    return this.plural('daysAgo', days);
  }

  /** A counted text under d3.ride.screens.expiry in its plural form (BUG-5191's way). */
  plural(key: string, n: number): string {
    this.lang();
    return translatePlural(this.translate, 'd3.ride.screens.expiry.' + key, n);
  }

  remindedTitle(utc: string | null): string {
    return fmtDateTime(this.lang(), utc);
  }

  zoneName(code: string): string {
    const z = this.zones().find((x) => x.code === code);
    if (!z) return code;
    return this.lang() === 'en' ? z.nameEn : z.nameAr;
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}

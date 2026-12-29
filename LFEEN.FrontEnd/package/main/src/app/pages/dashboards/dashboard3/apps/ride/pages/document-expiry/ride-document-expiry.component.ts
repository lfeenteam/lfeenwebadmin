import { Component, DestroyRef, OnInit, computed, inject, signal } from '@angular/core';
import { takeUntilDestroyed, toSignal } from '@angular/core/rxjs-interop';
import { MatMenuModule } from '@angular/material/menu';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { Subscription, forkJoin } from 'rxjs';
import { map } from 'rxjs/operators';
import { translatePlural } from 'src/app/pipes/app-plural.pipe';
import {
  RIDE_EXPIRY_DOC_TYPES, RIDE_EXPIRY_WINDOW_DAYS, RideExpiringDocument, RideExpiryBucket, RideExpiryDocType, RideExpiryPage,
} from '../../interfaces/ride-admin-screens.model';
import { RidePricingOption } from '../../interfaces/ride-pricing.model';
import { RideDocumentExpiryApi } from '../../services/ride-document-expiry.service';
import { fmtDay, fmtNumber } from '../../utils/ride-admin-screens-format';

type Status = 'loading' | 'ready' | 'error';

const BUCKETS: RideExpiryBucket[] = ['expired', 'within7', 'within30'];
const PAGE_SIZE = 20;

/** Each tab's total (its whole window) and the KPI figures, for the filters in force. */
interface ExpiryCounts {
  tabs: Record<RideExpiryBucket, number>;
  expired: number;
  soon7: number;
  soon30: number;
}

/**
 * TAS-3674 / TAS-3728 (A-012) «انتهاء الوثائق»: the captains' tracked documents that expired or expire
 * within 7 / 30 days, read from api/admin/ride/document-expiry. A tab is a window (withinDays 0 / 7 / 30,
 * the expired ones included, the API's own rule); the type and city filters and the paging run on the
 * server. Each row says whether a renewal waits for review and whether the captain is online now.
 * Read only: the API sends no reminders from here (the server reminds at 30 and 7 days, TAS-3479).
 */
@Component({
  selector: 'app-ride-document-expiry',
  standalone: true,
  imports: [TranslateModule, TablerIconsModule, MatMenuModule],
  templateUrl: './ride-document-expiry.component.html',
  styleUrls: ['../safety/ride-safety.component.scss', './ride-document-expiry.component.scss'],
})
export class RideDocumentExpiryComponent implements OnInit {
  private api = inject(RideDocumentExpiryApi);
  private translate = inject(TranslateService);
  private destroyRef = inject(DestroyRef);

  private readonly lang = toSignal(this.translate.onLangChange.pipe(map((e) => e.lang)), { initialValue: this.translate.currentLang });

  readonly buckets = BUCKETS;
  readonly docTypes = RIDE_EXPIRY_DOC_TYPES;

  readonly status = signal<Status>('loading');
  readonly page = signal<RideExpiryPage | null>(null);
  readonly counts = signal<ExpiryCounts | null>(null);
  readonly zones = signal<RidePricingOption[]>([]);
  readonly bucket = signal<RideExpiryBucket>('expired');
  readonly zone = signal('');
  readonly docType = signal<RideExpiryDocType | ''>('');
  readonly pageNumber = signal(1);

  private listSub?: Subscription;
  private countsSub?: Subscription;

  readonly kpis = computed(() => {
    const c = this.counts();
    if (!c) return [];
    return [
      // The icon's colour says what the tile counts (expired / soon / still valid), even at 0; the card
      // itself is marked only when it counts something.
      { key: 'expired', icon: 'alert-triangle', iconTone: 'danger', n: c.expired, tone: c.expired ? 'is-danger' : '', bucket: 'expired' as RideExpiryBucket },
      { key: 'within7', icon: 'clock', iconTone: 'warn', n: c.soon7, tone: c.soon7 ? 'is-warn' : '', bucket: 'within7' as RideExpiryBucket },
      { key: 'within30', icon: 'calendar', iconTone: 'ok', n: c.soon30, tone: '', bucket: 'within30' as RideExpiryBucket },
    ];
  });

  readonly rows = computed(() => this.page()?.items ?? []);
  readonly hasFilters = computed(() => !!this.zone() || !!this.docType());
  readonly totalPages = computed(() => Math.max(1, this.page()?.totalPages ?? 1));

  ngOnInit(): void {
    this.load();
    this.api.zones().pipe(takeUntilDestroyed(this.destroyRef)).subscribe((z) => this.zones.set(z));
  }

  /** Reloads the counts and the list (the filters changed, or a retry). */
  load(): void {
    this.loadCounts();
    this.loadList();
  }

  setBucket(b: RideExpiryBucket): void {
    if (this.bucket() === b && this.status() === 'ready') return;
    this.bucket.set(b);
    this.pageNumber.set(1);
    this.loadList();
  }

  setZone(code: string): void {
    this.zone.set(code);
    this.pageNumber.set(1);
    this.load();
  }

  setDocType(type: string): void {
    this.docType.set((RIDE_EXPIRY_DOC_TYPES as readonly string[]).includes(type) ? (type as RideExpiryDocType) : '');
    this.pageNumber.set(1);
    this.load();
  }

  clearFilters(): void {
    this.zone.set('');
    this.docType.set('');
    this.pageNumber.set(1);
    this.load();
  }

  goToPage(n: number): void {
    const next = Math.min(Math.max(1, n), this.totalPages());
    if (next === this.pageNumber()) return;
    this.pageNumber.set(next);
    this.loadList();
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

  private filters(): { type: RideExpiryDocType | null; city: string | null } {
    return { type: this.docType() || null, city: this.zone() || null };
  }

  private loadList(): void {
    this.listSub?.unsubscribe();
    this.status.set('loading');
    this.listSub = this.api
      .list({ withinDays: RIDE_EXPIRY_WINDOW_DAYS[this.bucket()], ...this.filters(), pageNumber: this.pageNumber(), pageSize: PAGE_SIZE })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (p) => { this.page.set(p); this.status.set('ready'); },
        error: () => this.status.set('error'),
      });
  }

  /** One small request per window (pageSize 1): the API counts the whole window, not the page. */
  private loadCounts(): void {
    this.countsSub?.unsubscribe();
    const f = this.filters();
    const total = (b: RideExpiryBucket) => this.api.list({ withinDays: RIDE_EXPIRY_WINDOW_DAYS[b], ...f, pageNumber: 1, pageSize: 1 });
    this.countsSub = forkJoin({ expired: total('expired'), within7: total('within7'), within30: total('within30') })
      .pipe(takeUntilDestroyed(this.destroyRef))
      .subscribe({
        next: (w) => this.counts.set({
          tabs: { expired: w.expired.totalCount, within7: w.within7.totalCount, within30: w.within30.totalCount },
          expired: w.within30.expiredCount,
          soon7: w.within7.expiringSoonCount,
          soon30: w.within30.expiringSoonCount,
        }),
        // The list shows its own error; the tiles and tab counts just stay hidden.
        error: () => this.counts.set(null),
      });
  }

  // ── View helpers ───────────────────────────────────────────────────────────

  count(n: number): string {
    return fmtNumber(this.lang(), n);
  }

  day(iso: string): string {
    return fmtDay(iso);
  }

  /** «انتهت منذ 3 أيام» / «تنتهي اليوم» / «بعد يومين». */
  relative(d: RideExpiringDocument): string {
    if (d.daysLeft === 0) return this.t('d3.ride.screens.expiry.today');
    return d.daysLeft < 0 ? this.plural('daysAgo', -d.daysLeft) : this.plural('inDays', d.daysLeft);
  }

  driverName(d: RideExpiringDocument): string {
    const name = this.lang() === 'en' ? d.driverNameEn ?? d.driverNameAr : d.driverNameAr ?? d.driverNameEn;
    return name ?? this.t('d3.ride.screens.expiry.unnamed');
  }

  docLabel(key: string): string {
    return (RIDE_EXPIRY_DOC_TYPES as readonly string[]).includes(key) ? this.t('d3.ride.screens.expiry.doc.' + key) : key;
  }

  /** A counted text under d3.ride.screens.expiry in its plural form (BUG-5191's way). */
  plural(key: string, n: number): string {
    this.lang();
    return translatePlural(this.translate, 'd3.ride.screens.expiry.' + key, n);
  }

  zoneName(code: string | null): string {
    if (!code) return '';
    const z = this.zones().find((x) => x.code === code);
    if (!z) return code;
    return (this.lang() === 'en' ? z.nameEn ?? z.nameAr : z.nameAr ?? z.nameEn) ?? code;
  }

  private t(key: string, params?: Record<string, unknown>): string {
    return this.translate.instant(key, params);
  }
}

import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Params } from '@angular/router';
import { Observable, defer, of, throwError, timer } from 'rxjs';
import { map, mergeMap } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import {
  RIDE_REASON_MAX, RideDriverDetail, RideDriverDocument, RideDriverFilter, RideDriverPage,
  RideDriverVehicle, RideDriversQuery, RideDriversServiceStatus,
} from '../interfaces/ride-drivers.model';
import { RideVehicleCategory } from '../interfaces/ride-zones.model';
import { toDriverDetail, toDriverPage, toServiceStatus, toVehicleCategories, vehicleLabel } from '../utils/ride-drivers-normalize';

/**
 * TAS-3518: true = the captains pages work on local sample data with no request to the admin
 * API (for a demo or when the relay is down). The relay api/admin/ride/drivers is live, so this
 * stays false. The local source follows the same rules and error codes as Ride.
 */
export const RIDE_DRIVERS_LOCAL_DATA = false;

/** What the captains pages need, from the relay or from local data. */
export abstract class RideDriversApi {
  abstract status(): Observable<RideDriversServiceStatus>;
  abstract list(query: RideDriversQuery): Observable<RideDriverPage>;
  abstract get(driverId: string): Observable<RideDriverDetail>;
  abstract documentFile(driverId: string, type: string): Observable<Blob>;
  abstract renewalFile(driverId: string, type: string): Observable<Blob>;
  /** TAS-3536: the platform's vehicle categories (the review offers the active ones). */
  abstract vehicleCategories(): Observable<RideVehicleCategory[]>;
  /** TAS-3536: chooses the car's category; recorded as set_vehicle_category in the decisions. */
  abstract setVehicleCategory(driverId: string, categoryKey: string): Observable<unknown>;
  /** A category sent with the approval is set first (two decisions: the category, then the approval). */
  abstract approve(driverId: string, categoryKey?: string | null): Observable<unknown>;
  abstract reject(driverId: string, reason: string): Observable<unknown>;
  abstract rejectDocument(driverId: string, type: string, reason: string): Observable<unknown>;
  abstract approveRenewal(driverId: string, type: string): Observable<unknown>;
  abstract rejectRenewal(driverId: string, type: string, reason: string): Observable<unknown>;
  abstract suspend(driverId: string, reason: string): Observable<unknown>;
  abstract reinstate(driverId: string): Observable<unknown>;
}

/** The admin API relay (the task's table). Decisions are sent once; ids and types are URL-encoded. */
@Injectable()
export class RideDriversHttpService extends RideDriversApi {
  private http = inject(HttpClient);
  private base = `${environment.apiBaseUrl}/api/admin/ride/drivers`;

  private driver(id: string): string {
    return `${this.base}/${encodeURIComponent(id)}`;
  }

  private doc(id: string, type: string): string {
    return `${this.driver(id)}/documents/${encodeURIComponent(type)}`;
  }

  status(): Observable<RideDriversServiceStatus> {
    return this.http.get<unknown>(`${this.base}/status`).pipe(map(toServiceStatus));
  }

  list(q: RideDriversQuery): Observable<RideDriverPage> {
    let params = new HttpParams()
      .set('status', q.status)
      .set('pageNumber', String(q.pageNumber))
      .set('pageSize', String(q.pageSize));
    if (q.search.trim()) params = params.set('search', q.search.trim());
    return this.http.get<unknown>(this.base, { params }).pipe(map((raw) => toDriverPage(raw, q.pageNumber, q.pageSize)));
  }

  get(driverId: string): Observable<RideDriverDetail> {
    return this.http.get<unknown>(this.driver(driverId)).pipe(map((raw) => toDriverDetail(raw, driverId)));
  }

  documentFile(driverId: string, type: string): Observable<Blob> {
    return this.http.get(`${this.doc(driverId, type)}/file`, { responseType: 'blob' });
  }

  renewalFile(driverId: string, type: string): Observable<Blob> {
    return this.http.get(`${this.doc(driverId, type)}/renewal/file`, { responseType: 'blob' });
  }

  vehicleCategories(): Observable<RideVehicleCategory[]> {
    // The drivers route (RideDrivers permission), not the zones page's api/admin/ride/vehicle-categories.
    return this.http.get<unknown>(`${this.base}/vehicle-categories`).pipe(map(toVehicleCategories));
  }

  setVehicleCategory(driverId: string, categoryKey: string): Observable<unknown> {
    return this.http.put(`${this.driver(driverId)}/vehicle/category`, { categoryKey });
  }

  approve(driverId: string, categoryKey?: string | null): Observable<unknown> {
    return this.http.post(`${this.driver(driverId)}/approve`, categoryKey ? { categoryKey } : {});
  }

  reject(driverId: string, reason: string): Observable<unknown> {
    return this.http.post(`${this.driver(driverId)}/reject`, { reason });
  }

  rejectDocument(driverId: string, type: string, reason: string): Observable<unknown> {
    return this.http.post(`${this.doc(driverId, type)}/reject`, { reason });
  }

  approveRenewal(driverId: string, type: string): Observable<unknown> {
    return this.http.post(`${this.doc(driverId, type)}/renewal/approve`, {});
  }

  rejectRenewal(driverId: string, type: string, reason: string): Observable<unknown> {
    return this.http.post(`${this.doc(driverId, type)}/renewal/reject`, { reason });
  }

  suspend(driverId: string, reason: string): Observable<unknown> {
    return this.http.post(`${this.driver(driverId)}/suspend`, { reason });
  }

  reinstate(driverId: string): Observable<unknown> {
    return this.http.post(`${this.driver(driverId)}/reinstate`, {});
  }
}

/**
 * The list the admin opened a captain from, so the review page can offer the previous / next
 * request. Root-level and in memory only; empty after a reload (the arrows then hide).
 */
@Injectable({ providedIn: 'root' })
export class RideDriversQueue {
  private readonly ids = signal<string[]>([]);
  readonly filter = signal<RideDriverFilter | null>(null);
  /** The list's query params, to go back to the same tab, search and page. */
  readonly listParams = signal<Params>({});

  set(ids: string[], filter: RideDriverFilter, params: Params): void {
    this.ids.set([...ids]);
    this.filter.set(filter);
    this.listParams.set({ ...params });
  }

  /** Drops a captain that left the list (decided), so "next" skips it. */
  remove(driverId: string): void {
    this.ids.update((list) => list.filter((id) => id !== driverId));
  }

  neighbors(driverId: string): { prev: string | null; next: string | null; position: number; total: number } {
    const list = this.ids();
    const i = list.indexOf(driverId);
    if (i < 0) return { prev: null, next: list[0] ?? null, position: 0, total: list.length };
    return { prev: list[i - 1] ?? null, next: list[i + 1] ?? null, position: i + 1, total: list.length };
  }
}

// ── Local data ────────────────────────────────────────────────────────────────

const LOCAL_DELAY_MS = 300;

interface LocalDriver extends RideDriverDetail {
  atUtc: string;
}

function docOf(type: string, extra: Partial<RideDriverDocument> = {}): RideDriverDocument {
  const isPhoto = type !== 'driving_license' && !['vehicle_insurance', 'vehicle_registration', 'vehicle_inspection'].includes(type);
  return {
    type,
    number: type === 'driving_license' ? '1012345678' : null,
    expiresOn: isPhoto ? null : '2028-11-18',
    isExpired: false,
    contentType: isPhoto ? 'image/jpeg' : 'application/pdf',
    sizeBytes: 240_000,
    uploadedAtUtc: '2026-12-14T07:10:00Z',
    isRejected: false,
    rejectionReason: null,
    rejectedAtUtc: null,
    expiresInDays: isPhoto ? null : 700,
    expiresSoon: false,
    renewal: null,
    ...extra,
  };
}

/** TAS-3536: the same categories as the zones page's sample data (luxury is switched off). */
const LOCAL_CATEGORIES: RideVehicleCategory[] = [
  { key: 'economy', nameAr: 'اقتصادي', nameEn: 'Economy', seats: 4, sortOrder: 1, isActive: true, updatedAtUtc: '2026-12-16T09:30:00Z' },
  { key: 'comfort', nameAr: 'كومفورت', nameEn: 'Comfort', seats: 4, sortOrder: 2, isActive: true, updatedAtUtc: '2026-12-16T09:32:00Z' },
  { key: 'family_xl', nameAr: 'عائلي XL', nameEn: 'Family XL', seats: 6, sortOrder: 3, isActive: true, updatedAtUtc: '2026-12-15T12:00:00Z' },
  { key: 'luxury', nameAr: 'فاخر', nameEn: 'Luxury', seats: 4, sortOrder: 4, isActive: false, updatedAtUtc: '2026-12-12T14:45:00Z' },
];

/** Each sample captain's category; سارة (d-1002) has none yet, to show the review choosing one. */
const LOCAL_CATEGORY_OF: Record<string, string | null> = {
  'd-1001': 'economy', 'd-1002': null, 'd-1003': 'economy', 'd-1004': 'comfort',
  'd-1005': 'family_xl', 'd-1006': 'economy', 'd-1007': 'comfort', 'd-1008': 'economy',
};

function categoryFields(key: string | null): Pick<RideDriverVehicle, 'categoryKey' | 'categoryNameAr' | 'categoryNameEn'> {
  const c = LOCAL_CATEGORIES.find((x) => x.key === key);
  return { categoryKey: c?.key ?? null, categoryNameAr: c?.nameAr ?? null, categoryNameEn: c?.nameEn ?? null };
}

const ALL_TYPES = [
  'driving_license', 'personal_photo', 'vehicle_insurance', 'vehicle_registration', 'vehicle_inspection',
  'vehicle_front', 'vehicle_side', 'vehicle_back', 'vehicle_interior',
];

function sample(id: string, name: string, statusKey: string, plate: string, make: string, model: string, year: number,
  atUtc: string, docs: Partial<Record<string, Partial<RideDriverDocument>>> = {}): LocalDriver {
  return {
    driverId: id,
    name,
    isVerified: true,
    statusKey,
    nextStep: null,
    atUtc,
    steps: ['identity', 'driving_license', 'personal_photo', 'vehicle', ...ALL_TYPES.slice(2)].map((key) => ({ key, done: true, problem: null })),
    documents: ALL_TYPES.map((t) => docOf(t, docs[t] ?? {})),
    vehicle: { plateNumber: plate, make, model, color: 'أبيض', year, ...categoryFields(LOCAL_CATEGORY_OF[id] ?? null) },
    decisions: [],
  };
}

function seed(): LocalDriver[] {
  return [
    sample('d-1001', 'محمد عبدالله القحطاني', 'pending_review', 'أ ب ج 1234', 'تويوتا', 'كامري', 2022, '2026-12-20T08:00:00Z', {
      vehicle_insurance: { expiresOn: '2027-01-02', expiresInDays: 12, expiresSoon: true, renewal: { status: 'pending', expiresOn: '2028-01-02', rejectionReason: null } },
    }),
    sample('d-1002', 'سارة الدوسري', 'pending_review', 'ر س ل 7781', 'هيونداي', 'أكسنت', 2023, '2026-12-20T12:00:00Z'),
    sample('d-1003', 'فهد العنزي', 'pending_review', 'د ه و 4410', 'كيا', 'سبورتاج', 2021, '2026-12-20T15:00:00Z', {
      driving_license: { isExpired: true, expiresOn: '2026-12-18', expiresInDays: -3 },
    }),
    sample('d-1004', 'خالد المطيري', 'rejected', 'ق ر س 5521', 'تويوتا', 'يارس', 2021, '2026-12-19T10:00:00Z', {
      vehicle_side: { isRejected: true, rejectionReason: 'الصورة غير واضحة، يُرجى إعادة التصوير.', rejectedAtUtc: '2026-12-19T10:00:00Z' },
    }),
    sample('d-1005', 'ماجد الحربي', 'approved', 'ح ط ي 6602', 'هيونداي', 'إلنترا', 2022, '2026-12-21T06:00:00Z', {
      driving_license: { renewal: { status: 'pending', expiresOn: '2031-05-30', rejectionReason: null } },
    }),
    sample('d-1006', 'خالد العتيبي', 'approved', 'ك ل م 8814', 'نيسان', 'صني', 2020, '2026-03-14T10:05:00Z'),
    sample('d-1007', 'عمر الدوسري', 'suspended', 'س ش ص 3021', 'هوندا', 'سيفيك', 2021, '2026-12-18T09:00:00Z'),
    sample('d-1008', 'وليد السبيعي', 'closed', 'ع غ ف 1102', 'كيا', 'K5', 2022, '2026-12-05T09:00:00Z'),
    { ...sample('d-1009', 'ليلى المطيري', 'onboarding', '', '', '', 0, '2026-12-20T09:00:00Z'), vehicle: null, documents: [docOf('driving_license')],
      steps: [{ key: 'identity', done: true, problem: null }, { key: 'driving_license', done: true, problem: null }, { key: 'personal_photo', done: false, problem: 'missing' }, { key: 'vehicle', done: false, problem: 'missing' }] },
  ];
}

/**
 * A real one-page PDF (A4, the document type as its text) for the local source, so the browser's
 * viewer opens it instead of an error page. ASCII only, so string length = byte offset.
 */
function samplePdf(title: string): string {
  const text = `Lfeen Ride sample: ${title}`.replace(/[()\\]/g, '');
  const stream = `BT /F1 20 Tf 60 760 Td (${text}) Tj ET`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>',
    `<< /Length ${stream.length} >>\nstream\n${stream}\nendstream`,
    '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  ];
  let out = '%PDF-1.4\n';
  const offsets: number[] = [];
  objects.forEach((body, i) => {
    offsets.push(out.length);
    out += `${i + 1} 0 obj\n${body}\nendobj\n`;
  });
  const xref = out.length;
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  out += offsets.map((o) => `${String(o).padStart(10, '0')} 00000 n \n`).join('');
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return out;
}

const fail = (status: number, errorCode: string, message: string) =>
  new HttpErrorResponse({ status, error: { success: false, errorCode, message } });

const TRANSITION = 'لا يمكن تنفيذ هذا الإجراء في الحالة الحالية للكابتن.';

function checkReason(reason: string): void {
  const text = (reason ?? '').trim();
  if (!text) throw fail(400, 'DRIVER_PROFILE_REASON_REQUIRED', 'السبب مطلوب.');
  if (text.length > RIDE_REASON_MAX) throw fail(400, 'DRIVER_PROFILE_REASON_TOO_LONG', 'السبب أطول من 500 حرف.');
}

/** In-memory stand-in for the relay (RIDE_DRIVERS_LOCAL_DATA, and the unit tests). */
@Injectable()
export class RideDriversLocalService extends RideDriversApi {
  private drivers: LocalDriver[] = seed();
  private categories: RideVehicleCategory[] = LOCAL_CATEGORIES.map((c) => ({ ...c }));

  status(): Observable<RideDriversServiceStatus> {
    return this.reply(() => ({ enabled: true }));
  }

  list(q: RideDriversQuery): Observable<RideDriverPage> {
    return this.reply(() => {
      const term = q.search.trim().toLowerCase();
      const matches = this.drivers
        .filter((d) =>
          q.status === 'all' ? true
          : q.status === 'renewal_pending' ? d.documents.some((x) => x.renewal?.status === 'pending')
          : d.statusKey === q.status)
        .filter((d) => !term || d.name.toLowerCase().includes(term) || (d.vehicle?.plateNumber ?? '').toLowerCase().includes(term))
        .sort((a, b) => a.atUtc.localeCompare(b.atUtc));
      const start = (q.pageNumber - 1) * q.pageSize;
      return {
        items: matches.slice(start, start + q.pageSize).map((d) => ({
          driverId: d.driverId,
          name: d.name,
          statusKey: d.statusKey,
          plateNumber: d.vehicle?.plateNumber || null,
          vehicleLabel: vehicleLabel(d.vehicle),
          atUtc: d.atUtc,
          renewalPending: d.documents.some((x) => x.renewal?.status === 'pending'),
        })),
        totalCount: matches.length,
        pageNumber: q.pageNumber,
        pageSize: q.pageSize,
      };
    });
  }

  get(driverId: string): Observable<RideDriverDetail> {
    return this.reply(() => this.copy(this.find(driverId)));
  }

  documentFile(driverId: string, type: string): Observable<Blob> {
    return this.reply(() => this.file(this.findDoc(this.find(driverId), type)));
  }

  renewalFile(driverId: string, type: string): Observable<Blob> {
    return this.reply(() => {
      const doc = this.findDoc(this.find(driverId), type);
      if (doc.renewal?.status !== 'pending') throw fail(404, 'DRIVER_DOCUMENT_NOT_FOUND', 'لا يوجد ملف تجديد.');
      return this.file(doc);
    });
  }

  vehicleCategories(): Observable<RideVehicleCategory[]> {
    return this.reply(() => this.categories.map((c) => ({ ...c })));
  }

  setVehicleCategory(driverId: string, categoryKey: string): Observable<unknown> {
    return this.reply(() => {
      const d = this.find(driverId);
      const category = this.activeCategory(categoryKey);
      this.applyCategory(d, category);
      return null;
    });
  }

  approve(driverId: string, categoryKey?: string | null): Observable<unknown> {
    return this.reply(() => {
      const d = this.find(driverId);
      if (d.statusKey !== 'pending_review') throw fail(409, 'DRIVER_PROFILE_INVALID_TRANSITION', TRANSITION);
      if (d.documents.some((x) => x.isExpired)) {
        throw fail(409, 'DRIVER_REGISTRATION_INCOMPLETE', 'انتهت صلاحية مستند أثناء الانتظار؛ لا يمكن الاعتماد.');
      }
      // Everything is checked before anything changes.
      const category = categoryKey ? this.activeCategory(categoryKey) : null;
      if (category && !d.vehicle) throw fail(404, 'DRIVER_VEHICLE_NOT_FOUND', 'لم يُضِف الكابتن مركبة بعد.');
      // The rule only applies while at least one category is active on the platform.
      if (!category && !d.vehicle?.categoryKey && this.categories.some((c) => c.isActive)) {
        throw fail(409, 'DRIVER_VEHICLE_CATEGORY_REQUIRED', 'حدّد فئة المركبة قبل اعتماد الكابتن.');
      }
      if (category) this.applyCategory(d, category);
      this.decide(d, 'approve', 'approved');
      return null;
    });
  }

  /** For the tests: switch a category off, as the zones page does. */
  stopCategory(key: string): void {
    this.categories = this.categories.map((c) => (c.key === key ? { ...c, isActive: false } : c));
  }

  private activeCategory(key: string): RideVehicleCategory {
    const category = this.categories.find((c) => c.key === (key ?? '').trim() && c.isActive);
    if (!category) throw fail(400, 'CATEGORY_NOT_AVAILABLE', 'هذه الفئة غير متاحة؛ اختر فئة مفعّلة.');
    return category;
  }

  /** Sets the category and records it; choosing the same one again changes nothing. */
  private applyCategory(d: LocalDriver, category: RideVehicleCategory): void {
    if (!d.vehicle) throw fail(404, 'DRIVER_VEHICLE_NOT_FOUND', 'لم يُضِف الكابتن مركبة بعد.');
    if (d.vehicle.categoryKey === category.key) return;
    d.vehicle = { ...d.vehicle, ...categoryFields(category.key) };
    this.decide(d, 'set_vehicle_category', d.statusKey, null, null, category.key);
  }

  reject(driverId: string, reason: string): Observable<unknown> {
    return this.reply(() => {
      checkReason(reason);
      const d = this.find(driverId);
      if (d.statusKey !== 'pending_review') throw fail(409, 'DRIVER_PROFILE_INVALID_TRANSITION', TRANSITION);
      this.decide(d, 'reject', 'rejected', reason.trim());
      return null;
    });
  }

  rejectDocument(driverId: string, type: string, reason: string): Observable<unknown> {
    return this.reply(() => {
      checkReason(reason);
      if (type === 'identity' || type === 'national_id') throw fail(400, 'DRIVER_IDENTITY_BY_NAFATH', 'الهوية تُتحقق عبر نفاذ.');
      const d = this.find(driverId);
      if (d.statusKey !== 'pending_review' && d.statusKey !== 'rejected') throw fail(409, 'DRIVER_PROFILE_INVALID_TRANSITION', TRANSITION);
      const doc = this.findDoc(d, type);
      Object.assign(doc, { isRejected: true, rejectionReason: reason.trim(), rejectedAtUtc: new Date().toISOString() });
      this.decide(d, 'reject_document', 'rejected', reason.trim(), type);
      return null;
    });
  }

  approveRenewal(driverId: string, type: string): Observable<unknown> {
    return this.reply(() => {
      const d = this.find(driverId);
      const doc = this.findDoc(d, type);
      if (doc.renewal?.status !== 'pending') throw fail(409, 'DRIVER_PROFILE_INVALID_TRANSITION', TRANSITION);
      Object.assign(doc, { expiresOn: doc.renewal.expiresOn, isExpired: false, expiresSoon: false, renewal: null });
      this.decide(d, 'renewal_approved', d.statusKey, null, type);
      return null;
    });
  }

  rejectRenewal(driverId: string, type: string, reason: string): Observable<unknown> {
    return this.reply(() => {
      checkReason(reason);
      const d = this.find(driverId);
      const doc = this.findDoc(d, type);
      if (doc.renewal?.status !== 'pending') throw fail(409, 'DRIVER_PROFILE_INVALID_TRANSITION', TRANSITION);
      doc.renewal = { ...doc.renewal, status: 'rejected', rejectionReason: reason.trim() };
      this.decide(d, 'renewal_rejected', d.statusKey, reason.trim(), type);
      return null;
    });
  }

  suspend(driverId: string, reason: string): Observable<unknown> {
    return this.reply(() => {
      checkReason(reason);
      const d = this.find(driverId);
      if (d.statusKey !== 'approved') throw fail(409, 'DRIVER_PROFILE_INVALID_TRANSITION', TRANSITION);
      this.decide(d, 'suspend', 'suspended', reason.trim());
      return null;
    });
  }

  reinstate(driverId: string): Observable<unknown> {
    return this.reply(() => {
      const d = this.find(driverId);
      if (d.statusKey !== 'suspended') throw fail(409, 'DRIVER_PROFILE_INVALID_TRANSITION', TRANSITION);
      this.decide(d, 'reinstate', 'approved');
      return null;
    });
  }

  private find(id: string): LocalDriver {
    const d = this.drivers.find((x) => x.driverId === id);
    if (!d) throw fail(404, 'DRIVER_PROFILE_NOT_FOUND', 'الكابتن غير موجود.');
    return d;
  }

  private findDoc(d: LocalDriver, type: string): RideDriverDocument {
    const doc = d.documents.find((x) => x.type === type);
    if (!doc) throw fail(404, 'DRIVER_DOCUMENT_NOT_FOUND', 'المستند غير موجود.');
    return doc;
  }

  private decide(d: LocalDriver, action: string, statusAfter: string, reason: string | null = null, documentType: string | null = null,
    categoryKey: string | null = null): void {
    d.decisions = [
      { action, documentType, categoryKey, reason, reviewedBy: 'Super Admin', statusBefore: d.statusKey, statusAfter, decidedAtUtc: new Date().toISOString() },
      ...d.decisions,
    ].slice(0, 50);
    d.statusKey = statusAfter;
    d.atUtc = new Date().toISOString();
  }

  private file(doc: RideDriverDocument): Blob {
    if (doc.contentType === 'application/pdf') return new Blob([samplePdf(doc.type)], { type: 'application/pdf' });
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420"><rect width="640" height="420" fill="#e7e5e4"/>'
      + `<text x="320" y="215" font-size="28" text-anchor="middle" fill="#57534e">${doc.type}</text></svg>`;
    return new Blob([svg], { type: 'image/svg+xml' });
  }

  private copy(d: LocalDriver): RideDriverDetail {
    const { atUtc: _at, ...rest } = structuredClone(d);
    return rest;
  }

  /** Runs `work` after the delay; a thrown HttpErrorResponse becomes the observable's error. */
  private reply<T>(work: () => T): Observable<T> {
    return timer(LOCAL_DELAY_MS).pipe(
      mergeMap(() => defer(() => {
        try {
          return of(work());
        } catch (err) {
          return throwError(() => err);
        }
      }))
    );
  }
}

import { HttpClient, HttpErrorResponse, HttpParams } from '@angular/common/http';
import { Injectable, inject, signal } from '@angular/core';
import { Params } from '@angular/router';
import { Observable, defer, of, throwError, timer } from 'rxjs';
import { map, mergeMap } from 'rxjs/operators';
import { environment } from '../../../../../../../environments/environment';
import {
  RIDE_DRIVERS_SEARCH_MAX, RIDE_MAX_CARS, RIDE_REASON_MAX, RIDE_VEHICLE_FILE_TYPES, RideCarInsurance, RideDriverCar, RideDriverDetail, RideDriverDocument,
  RideDocumentsStatus, RideDriverFilter, RideDriverPage, RideDriverRenewal, RideDriverVehicle, RideDriversQuery,
  RideDriversServiceStatus, RideDriversSummary, RideVehicleChange,
} from '../interfaces/ride-drivers.model';
import { RideVehicleCategory } from '../interfaces/ride-zones.model';
import {
  toDriverDetail, toDriverPage, toDriversSummary, toServiceStatus, toVehicleCategories, vehicleLabel,
} from '../utils/ride-drivers-normalize';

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
  /** TAS-3849: the captains page's cards (drivers/summary), over every captain whatever the filters. */
  abstract summary(): Observable<RideDriversSummary>;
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
  /** TAS-3560: a file of the waiting car change (served no-store). */
  abstract vehicleChangeFile(driverId: string, type: string): Observable<Blob>;
  /**
   * TAS-3560: the car change becomes the car. A replacement needs a category while one is active
   * (409 DRIVER_VEHICLE_CATEGORY_REQUIRED); an edit keeps its category unless one is sent.
   */
  abstract approveVehicleChange(driverId: string, categoryKey?: string | null): Observable<unknown>;
  /** TAS-3560: the car stays as it is and the request's files are deleted; the reason is required (≤ 500). */
  abstract rejectVehicleChange(driverId: string, reason: string): Observable<unknown>;
  /** TAS-3565 (C-020): a photo or document of any of the captain's cars (served no-store). */
  abstract vehicleDocumentFile(driverId: string, vehicleId: string, type: string): Observable<Blob>;
  /** TAS-3565 (C-020): one car's category; recorded as set_vehicle_category with the car's id. */
  abstract setCarCategory(driverId: string, vehicleId: string, categoryKey: string): Observable<unknown>;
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
    // BUG-5261: never more than the relay's limit (it answers 400 VALIDATION_ERROR past it).
    const search = q.search.trim().slice(0, RIDE_DRIVERS_SEARCH_MAX).trim();
    if (search) params = params.set('search', search);
    // TAS-3849: sent only when chosen. The zone goes as `city` (the relay's name for the Ride zone code).
    if (q.zone) params = params.set('city', q.zone);
    if (q.category) params = params.set('category', q.category);
    if (q.documents) params = params.set('documents', q.documents);
    return this.http.get<unknown>(this.base, { params }).pipe(map((raw) => toDriverPage(raw, q.pageNumber, q.pageSize)));
  }

  summary(): Observable<RideDriversSummary> {
    return this.http.get<unknown>(`${this.base}/summary`).pipe(map(toDriversSummary));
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

  vehicleChangeFile(driverId: string, type: string): Observable<Blob> {
    return this.http.get(`${this.driver(driverId)}/vehicle-change/files/${encodeURIComponent(type)}`, { responseType: 'blob' });
  }

  approveVehicleChange(driverId: string, categoryKey?: string | null): Observable<unknown> {
    return this.http.post(`${this.driver(driverId)}/vehicle-change/approve`, categoryKey ? { categoryKey } : {});
  }

  rejectVehicleChange(driverId: string, reason: string): Observable<unknown> {
    return this.http.post(`${this.driver(driverId)}/vehicle-change/reject`, { reason });
  }

  private car(driverId: string, vehicleId: string): string {
    return `${this.driver(driverId)}/vehicles/${encodeURIComponent(vehicleId)}`;
  }

  vehicleDocumentFile(driverId: string, vehicleId: string, type: string): Observable<Blob> {
    return this.http.get(`${this.car(driverId, vehicleId)}/documents/${encodeURIComponent(type)}/file`, { responseType: 'blob' });
  }

  setCarCategory(driverId: string, vehicleId: string, categoryKey: string): Observable<unknown> {
    return this.http.put(`${this.car(driverId, vehicleId)}/category`, { categoryKey });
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
  /** Each status tab's count, learnt from list answers; kept for the session. */
  readonly counts = signal<Partial<Record<string, number>>>({});
  /** The relay answered status { enabled: true } once this session: no need to ask again. */
  serviceOk = false;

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

/** TAS-3565: a car of the captain other than the active one (the active car is `vehicle` + its documents). */
interface LocalCar {
  id: string;
  vehicle: RideDriverVehicle;
  documents: RideDriverDocument[];
}

interface LocalDriver extends RideDriverDetail {
  atUtc: string;
  /** TAS-3565: the active car's id, and the other cars (oldest first). */
  activeCarId: string;
  otherCars: LocalCar[];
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
  'd-1010': 'economy', 'd-1011': 'economy',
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
    nameEn: null,
    isVerified: true,
    statusKey,
    nextStep: null,
    canTakeTrips: statusKey === 'approved',
    statusChangedAtUtc: atUtc,
    atUtc,
    steps: ['identity', 'driving_license', 'personal_photo', 'vehicle', ...ALL_TYPES.slice(2)].map((key) => ({ key, done: true, problem: null })),
    documents: ALL_TYPES.map((t) => docOf(t, docs[t] ?? {})),
    vehicle: { plateNumber: plate, make, model, color: 'أبيض', year, ...categoryFields(LOCAL_CATEGORY_OF[id] ?? null) },
    carsCount: 1,
    cars: [],
    activeCarId: `${id}-car-1`,
    otherCars: [],
    vehicleChangePending: false,
    vehicleChange: null,
    decisions: [],
  };
}

/** TAS-3565: another car of a sample captain, with all seven car files (`docs` overrides some). */
function localCar(id: string, vehicle: RideDriverVehicle, docs: Partial<Record<string, Partial<RideDriverDocument>>> = {}): LocalCar {
  return { id, vehicle, documents: RIDE_VEHICLE_FILE_TYPES.map((t) => docOf(t, docs[t] ?? {})) };
}

const isCarDoc = (type: string): boolean => ['vehicle_insurance', 'vehicle_registration', 'vehicle_inspection'].includes(type);

/** The C-056 insurance summary of a car's documents. */
function insuranceOf(docs: RideDriverDocument[]): RideCarInsurance {
  const doc = docs.find((d) => d.type === 'vehicle_insurance');
  if (!doc) return { status: 'missing', expiresOn: null, expiresInDays: null };
  const status = doc.isExpired ? 'expired' : doc.expiresSoon ? 'expires_soon' : 'valid';
  return { status, expiresOn: doc.expiresOn, expiresInDays: doc.expiresInDays };
}

/** TAS-3560: a submitted car change for the sample data (files listed by type, documents with an expiry). */
function pendingChange(kind: 'edit' | 'replace' | 'add', car: Pick<RideVehicleChange, 'plateNumber' | 'make' | 'model' | 'color' | 'year'>,
  types: string[]): RideVehicleChange {
  return {
    id: `vc-${kind}`,
    kind,
    vehicleId: null,
    status: 'pending_review',
    ...car,
    files: types.map((type) => {
      const isDoc = ['vehicle_insurance', 'vehicle_registration', 'vehicle_inspection'].includes(type);
      return { type, contentType: isDoc ? 'application/pdf' : 'image/jpeg', sizeBytes: 310_000, expiresOn: isDoc ? '2028-06-30' : null, uploadedAtUtc: '2026-12-21T09:40:00Z' };
    }),
    rejectionReason: null,
    createdAtUtc: '2026-12-21T09:20:00Z',
    submittedAtUtc: '2026-12-21T09:42:00Z',
    decidedAtUtc: null,
  };
}

/** A captain with a waiting car change (approved: the request does not change the status). */
function withChange(d: LocalDriver, change: RideVehicleChange): LocalDriver {
  return { ...d, vehicleChange: change, vehicleChangePending: true, atUtc: change.submittedAtUtc ?? d.atUtc };
}

/** A waiting renewal for the sample data (same number, a later expiry). */
function pendingRenewal(expiresOn: string): RideDriverRenewal {
  return { status: 'pending', expiresOn, rejectionReason: null, number: null, contentType: 'application/pdf', sizeBytes: 252_000, uploadedAtUtc: '2026-12-21T07:09:00Z' };
}

function seed(): LocalDriver[] {
  return [
    sample('d-1001', 'محمد عبدالله القحطاني', 'pending_review', 'أ ب ج 1234', 'تويوتا', 'كامري', 2022, '2026-12-20T08:00:00Z', {
      vehicle_insurance: { expiresOn: '2027-01-02', expiresInDays: 12, expiresSoon: true, renewal: pendingRenewal('2028-01-02') },
    }),
    sample('d-1002', 'سارة الدوسري', 'pending_review', 'ر س ل 7781', 'هيونداي', 'أكسنت', 2023, '2026-12-20T12:00:00Z'),
    sample('d-1003', 'فهد العنزي', 'pending_review', 'د ه و 4410', 'كيا', 'سبورتاج', 2021, '2026-12-20T15:00:00Z', {
      driving_license: { isExpired: true, expiresOn: '2026-12-18', expiresInDays: -3 },
    }),
    sample('d-1004', 'خالد المطيري', 'rejected', 'ق ر س 5521', 'تويوتا', 'يارس', 2021, '2026-12-19T10:00:00Z', {
      vehicle_side: { isRejected: true, rejectionReason: 'الصورة غير واضحة، يُرجى إعادة التصوير.', rejectedAtUtc: '2026-12-19T10:00:00Z' },
    }),
    sample('d-1005', 'ماجد الحربي', 'approved', 'ح ط ي 6602', 'هيونداي', 'إلنترا', 2022, '2026-12-21T06:00:00Z', {
      driving_license: { renewal: { ...pendingRenewal('2031-05-30'), number: '1012345678', contentType: 'image/jpeg' } },
    }),
    // TAS-3565: three cars: the active one, one with an expired insurance, one without a category.
    {
      ...sample('d-1006', 'خالد العتيبي', 'approved', 'ك ل م 8814', 'نيسان', 'صني', 2020, '2026-03-14T10:05:00Z'),
      otherCars: [
        localCar('d-1006-car-2', { plateNumber: 'ر س ص 9012', make: 'هيونداي', model: 'سوناتا', color: 'أسود', year: 2021, ...categoryFields('comfort') },
          { vehicle_insurance: { isExpired: true, expiresOn: '2026-12-01', expiresInDays: -21 } }),
        localCar('d-1006-car-3', { plateNumber: 'ط ي ك 3456', make: 'كيا', model: 'K5', color: 'رمادي', year: 2023, ...categoryFields(null) }),
      ],
    },
    sample('d-1007', 'عمر الدوسري', 'suspended', 'س ش ص 3021', 'هوندا', 'سيفيك', 2021, '2026-12-18T09:00:00Z'),
    sample('d-1008', 'وليد السبيعي', 'closed', 'ع غ ف 1102', 'كيا', 'K5', 2022, '2026-12-05T09:00:00Z'),
    { ...sample('d-1009', 'ليلى المطيري', 'onboarding', '', '', '', 0, '2026-12-20T09:00:00Z'), vehicle: null, carsCount: 0, documents: [docOf('driving_license')],
      steps: [{ key: 'identity', done: true, problem: null }, { key: 'driving_license', done: true, problem: null }, { key: 'personal_photo', done: false, problem: 'missing' }, { key: 'vehicle', done: false, problem: 'missing' }] },
    // TAS-3560: one replacement (every file) and one edit (the colour and two photos).
    withChange(
      sample('d-1010', 'عبدالله الحربي', 'approved', 'أ ب ح 1234', 'تويوتا', 'كامري', 2022, '2026-09-12T10:00:00Z', {
        vehicle_insurance: { isExpired: true, expiresOn: '2026-12-01', expiresInDays: -21 },
      }),
      pendingChange('replace', { plateNumber: 'ر س ط 5678', make: 'هيونداي', model: 'إلنترا', color: 'أسود', year: 2024 }, [...RIDE_VEHICLE_FILE_TYPES])),
    withChange(
      sample('d-1011', 'سعد الشمري', 'approved', 'ن ه و 7310', 'كيا', 'سيراتو', 2021, '2026-10-02T10:00:00Z'),
      pendingChange('edit', { plateNumber: 'ن ه و 7310', make: 'كيا', model: 'سيراتو', color: 'رمادي', year: 2021 }, ['vehicle_front', 'vehicle_side'])),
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

/** Like the relay's documentsCompletionPercent: documents present and neither expired nor rejected. */
function localDocsPercent(d: LocalDriver): number {
  const all = 9; // licence, personal photo, 3 car documents, 4 car photos
  const ok = d.documents.filter((x) => !x.isExpired && !x.isRejected).length;
  return Math.round((Math.min(ok, all) / all) * 100);
}

/** TAS-3849: every sample captain with a car works in Riyadh. */
const localZone = (d: LocalDriver): string | null => (d.vehicle ? 'riyadh' : null);

/** The documents Ride tracks for expiry: the licence and the car papers. */
const TRACKED_DOCS = ['driving_license', 'vehicle_insurance', 'vehicle_registration', 'vehicle_inspection'];

/** TAS-3849: like the relay's documentsStatus + nearest*: from the nearest expiry (30-day window). */
function localDocsState(d: LocalDriver): { status: RideDocumentsStatus | null; type: string | null; on: string | null; days: number | null } {
  const tracked = d.documents
    .filter((x) => TRACKED_DOCS.includes(x.type) && x.expiresInDays !== null)
    .sort((a, b) => (a.expiresInDays ?? 0) - (b.expiresInDays ?? 0));
  const nearest = tracked[0];
  if (!nearest) return { status: null, type: null, on: null, days: null };
  const days = nearest.expiresInDays;
  const status: RideDocumentsStatus = nearest.isExpired || (days ?? 0) < 0 ? 'expired' : (days ?? 99) <= 30 ? 'expiring' : 'valid';
  return { status, type: nearest.type, on: nearest.expiresOn, days };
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
          : q.status === 'vehicle_change_pending' ? d.vehicleChangePending
          : d.statusKey === q.status)
        .filter((d) => !term || d.name.toLowerCase().includes(term) || (d.vehicle?.plateNumber ?? '').toLowerCase().includes(term))
        // TAS-3849: the zone, category and documents filters, like the relay.
        .filter((d) => !q.zone || localZone(d) === q.zone)
        .filter((d) => !q.category || d.vehicle?.categoryKey === q.category)
        .filter((d) => !q.documents || localDocsState(d).status === q.documents)
        .sort((a, b) => a.atUtc.localeCompare(b.atUtc));
      const start = (q.pageNumber - 1) * q.pageSize;
      return {
        items: matches.slice(start, start + q.pageSize).map((d) => {
          const docs = localDocsState(d);
          return {
            driverId: d.driverId,
            name: d.name,
            nameAr: d.name,
            nameEn: d.nameEn,
            identityVerified: d.isVerified,
            statusKey: d.statusKey,
            plateNumber: d.vehicle?.plateNumber || null,
            vehicleLabel: vehicleLabel(d.vehicle),
            atUtc: d.atUtc,
            renewalPending: d.documents.some((x) => x.renewal?.status === 'pending'),
            cityZoneCode: localZone(d),
            documentsPercent: localDocsPercent(d),
            vehicleMake: d.vehicle?.make || null,
            vehicleModel: d.vehicle?.model || null,
            vehicleYear: d.vehicle?.year || null,
            categoryKey: d.vehicle?.categoryKey ?? null,
            categoryNameAr: d.vehicle?.categoryNameAr ?? null,
            categoryNameEn: d.vehicle?.categoryNameEn ?? null,
            documentsStatus: docs.status,
            nearestExpiryDocType: docs.type,
            nearestExpiresOn: docs.on,
            nearestExpiresInDays: docs.days,
            phone: `05•••••${d.driverId.slice(-3)}`,
            // Like drivers/live: the local list leaves the connection, rating and trips to other sources.
            availability: null,
            rating: null,
            tripCount: null,
          };
        }),
        totalCount: matches.length,
        pageNumber: q.pageNumber,
        pageSize: q.pageSize,
        // Like the relay today: no per-status counts in the answer.
        counts: null,
      };
    });
  }

  summary(): Observable<RideDriversSummary> {
    return this.reply(() => {
      const statusCounts: Partial<Record<string, number>> = {};
      for (const d of this.drivers) statusCounts[d.statusKey] = (statusCounts[d.statusKey] ?? 0) + 1;
      const approved = this.drivers.filter((d) => d.statusKey === 'approved');
      const states = approved.map(localDocsState);
      const month = new Date().toISOString().slice(0, 7);
      return {
        statusCounts,
        approvedThisMonth: approved.filter((d) => d.atUtc.startsWith(month)).length,
        documentsExpiringIn30Days: states.filter((s) => s.status === 'expiring').length,
        documentsExpiringIn7Days: states.filter((s) => s.status === 'expiring' && (s.days ?? 99) <= 7).length,
        documentsExpired: states.filter((s) => s.status === 'expired').length,
        vehicleChangePending: this.drivers.filter((d) => d.vehicleChangePending).length,
        renewalPending: this.drivers.filter((d) => d.documents.some((x) => x.renewal?.status === 'pending')).length,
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

  vehicleChangeFile(driverId: string, type: string): Observable<Blob> {
    return this.reply(() => {
      const file = this.waitingChange(this.find(driverId), 404).files.find((f) => f.type === type);
      if (!file) throw fail(404, 'DRIVER_DOCUMENT_NOT_FOUND', 'الملف غير موجود في الطلب.');
      return this.file({ ...docOf(type), contentType: file.contentType });
    });
  }

  approveVehicleChange(driverId: string, categoryKey?: string | null): Observable<unknown> {
    return this.reply(() => {
      const d = this.find(driverId);
      const change = this.waitingChange(d, 409);
      // Everything is checked before anything changes.
      const category = categoryKey ? this.activeCategory(categoryKey) : null;
      // TAS-3565: a new car, or an edit / replacement of a car that is not the active one.
      const isAdd = change.kind === 'add';
      const other = !isAdd && change.vehicleId && change.vehicleId !== d.activeCarId ? this.findCar(d, change.vehicleId) : null;
      if (change.kind !== 'edit' && !category && this.categories.some((c) => c.isActive)) {
        throw fail(409, 'DRIVER_VEHICLE_CATEGORY_REQUIRED', 'اختر فئة للسيارة الجديدة قبل الاعتماد.');
      }
      if (isAdd && (d.vehicle ? 1 : 0) + d.otherCars.length >= RIDE_MAX_CARS) {
        throw fail(409, 'DRIVER_VEHICLE_LIMIT_REACHED', 'لدى الكابتن 3 مركبات، وهو الحد الأقصى.');
      }
      const plate = (change.plateNumber ?? '').trim();
      const platesOf = (x: LocalDriver): string[] => [x.vehicle?.plateNumber ?? '', ...x.otherCars.map((c) => c.vehicle.plateNumber ?? '')].map((p) => p.trim());
      if (plate && this.drivers.some((x) => x.driverId !== d.driverId && platesOf(x).includes(plate))) {
        throw fail(409, 'DRIVER_VEHICLE_PLATE_TAKEN', 'رقم اللوحة مسجّل لكابتن آخر.');
      }
      if (plate && (isAdd || other)) {
        const own = [d.vehicle?.plateNumber ?? '', ...d.otherCars.filter((c) => c !== other).map((c) => c.vehicle.plateNumber ?? '')];
        if (own.map((p) => p.trim()).includes(plate)) throw fail(409, 'DRIVER_VEHICLE_PLATE_TAKEN', 'رقم اللوحة مسجّل على مركبة أخرى.');
      }
      const fresh = (f: RideVehicleChange['files'][number]): RideDriverDocument =>
        docOf(f.type, { contentType: f.contentType, sizeBytes: f.sizeBytes, expiresOn: f.expiresOn, uploadedAtUtc: f.uploadedAtUtc });
      const fields = { plateNumber: change.plateNumber, make: change.make, model: change.model, color: change.color, year: change.year };
      if (isAdd || other) {
        if (isAdd) {
          d.otherCars.push({ id: `${d.driverId}-car-${d.otherCars.length + 2}`, vehicle: { ...fields, ...categoryFields(category?.key ?? null) }, documents: change.files.map(fresh) });
        } else {
          const keepOther = change.kind === 'replace' ? categoryFields(null) : categoryFields(other!.vehicle.categoryKey);
          other!.vehicle = { ...fields, ...(category ? categoryFields(category.key) : keepOther) };
          for (const f of change.files) {
            const i = other!.documents.findIndex((x) => x.type === f.type);
            if (i >= 0) other!.documents[i] = fresh(f);
            else other!.documents.push(fresh(f));
          }
        }
        d.vehicleChange = { ...change, status: 'approved', decidedAtUtc: new Date().toISOString() };
        d.vehicleChangePending = false;
        if (category) this.decide(d, 'set_vehicle_category', d.statusKey, null, null, category.key);
        this.decide(d, 'vehicle_change_approved', d.statusKey);
        return null;
      }
      const keep = change.kind === 'replace' ? categoryFields(null) : categoryFields(d.vehicle?.categoryKey ?? null);
      d.vehicle = {
        plateNumber: change.plateNumber, make: change.make, model: change.model, color: change.color, year: change.year,
        ...(category ? categoryFields(category.key) : keep),
      };
      for (const f of change.files) {
        const doc = d.documents.find((x) => x.type === f.type);
        const fresh = docOf(f.type, { contentType: f.contentType, sizeBytes: f.sizeBytes, expiresOn: f.expiresOn, uploadedAtUtc: f.uploadedAtUtc });
        if (doc) Object.assign(doc, { ...fresh, renewal: null });
        else d.documents.push(fresh);
      }
      d.vehicleChange = { ...change, status: 'approved', decidedAtUtc: new Date().toISOString() };
      d.vehicleChangePending = false;
      if (category) this.decide(d, 'set_vehicle_category', d.statusKey, null, null, category.key);
      this.decide(d, 'vehicle_change_approved', d.statusKey);
      return null;
    });
  }

  rejectVehicleChange(driverId: string, reason: string): Observable<unknown> {
    return this.reply(() => {
      checkReason(reason);
      const d = this.find(driverId);
      const change = this.waitingChange(d, 409);
      d.vehicleChange = { ...change, status: 'rejected', rejectionReason: reason.trim(), files: [], decidedAtUtc: new Date().toISOString() };
      d.vehicleChangePending = false;
      this.decide(d, 'vehicle_change_rejected', d.statusKey, reason.trim());
      return null;
    });
  }

  /** For the tests: the captain cancels their waiting car change from the app. */
  cancelVehicleChange(driverId: string): void {
    const d = this.find(driverId);
    d.vehicleChange = null;
    d.vehicleChangePending = false;
  }

  /**
   * For the tests (TAS-3565): the captain sends a car request from the app: an `add` (a new car),
   * or an edit / replacement of a given car (vehicleId; null = the active car).
   */
  startVehicleChange(driverId: string, kind: 'edit' | 'replace' | 'add', vehicleId: string | null,
    car: Pick<RideVehicleChange, 'plateNumber' | 'make' | 'model' | 'color' | 'year'>, types: string[]): void {
    const d = this.find(driverId);
    d.vehicleChange = { ...pendingChange(kind, car, types), vehicleId: kind === 'add' ? null : vehicleId };
    d.vehicleChangePending = true;
  }

  vehicleDocumentFile(driverId: string, vehicleId: string, type: string): Observable<Blob> {
    return this.reply(() => {
      const d = this.find(driverId);
      if (!RIDE_VEHICLE_FILE_TYPES.includes(type)) throw fail(400, 'DRIVER_DOCUMENT_TYPE_INVALID', 'هذا النوع ليس صورة أو وثيقة مركبة.');
      const docs = vehicleId === d.activeCarId ? d.documents : this.findCar(d, vehicleId).documents;
      const doc = docs.find((x) => x.type === type);
      if (!doc) throw fail(404, 'DRIVER_DOCUMENT_NOT_FOUND', 'المستند غير موجود.');
      return this.file(doc);
    });
  }

  setCarCategory(driverId: string, vehicleId: string, categoryKey: string): Observable<unknown> {
    return this.reply(() => {
      const d = this.find(driverId);
      // Checked in this order, like Ride: the car first, then the category.
      const car = vehicleId === d.activeCarId && d.vehicle ? null : this.findCar(d, vehicleId);
      const category = this.activeCategory(categoryKey);
      if (!car) {
        this.applyCategory(d, category);
        return null;
      }
      if (car.vehicle.categoryKey === category.key) return null;
      car.vehicle = { ...car.vehicle, ...categoryFields(category.key) };
      this.decide(d, 'set_vehicle_category', d.statusKey, null, null, category.key);
      return null;
    });
  }

  private findCar(d: LocalDriver, vehicleId: string): LocalCar {
    const car = d.otherCars.find((c) => c.id === vehicleId);
    if (!car) throw fail(404, 'DRIVER_VEHICLE_NOT_FOUND', 'المركبة ليست من مركبات هذا الكابتن.');
    return car;
  }

  /** TAS-3565: the detail's `cars`: the active car (vehicle + its documents) first, then the others. */
  private carsOf(d: LocalDriver): RideDriverCar[] {
    const change = d.vehicleChangePending ? d.vehicleChange : null;
    const seatsOf = (key: string | null) => this.categories.find((c) => c.key === key)?.seats ?? 4;
    const out: RideDriverCar[] = [];
    if (d.vehicle) {
      const docs = d.documents.filter((x) => RIDE_VEHICLE_FILE_TYPES.includes(x.type));
      out.push({
        id: d.activeCarId, vehicle: { ...d.vehicle }, isActive: true, canChoose: false, cannotChooseReason: null, canRemove: false,
        seats: seatsOf(d.vehicle.categoryKey), insurance: insuranceOf(docs), photoCount: docs.filter((x) => !isCarDoc(x.type)).length, documents: docs,
      });
    }
    for (const c of d.otherCars) {
      const onIt = !!change && change.kind !== 'add' && change.vehicleId === c.id;
      const reason = onIt ? 'change_pending'
        : c.documents.some((x) => x.isExpired) ? 'documents_expired'
        : !c.vehicle.categoryKey ? 'category_missing'
        : null;
      out.push({
        id: c.id, vehicle: { ...c.vehicle }, isActive: false, canChoose: !reason, cannotChooseReason: reason, canRemove: !onIt,
        seats: seatsOf(c.vehicle.categoryKey), insurance: insuranceOf(c.documents),
        photoCount: c.documents.filter((x) => !isCarDoc(x.type)).length, documents: c.documents,
      });
    }
    return out;
  }

  private waitingChange(d: LocalDriver, status: 404 | 409): RideVehicleChange {
    if (!d.vehicleChangePending || !d.vehicleChange) {
      throw status === 409
        ? fail(409, 'DRIVER_VEHICLE_CHANGE_NOT_PENDING', 'لا يوجد طلب سيارة بانتظار المراجعة.')
        : fail(404, 'DRIVER_DOCUMENT_NOT_FOUND', 'لا يوجد طلب سيارة.');
    }
    return d.vehicleChange;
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
    if (d.statusKey !== statusAfter) d.statusChangedAtUtc = new Date().toISOString();
    d.statusKey = statusAfter;
    d.canTakeTrips = statusAfter === 'approved';
    d.atUtc = new Date().toISOString();
  }

  private file(doc: RideDriverDocument): Blob {
    if (doc.contentType === 'application/pdf') return new Blob([samplePdf(doc.type)], { type: 'application/pdf' });
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="420"><rect width="640" height="420" fill="#e7e5e4"/>'
      + `<text x="320" y="215" font-size="28" text-anchor="middle" fill="#57534e">${doc.type}</text></svg>`;
    return new Blob([svg], { type: 'image/svg+xml' });
  }

  private copy(d: LocalDriver): RideDriverDetail {
    const { atUtc: _at, activeCarId: _active, otherCars: _others, ...rest } = structuredClone(d);
    const cars = structuredClone(this.carsOf(d));
    return { ...rest, cars, carsCount: cars.length };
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

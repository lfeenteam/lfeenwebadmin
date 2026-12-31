import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Observable } from 'rxjs';
import { environment } from '../../../../../../../environments/environment';
import { RideDriverDetail, RideDriverPage } from '../interfaces/ride-drivers.model';
import {
  accountAwareStatusKey, driverStatusDisplayKey, toDriverDetail, toDriverPage, toDriversSummary, toServiceStatus,
} from '../utils/ride-drivers-normalize';
import { RideDriversHttpService, RideDriversLocalService, RideDriversQueue } from './ride-drivers.service';

describe('Ride drivers data (TAS-3518)', () => {
  describe('HTTP relay', () => {
    let service: RideDriversHttpService;
    let http: HttpTestingController;
    const base = `${environment.apiBaseUrl}/api/admin/ride/drivers`;

    beforeEach(() => {
      TestBed.configureTestingModule({
        providers: [RideDriversHttpService, provideHttpClient(), provideHttpClientTesting()],
      });
      service = TestBed.inject(RideDriversHttpService);
      http = TestBed.inject(HttpTestingController);
    });

    afterEach(() => http.verify());

    it('uses the admin relay, not the Ride /api/v1 routes', () => {
      service.status().subscribe();
      const req = http.expectOne(`${base}/status`);
      expect(req.request.url).not.toContain('/api/v1/');
      req.flush({ enabled: true });
    });

    it('lists with status, page and size, and sends search only when there is one', () => {
      service.list({ status: 'pending_review', search: '', pageNumber: 1, pageSize: 20 }).subscribe();
      const a = http.expectOne((r) => r.url === base);
      expect(a.request.params.get('status')).toBe('pending_review');
      expect(a.request.params.get('pageNumber')).toBe('1');
      expect(a.request.params.get('pageSize')).toBe('20');
      expect(a.request.params.has('search')).toBeFalse();
      a.flush({ items: [], totalCount: 0 });

      service.list({ status: 'renewal_pending', search: '  أ ب ج ', pageNumber: 2, pageSize: 20 }).subscribe();
      const b = http.expectOne((r) => r.url === base);
      expect(b.request.params.get('search')).toBe('أ ب ج');
      expect(b.request.params.get('status')).toBe('renewal_pending');
      b.flush([]);
    });

    it('BUG-5261: never sends a search longer than the relay\'s 100 characters', () => {
      service.list({ status: 'approved', search: 'أ'.repeat(101), pageNumber: 1, pageSize: 20 }).subscribe();
      const a = http.expectOne((r) => r.url === base);
      expect(a.request.params.get('search')).toBe('أ'.repeat(100));
      a.flush({ items: [], totalCount: 0 });

      // Exactly 100 goes as it is.
      service.list({ status: 'approved', search: 'x'.repeat(100), pageNumber: 1, pageSize: 20 }).subscribe();
      const b = http.expectOne((r) => r.url === base);
      expect(b.request.params.get('search')).toBe('x'.repeat(100));
      b.flush({ items: [], totalCount: 0 });
    });

    it('TAS-3849: sends the zone (as city), category and documents filters only when set', () => {
      service.list({ status: 'approved', search: '', pageNumber: 1, pageSize: 20 }).subscribe();
      const a = http.expectOne((r) => r.url === base);
      expect(a.request.params.has('city')).toBeFalse();
      expect(a.request.params.has('category')).toBeFalse();
      expect(a.request.params.has('documents')).toBeFalse();
      a.flush({ items: [] });

      service.list({ status: 'approved', search: '', pageNumber: 1, pageSize: 20, zone: 'riyadh', category: 'economy', documents: 'expiring' }).subscribe();
      const b = http.expectOne((r) => r.url === base);
      expect(b.request.params.get('city')).toBe('riyadh');
      expect(b.request.params.get('category')).toBe('economy');
      expect(b.request.params.get('documents')).toBe('expiring');
      b.flush({ items: [] });
    });

    it('TAS-3849: reads drivers/summary', () => {
      let got: unknown;
      service.summary().subscribe((s) => (got = s));
      const req = http.expectOne(`${base}/summary`);
      expect(req.request.method).toBe('GET');
      req.flush({ success: true, data: {
        statusCounts: { approved: 3418, suspended: 27 }, approvedThisMonth: 42, documentsExpiringIn30Days: 120,
        documentsExpiringIn7Days: 18, documentsExpired: 9, vehicleChangePending: 4, renewalPending: 11,
      } });
      expect(got).toEqual({
        statusCounts: { approved: 3418, suspended: 27 }, approvedThisMonth: 42, documentsExpiringIn30Days: 120,
        documentsExpiringIn7Days: 18, documentsExpired: 9, vehicleChangePending: 4, renewalPending: 11,
      });
    });

    it('opens files as blobs and encodes the id and the type', () => {
      service.documentFile('a/b', 'driving_license').subscribe();
      const doc = http.expectOne(`${base}/a%2Fb/documents/driving_license/file`);
      expect(doc.request.responseType).toBe('blob');
      doc.flush(new Blob(['x']));
      service.renewalFile('d1', 'vehicle insurance').subscribe();
      const ren = http.expectOne(`${base}/d1/documents/vehicle%20insurance/renewal/file`);
      expect(ren.request.responseType).toBe('blob');
      ren.flush(new Blob(['x']));
    });

    it('posts every decision to its route with the reason in the body', () => {
      const cases: Array<[Observable<unknown>, string, unknown]> = [
        [service.approve('d1'), `${base}/d1/approve`, {}],
        [service.reject('d1', 'سبب'), `${base}/d1/reject`, { reason: 'سبب' }],
        [service.rejectDocument('d1', 'vehicle_side', 'غير واضحة'), `${base}/d1/documents/vehicle_side/reject`, { reason: 'غير واضحة' }],
        [service.approveRenewal('d1', 'vehicle_insurance'), `${base}/d1/documents/vehicle_insurance/renewal/approve`, {}],
        [service.rejectRenewal('d1', 'vehicle_insurance', 'منتهية'), `${base}/d1/documents/vehicle_insurance/renewal/reject`, { reason: 'منتهية' }],
        [service.suspend('d1', 'داخلي'), `${base}/d1/suspend`, { reason: 'داخلي' }],
        [service.reinstate('d1'), `${base}/d1/reinstate`, {}],
      ];
      for (const [call, url, body] of cases) {
        call.subscribe();
        const req = http.expectOne(url);
        expect(req.request.method).withContext(url).toBe('POST');
        expect(req.request.body).withContext(url).toEqual(body);
        req.flush({});
      }
    });

    it('reads the categories from the drivers route and sets one by PUT (TAS-3536)', () => {
      let list: unknown;
      service.vehicleCategories().subscribe((v) => (list = v));
      const get = http.expectOne(`${base}/vehicle-categories`);
      expect(get.request.method).toBe('GET');
      get.flush([{ key: 'economy', nameAr: 'اقتصادي', nameEn: 'Economy', seats: 4, sortOrder: 1, isActive: true }, { nameAr: 'بلا مفتاح' }]);
      expect(list).toEqual([jasmine.objectContaining({ key: 'economy', seats: 4, isActive: true })]);

      service.setVehicleCategory('a/b', 'economy').subscribe();
      const put = http.expectOne(`${base}/a%2Fb/vehicle/category`);
      expect(put.request.method).toBe('PUT');
      expect(put.request.body).toEqual({ categoryKey: 'economy' });
      put.flush(null);

      service.approve('d1', 'comfort').subscribe();
      expect(http.expectOne(`${base}/d1/approve`).request.body).toEqual({ categoryKey: 'comfort' });
    });

    it('TAS-3560: lists car requests, opens their files and posts their decisions', () => {
      service.list({ status: 'vehicle_change_pending', search: '', pageNumber: 1, pageSize: 20 }).subscribe();
      const list = http.expectOne((r) => r.url === base);
      expect(list.request.params.get('status')).toBe('vehicle_change_pending');
      list.flush({ items: [], totalCount: 0 });

      service.vehicleChangeFile('a/b', 'vehicle_front').subscribe();
      const file = http.expectOne(`${base}/a%2Fb/vehicle-change/files/vehicle_front`);
      expect(file.request.method).toBe('GET');
      expect(file.request.responseType).toBe('blob');
      file.flush(new Blob(['x']));

      const cases: Array<[Observable<unknown>, string, unknown]> = [
        [service.approveVehicleChange('d1'), `${base}/d1/vehicle-change/approve`, {}],
        [service.approveVehicleChange('d1', null), `${base}/d1/vehicle-change/approve`, {}],
        [service.approveVehicleChange('d1', 'economy'), `${base}/d1/vehicle-change/approve`, { categoryKey: 'economy' }],
        [service.rejectVehicleChange('d1', 'صورة غير واضحة'), `${base}/d1/vehicle-change/reject`, { reason: 'صورة غير واضحة' }],
      ];
      for (const [call, url, body] of cases) {
        call.subscribe();
        const req = http.expectOne(url);
        expect(req.request.method).withContext(url).toBe('POST');
        expect(req.request.body).withContext(url).toEqual(body);
        req.flush({});
      }
    });

    it('sends a decision once and does not retry it on failure', () => {
      let failed = false;
      service.approve('d1').subscribe({ error: () => (failed = true) });
      http.expectOne(`${base}/d1/approve`).flush(
        { success: false, errorCode: 'DRIVER_PROFILE_INVALID_TRANSITION', message: 'x' }, { status: 409, statusText: 'Conflict' }
      );
      http.expectNone(`${base}/d1/approve`);
      expect(failed).toBeTrue();
    });
  });

  describe('reading the answers', () => {
    it('reads a list in an envelope, a bare array, and rows with nested data', () => {
      const page = toDriverPage({ success: true, data: { items: [
        { driverId: 'd1', core: { fullName: 'سارة' }, status: { statusKey: 'pending_review' }, vehicle: { plateNumber: 'ر س ل 7781', make: 'هيونداي', model: 'أكسنت', year: 2023 },
          documents: [{ type: 'vehicle_insurance', renewal: { status: 'pending' } }] },
      ], totalCount: 31 } }, 1, 20);
      expect(page.totalCount).toBe(31);
      expect(page.items[0]).toEqual(jasmine.objectContaining({
        driverId: 'd1', name: 'سارة', statusKey: 'pending_review', plateNumber: 'ر س ل 7781', vehicleLabel: 'هيونداي أكسنت 2023', renewalPending: true,
      }));
      const bare = toDriverPage([{ id: 'x', name: 'أ', statusKey: 'approved' }, { nothing: true }], 1, 20);
      expect(bare.items.length).toBe(1);
      expect(bare.totalCount).toBe(1);
      expect(toDriverPage({ items: [] }, 3, 20).totalCount).toBeNull();
    });

    it('TAS-4157: reads the request fields (REL-1050), and null when absent', () => {
      const page = toDriverPage({ items: [
        { driverId: 'r1', statusKey: 'approved', statusChangedAtUtc: '2026-12-20T09:00:00Z', requestSubmittedAtUtc: '2026-12-28T14:12:00Z',
          renewalDocType: 'driving_license', renewalCurrentExpiresOn: '2027-01-05' },
        { driverId: 'v1', vehicleMake: 'Toyota', vehicleModel: 'Camry', vehicleYear: 2017,
          newVehicle: { kind: 'ADD', make: 'Hyundai', model: 'Elantra', year: 2024, plateNumber: 'ا ب ج 1234' } },
        { driverId: 'v2', newVehicle: { kind: 'other', make: null, model: null, year: null, plateNumber: null } },
        { driverId: 'c1', returnReason: 'صورة الاستمارة غير واضحة' },
        { driverId: 'x1' },
      ] }, 1, 20);
      const [r, v, empty, c, none] = page.items;
      expect(r).toEqual(jasmine.objectContaining({
        requestSubmittedAtUtc: '2026-12-28T14:12:00Z', atUtc: '2026-12-20T09:00:00Z', renewalDocType: 'driving_license', renewalCurrentExpiresOn: '2027-01-05',
      }));
      expect(v.newVehicle).toEqual({ kind: 'add', label: 'Hyundai Elantra 2024', plateNumber: 'ا ب ج 1234' });
      expect(v.vehicleLabel).toBe('Toyota Camry 2017');
      expect(empty.newVehicle).toBeNull(); // an unknown kind with no car says nothing
      expect(c.returnReason).toBe('صورة الاستمارة غير واضحة');
      expect(none).toEqual(jasmine.objectContaining({
        requestSubmittedAtUtc: null, renewalDocType: null, renewalCurrentExpiresOn: null, returnReason: null, newVehicle: null,
      }));
    });

    it('reads the detail: Core, registration and decisions', () => {
      const d = toDriverDetail({
        core: { fullName: 'محمد', isVerified: true },
        registration: {
          status: { statusKey: 'pending_review', nextStep: 'wait_for_review', driverId: 'd9' },
          steps: [{ key: 'identity', done: true, problem: null }, { key: 'driving_license', done: false, problem: 'expired' }, { key: 'x', done: true, problem: 'weird' }],
          documents: [{ type: 'vehicle_insurance', number: null, expiresOn: '2027-01-02', renewal: { status: 'pending', expiresOn: '2028-01-02' } }],
          vehicle: { plateNumber: 'أ ب ج 1234', make: 'تويوتا', model: 'كامري', color: 'أبيض', year: 2022, categoryKey: 'economy', categoryNameAr: 'اقتصادي', categoryNameEn: 'Economy' },
        },
        decisions: [
          { action: 'set_vehicle_category', categoryKey: 'economy', reviewedBy: 'ريم', statusBefore: 'pending_review', statusAfter: 'pending_review', decidedAtUtc: '2026-12-12T10:25:00Z' },
          { action: 'reject_document', documentType: 'vehicle_side', reason: 'غير واضحة', reviewedBy: 'ريم', statusBefore: 'pending_review', statusAfter: 'rejected', decidedAtUtc: '2026-12-12T10:20:00Z' },
        ],
      }, 'fallback');
      expect(d.driverId).toBe('d9');
      expect(d.name).toBe('محمد');
      expect(d.isVerified).toBeTrue();
      expect(d.statusKey).toBe('pending_review');
      expect(d.steps.map((s) => s.problem)).toEqual([null, 'expired', null]);
      expect(d.documents[0].renewal?.status).toBe('pending');
      expect(d.documents[0].number).toBeNull();
      expect(d.vehicle?.plateNumber).toBe('أ ب ج 1234');
      expect(d.vehicle).toEqual(jasmine.objectContaining({ categoryKey: 'economy', categoryNameAr: 'اقتصادي', categoryNameEn: 'Economy' }));
      expect(d.decisions[0]).toEqual(jasmine.objectContaining({ action: 'set_vehicle_category', categoryKey: 'economy', documentType: null }));
      expect(d.decisions[1].documentType).toBe('vehicle_side');
      expect(toDriverDetail({ registration: { vehicle: { plateNumber: 'x' } } }, 'd').vehicle?.categoryKey).toBeNull();
    });

    it('treats a 200 without a flag as an available service', () => {
      expect(toServiceStatus({})).toEqual({ enabled: true });
      expect(toServiceStatus({ enabled: false })).toEqual({ enabled: false });
      expect(toServiceStatus({ success: true, data: { isEnabled: false } })).toEqual({ enabled: false });
    });

    it('reads the relay\'s real list row (test site, 22/12/2026)', () => {
      const page = toDriverPage({
        items: [{
          driverId: '53c69864-c7ba-45e3-a514-5310bb33fd', userId: '58a2d79a-fca6-4f71-94c1-08df114f2ad6',
          nameAr: 'حسن مغفوري', nameEn: 'Hassan Maghfuri', identityVerified: true, statusKey: 'approved',
          statusChangedAtUtc: '2026-12-20T05:33:43.0744', plateNumber: 'HHH 55555',
        }],
        pageNumber: 1, pageSize: 20, totalCount: 1, totalPages: 1,
      }, 1, 20);
      expect(page.totalCount).toBe(1);
      expect(page.items[0]).toEqual(jasmine.objectContaining({
        driverId: '53c69864-c7ba-45e3-a514-5310bb33fd', name: 'حسن مغفوري', nameAr: 'حسن مغفوري', nameEn: 'Hassan Maghfuri',
        identityVerified: true, statusKey: 'approved', atUtc: '2026-12-20T05:33:43.0744', plateNumber: 'HHH 55555', vehicleLabel: null,
      }));
    });

    it('reads the relay\'s real detail (test site, 22/12/2026)', () => {
      const d = toDriverDetail({
        driverId: '53c69864-c7ba-45e3-a514-5310bb33fd1f', userId: '58a2d79a-fca6-4f71-94c1-08df114f2ad6',
        nameAr: 'حسن مغفوري', nameEn: 'Hassan Maghfuri', identityVerified: true, accountStatus: 'Active', suspensionReason: null,
        registration: {
          status: { hasProfile: true, driverId: '53c69864-c7ba-45e3-a514-5310bb33fd1f', statusKey: 'approved', nextStep: 'go_online', canTakeTrips: true,
            rejectionReason: null, statusChangedAtUtc: '2026-12-20T05:33:43.0744225Z', message: 'تم اعتماد حسابك.' },
          steps: [{ key: 'identity', done: true, problem: null }, { key: 'vehicle_inspection', done: true, problem: null }],
          documents: [
            { type: 'driving_license', number: '11111111111111111111', expiresOn: '2038-12-16', isExpired: false, contentType: 'image/jpeg', sizeBytes: 27885,
              uploadedAtUtc: '2026-12-16T16:59:58.9125628Z', isRejected: false, rejectionReason: null, rejectedAtUtc: null, expiresInDays: 4377, expiresSoon: false,
              renewal: { status: 'pending', number: '11111111111111111111', expiresOn: '2038-12-29', contentType: 'image/jpeg', sizeBytes: 29065,
                uploadedAtUtc: '2026-12-21T07:09:38.6625347Z', rejectionReason: null, rejectedAtUtc: null } },
            { type: 'vehicle_inspection', number: null, expiresOn: '2041-12-16', isExpired: false, contentType: 'image/jpeg', sizeBytes: 29113,
              uploadedAtUtc: '2026-12-16T18:07:27.3185351Z', isRejected: false, rejectionReason: null, rejectedAtUtc: null, expiresInDays: 5473, expiresSoon: false, renewal: null },
          ],
          vehicle: { plateNumber: 'HHH 55555', make: 'gggg', model: 'rrrr', color: 'ggggg', year: 2022, categoryKey: 'economy', categoryNameAr: 'اقتصادي', categoryNameEn: 'Economy' },
        },
        decisions: [
          { action: 'set_vehicle_category', documentType: null, reason: null, reviewedBy: 'sql-script (TAS-3652)', statusBefore: 'approved', statusAfter: 'approved',
            decidedAtUtc: '2026-12-20T10:51:40.8772685Z', categoryKey: 'economy' },
          { action: 'approve', documentType: null, reason: 'Approved by SQL script', reviewedBy: 'sql-script', statusBefore: 'pending_review', statusAfter: 'approved',
            decidedAtUtc: '2026-12-20T05:33:43.0744225Z', categoryKey: null },
        ],
        vehicleChange: null,
        cars: [{ id: 'a6a22fb5-fdb7-4bc1-a86b-2cd0b5f4f896', isActive: true }],
      }, 'fallback');
      expect(d.driverId).toBe('53c69864-c7ba-45e3-a514-5310bb33fd1f');
      expect(d.name).toBe('حسن مغفوري');
      expect(d.nameEn).toBe('Hassan Maghfuri');
      expect(d.isVerified).toBeTrue();
      expect(d.statusKey).toBe('approved');
      expect(d.steps.length).toBe(2);
      expect(d.documents[0]).toEqual(jasmine.objectContaining({ type: 'driving_license', expiresOn: '2038-12-16', expiresInDays: 4377 }));
      expect(d.documents[0].renewal).toEqual(jasmine.objectContaining({ status: 'pending', expiresOn: '2038-12-29' }));
      expect(d.documents[1].renewal).toBeNull();
      expect(d.vehicle).toEqual(jasmine.objectContaining({ plateNumber: 'HHH 55555', year: 2022, categoryKey: 'economy' }));
      expect(d.decisions.map((x) => x.action)).toEqual(['set_vehicle_category', 'approve']);
      // BUG-5289: an Active account keeps the review status as it is.
      expect(d.accountStatus).toBe('Active');
      expect(d.canTakeTrips).toBeTrue();
    });

    describe('BUG-5289: a Blocked / Deleted Lfeen account', () => {
      const detailOf = (accountStatus: unknown, status: Record<string, unknown>) =>
        toDriverDetail({ driverId: 'd1', accountStatus, suspensionReason: null, registration: { status } }, 'd1');

      it('reads the fixed backend answer (account_inactive, canTakeTrips false) and keeps accountStatus', () => {
        const d = detailOf('Blocked', { statusKey: 'account_inactive', nextStep: 'go_online', canTakeTrips: false });
        expect(d.statusKey).toBe('account_inactive');
        expect(d.accountStatus).toBe('Blocked');
        expect(d.canTakeTrips).toBeFalse();
      });

      it('reads an older answer that still says approved / canTakeTrips true as account_inactive', () => {
        const d = detailOf('Blocked', { statusKey: 'approved', canTakeTrips: true });
        expect(d.statusKey).toBe('account_inactive');
        expect(d.canTakeTrips).toBeFalse();
        expect(detailOf('deleted', { statusKey: 'suspended', canTakeTrips: false }).statusKey).toBe('account_inactive');
      });

      it('leaves Active, missing or unknown account states and a closed profile as they are', () => {
        expect(detailOf('Active', { statusKey: 'approved', canTakeTrips: true })).toEqual(jasmine.objectContaining({ statusKey: 'approved', canTakeTrips: true }));
        expect(detailOf(undefined, { statusKey: 'approved', canTakeTrips: true })).toEqual(jasmine.objectContaining({ statusKey: 'approved', canTakeTrips: true, accountStatus: null }));
        expect(detailOf('Pending', { statusKey: 'onboarding', canTakeTrips: false }).statusKey).toBe('onboarding');
        expect(detailOf('Deleted', { statusKey: 'closed', canTakeTrips: false }).statusKey).toBe('closed');
      });

      it('names account_inactive as blocked, or deleted when Core says Deleted; other keys pass through', () => {
        expect(driverStatusDisplayKey('account_inactive', 'Blocked')).toBe('account_inactive');
        expect(driverStatusDisplayKey('account_inactive', null)).toBe('account_inactive');
        expect(driverStatusDisplayKey('account_inactive', 'Deleted')).toBe('account_deleted');
        expect(driverStatusDisplayKey('approved', 'Deleted')).toBe('approved');
        expect(accountAwareStatusKey('pending_review', ' BLOCKED ')).toBe('account_inactive');
      });

      it('applies the same rule to a list row that sends accountStatus', () => {
        const [blocked, active, older] = toDriverPage({ items: [
          { driverId: 'b', statusKey: 'approved', accountStatus: 'Blocked' },
          { driverId: 'a', statusKey: 'approved', accountStatus: 'Active' },
          { driverId: 'o', statusKey: 'approved' },
        ] }, 1, 20).items;
        expect(blocked).toEqual(jasmine.objectContaining({ statusKey: 'account_inactive', accountStatus: 'Blocked' }));
        expect(active).toEqual(jasmine.objectContaining({ statusKey: 'approved', accountStatus: 'Active' }));
        expect(older).toEqual(jasmine.objectContaining({ statusKey: 'approved', accountStatus: null }));
      });
    });

    it('TAS-3560: reads vehicleChange (the app\'s change shape); only pending_review waits for the reviewer', () => {
      const d = toDriverDetail({
        driverId: 'd1',
        registration: { status: { statusKey: 'approved' }, vehicle: { plateNumber: '1234 أ ب ح', make: 'Toyota', model: 'Camry', color: 'أبيض', year: 2022 } },
        vehicleChange: {
          id: 'c1', kind: 'replace', status: 'pending_review', plateNumber: '5678 ر س ط', make: 'Hyundai', model: 'Elantra', color: 'أسود', year: '2024',
          files: [{ type: 'vehicle_front', contentType: 'image/jpeg', sizeBytes: 120000, expiresOn: null, uploadedAtUtc: '2026-12-21T09:40:00Z' }, { nothing: true }],
          missing: [], canEdit: false, canSubmit: false, canCancel: true, rejectionReason: null,
          createdAtUtc: '2026-12-21T09:20:00Z', submittedAtUtc: '2026-12-21T09:42:00Z', decidedAtUtc: null,
        },
      }, 'x');
      expect(d.vehicleChangePending).toBeTrue();
      expect(d.vehicleChange).toEqual(jasmine.objectContaining({ kind: 'replace', plateNumber: '5678 ر س ط', year: 2024, submittedAtUtc: '2026-12-21T09:42:00Z' }));
      expect(d.vehicleChange!.files).toEqual([{ type: 'vehicle_front', contentType: 'image/jpeg', sizeBytes: 120000, expiresOn: null, uploadedAtUtc: '2026-12-21T09:40:00Z' }]);

      // A draft or a decided request is shown nowhere as waiting; none at all stays null.
      expect(toDriverDetail({ vehicleChange: { kind: 'edit', status: 'draft' } }, 'x').vehicleChangePending).toBeFalse();
      expect(toDriverDetail({ vehicleChange: { kind: 'edit', status: 'rejected' } }, 'x').vehicleChangePending).toBeFalse();
      expect(toDriverDetail({ vehicleChange: null }, 'x')).toEqual(jasmine.objectContaining({ vehicleChange: null, vehicleChangePending: false }));
    });

    it('reads per-status counts sent with the list (object or array), else null', () => {
      expect(toDriverPage({ items: [], counts: { pending_review: 3, rejected: '7' } }, 1, 20).counts).toEqual({ pending_review: 3, rejected: 7 });
      expect(toDriverPage({ items: [], statusCounts: [{ status: 'onboarding', count: 14 }, { status: 'x' }] }, 1, 20).counts).toEqual({ onboarding: 14 });
      expect(toDriverPage({ items: [], totalCount: 2 }, 1, 20).counts).toBeNull();
    });

    it('TAS-3849: reads the new row fields (REL-0957), and null for each one an older relay leaves out', () => {
      const [row] = toDriverPage({ items: [{
        driverId: 'd1', nameAr: 'ماجد', statusKey: 'approved', plateNumber: 'ح ط ي 6602',
        vehicleMake: 'Toyota', vehicleModel: 'Camry', vehicleYear: 2022,
        categoryKey: 'economy', categoryNameAr: 'اقتصادي', categoryNameEn: 'Economy',
        documentsStatus: 'Expiring', nearestExpiryDocType: 'driving_license', nearestExpiresOn: '2027-01-08', nearestExpiresInDays: 12,
        phone: '05•••••123', availabilityKey: 'busy', rating: 4.83, tripCount: 1240,
      }] }, 1, 20).items;
      expect(row).toEqual(jasmine.objectContaining({
        vehicleMake: 'Toyota', vehicleModel: 'Camry', vehicleYear: 2022, vehicleLabel: 'Toyota Camry 2022',
        categoryKey: 'economy', categoryNameAr: 'اقتصادي', categoryNameEn: 'Economy',
        documentsStatus: 'expiring', nearestExpiryDocType: 'driving_license', nearestExpiresOn: '2027-01-08', nearestExpiresInDays: 12,
        phone: '05•••••123', availability: 'busy', rating: 4.83, tripCount: 1240,
      }));

      const [old] = toDriverPage({ items: [{ driverId: 'd2', statusKey: 'approved', documentsStatus: 'unknown', availabilityKey: 'away' }] }, 1, 20).items;
      expect(old).toEqual(jasmine.objectContaining({
        vehicleMake: null, categoryKey: null, documentsStatus: null, nearestExpiresInDays: null,
        phone: null, availability: null, rating: null, tripCount: null,
      }));
    });

    it('TAS-3849: reads drivers/summary leniently', () => {
      expect(toDriversSummary({})).toEqual({
        statusCounts: {}, approvedThisMonth: null, documentsExpiringIn30Days: null, documentsExpiringIn7Days: null,
        documentsExpired: null, vehicleChangePending: null, renewalPending: null,
      });
      expect(toDriversSummary({ statusCounts: [{ status: 'approved', count: 5 }], documentsExpired: '3' }))
        .toEqual(jasmine.objectContaining({ statusCounts: { approved: 5 }, documentsExpired: 3 }));
    });
  });

  describe('queue (previous / next)', () => {
    it('gives neighbours and skips a decided captain', () => {
      const q = new RideDriversQueue();
      q.set(['a', 'b', 'c'], 'pending_review', { status: null });
      expect(q.neighbors('b')).toEqual({ prev: 'a', next: 'c', position: 2, total: 3 });
      q.remove('b');
      expect(q.neighbors('a').next).toBe('c');
      expect(q.neighbors('zzz')).toEqual({ prev: null, next: 'a', position: 0, total: 2 });
    });
  });

  describe('local data (same rules as Ride)', () => {
    let service: RideDriversLocalService;

    beforeEach(() => (service = new RideDriversLocalService()));

    function run<T>(source: Observable<T>): { value?: T; error?: HttpErrorResponse } {
      const out: { value?: T; error?: HttpErrorResponse } = {};
      source.subscribe({ next: (v) => (out.value = v), error: (e) => (out.error = e) });
      tick(400);
      return out;
    }

    it('filters by status, renewal_pending in any status, and searches by name or plate', fakeAsync(() => {
      const pending = run(service.list({ status: 'pending_review', search: '', pageNumber: 1, pageSize: 20 })).value as RideDriverPage;
      expect(pending.items.every((i) => i.statusKey === 'pending_review')).toBeTrue();
      const renewals = run(service.list({ status: 'renewal_pending', search: '', pageNumber: 1, pageSize: 20 })).value as RideDriverPage;
      expect(renewals.items.map((i) => i.statusKey).sort()).toEqual(['approved', 'pending_review']);
      const byPlate = run(service.list({ status: 'all', search: '7781', pageNumber: 1, pageSize: 20 })).value as RideDriverPage;
      expect(byPlate.items.map((i) => i.name)).toEqual(['سارة الدوسري']);
    }));

    it('checks the reason before anything else (400)', fakeAsync(() => {
      expect(run(service.reject('d-1006', '  ')).error!.error.errorCode).toBe('DRIVER_PROFILE_REASON_REQUIRED');
      expect(run(service.suspend('d-1002', 'x'.repeat(501))).error!.error.errorCode).toBe('DRIVER_PROFILE_REASON_TOO_LONG');
    }));

    it('refuses a wrong step with 409 DRIVER_PROFILE_INVALID_TRANSITION', fakeAsync(() => {
      const twice = run(service.approve('d-1006')).error!;
      expect(twice.status).toBe(409);
      expect(twice.error.errorCode).toBe('DRIVER_PROFILE_INVALID_TRANSITION');
      expect(twice.error.message).toBeTruthy();
    }));

    it('refuses to approve when a document expired while waiting', fakeAsync(() => {
      expect(run(service.approve('d-1003')).error!.error.errorCode).toBe('DRIVER_REGISTRATION_INCOMPLETE');
    }));

    it('rejecting one document of a waiting captain sends the request back', fakeAsync(() => {
      run(service.rejectDocument('d-1002', 'vehicle_side', 'غير واضحة'));
      const d = run(service.get('d-1002')).value as RideDriverDetail;
      expect(d.statusKey).toBe('rejected');
      expect(d.documents.find((x) => x.type === 'vehicle_side')!.isRejected).toBeTrue();
      expect(d.decisions[0]).toEqual(jasmine.objectContaining({ action: 'reject_document', documentType: 'vehicle_side', statusBefore: 'pending_review', statusAfter: 'rejected' }));
      // Already rejected: another document can be marked, the status stays.
      run(service.rejectDocument('d-1002', 'vehicle_back', 'مائلة'));
      expect((run(service.get('d-1002')).value as RideDriverDetail).statusKey).toBe('rejected');
      expect(run(service.rejectDocument('d-1006', 'vehicle_back', 'x')).error!.status).toBe(409);
      expect(run(service.rejectDocument('d-1002', 'identity', 'x')).error!.error.errorCode).toBe('DRIVER_IDENTITY_BY_NAFATH');
    }));

    it('approves (with its category), suspends and reinstates in order', fakeAsync(() => {
      run(service.approve('d-1002', 'comfort'));
      expect((run(service.get('d-1002')).value as RideDriverDetail).statusKey).toBe('approved');
      run(service.suspend('d-1002', 'داخلي'));
      expect((run(service.get('d-1002')).value as RideDriverDetail).statusKey).toBe('suspended');
      run(service.reinstate('d-1002'));
      const d = run(service.get('d-1002')).value as RideDriverDetail;
      expect(d.statusKey).toBe('approved');
      // The category sent with the approval is recorded first, then the approval.
      expect(d.decisions.map((x) => x.action)).toEqual(['reinstate', 'suspend', 'approve', 'set_vehicle_category']);
    }));

    describe('vehicle category (TAS-3536)', () => {
      const detail = (id: string) => run(service.get(id)).value as RideDriverDetail;

      it('lists every category, the switched-off one included', fakeAsync(() => {
        const list = run(service.vehicleCategories()).value!;
        expect(list.map((c) => c.key)).toEqual(['economy', 'comfort', 'family_xl', 'luxury']);
        expect(list.find((c) => c.key === 'luxury')!.isActive).toBeFalse();
      }));

      it('refuses to approve without a category while one is active, then approves once it is set', fakeAsync(() => {
        const refused = run(service.approve('d-1002')).error!;
        expect(refused.status).toBe(409);
        expect(refused.error.errorCode).toBe('DRIVER_VEHICLE_CATEGORY_REQUIRED');
        expect(detail('d-1002').statusKey).toBe('pending_review');

        run(service.setVehicleCategory('d-1002', 'economy'));
        const d = detail('d-1002');
        expect(d.vehicle).toEqual(jasmine.objectContaining({ categoryKey: 'economy', categoryNameAr: 'اقتصادي' }));
        expect(d.decisions[0]).toEqual(jasmine.objectContaining({ action: 'set_vehicle_category', categoryKey: 'economy', statusAfter: 'pending_review' }));

        run(service.setVehicleCategory('d-1002', 'economy')); // the same again: nothing changes
        expect(detail('d-1002').decisions.length).toBe(1);

        expect(run(service.approve('d-1002')).error).toBeUndefined();
        expect(detail('d-1002').statusKey).toBe('approved');
        run(service.setVehicleCategory('d-1002', 'comfort')); // still changeable after approval
        expect(detail('d-1002').vehicle?.categoryKey).toBe('comfort');
      }));

      it('refuses a switched-off, unknown or empty category and records nothing', fakeAsync(() => {
        for (const key of ['luxury', 'nope', '']) {
          const e = run(service.setVehicleCategory('d-1002', key)).error!;
          expect(e.status).withContext(key).toBe(400);
          expect(e.error.errorCode).withContext(key).toBe('CATEGORY_NOT_AVAILABLE');
        }
        expect(run(service.approve('d-1002', 'luxury')).error!.error.errorCode).toBe('CATEGORY_NOT_AVAILABLE');
        const d = detail('d-1002');
        expect(d.vehicle?.categoryKey).toBeNull();
        expect(d.decisions).toEqual([]);
        expect(d.statusKey).toBe('pending_review');
      }));

      it('answers 404 for a captain without a car', fakeAsync(() => {
        expect(run(service.setVehicleCategory('d-1009', 'economy')).error!.error.errorCode).toBe('DRIVER_VEHICLE_NOT_FOUND');
      }));

      it('approves as before when no category is active', fakeAsync(() => {
        ['economy', 'comfort', 'family_xl'].forEach((k) => service.stopCategory(k));
        expect(run(service.approve('d-1002')).error).toBeUndefined();
        expect(detail('d-1002').statusKey).toBe('approved');
      }));
    });

    describe('car change (TAS-3560)', () => {
      const detail = (id: string) => run(service.get(id)).value as RideDriverDetail;

      it('lists the captains with a waiting car change, whatever the request', fakeAsync(() => {
        const page = run(service.list({ status: 'vehicle_change_pending', search: '', pageNumber: 1, pageSize: 20 })).value as RideDriverPage;
        expect(page.items.map((i) => i.driverId).sort()).toEqual(['d-1010', 'd-1011']);
        expect(page.items.every((i) => i.statusKey === 'approved')).toBeTrue();
      }));

      it('a replacement needs a category while one is active, then becomes the car with its files', fakeAsync(() => {
        const refused = run(service.approveVehicleChange('d-1010')).error!;
        expect(refused.status).toBe(409);
        expect(refused.error.errorCode).toBe('DRIVER_VEHICLE_CATEGORY_REQUIRED');
        expect(detail('d-1010').vehicleChangePending).toBeTrue();
        expect(run(service.approveVehicleChange('d-1010', 'luxury')).error!.error.errorCode).toBe('CATEGORY_NOT_AVAILABLE');

        expect(run(service.approveVehicleChange('d-1010', 'comfort')).error).toBeUndefined();
        const d = detail('d-1010');
        expect(d.vehicle).toEqual(jasmine.objectContaining({ plateNumber: 'ر س ط 5678', make: 'هيونداي', year: 2024, categoryKey: 'comfort' }));
        expect(d.vehicleChangePending).toBeFalse();
        expect(d.statusKey).toBe('approved');
        expect(d.documents.find((x) => x.type === 'vehicle_insurance')).toEqual(jasmine.objectContaining({ isExpired: false, expiresOn: '2028-06-30' }));
        expect(d.decisions.map((x) => x.action)).toEqual(['vehicle_change_approved', 'set_vehicle_category']);
        // Decided: a second decision is refused.
        expect(run(service.rejectVehicleChange('d-1010', 'x')).error!.error.errorCode).toBe('DRIVER_VEHICLE_CHANGE_NOT_PENDING');
      }));

      it('an edit keeps its category unless one is sent', fakeAsync(() => {
        expect(run(service.approveVehicleChange('d-1011')).error).toBeUndefined();
        const d = detail('d-1011');
        expect(d.vehicle).toEqual(jasmine.objectContaining({ color: 'رمادي', categoryKey: 'economy' }));
        expect(d.decisions.map((x) => x.action)).toEqual(['vehicle_change_approved']);
      }));

      it('refuses a plate another captain has, and a rejection without a reason', fakeAsync(() => {
        run(service.approveVehicleChange('d-1011')); // leaves ن ه و 7310 on d-1011
        const replace = (service as any).drivers.find((x: RideDriverDetail) => x.driverId === 'd-1010');
        replace.vehicleChange = { ...replace.vehicleChange, plateNumber: 'ن ه و 7310' };
        expect(run(service.approveVehicleChange('d-1010', 'economy')).error!.error.errorCode).toBe('DRIVER_VEHICLE_PLATE_TAKEN');
        expect(run(service.rejectVehicleChange('d-1010', '  ')).error!.error.errorCode).toBe('DRIVER_PROFILE_REASON_REQUIRED');
        expect(run(service.rejectVehicleChange('d-1010', 'x'.repeat(501))).error!.error.errorCode).toBe('DRIVER_PROFILE_REASON_TOO_LONG');
      }));

      it('a rejection keeps the car, records the reason and drops the request\'s files', fakeAsync(() => {
        run(service.rejectVehicleChange('d-1010', 'صورة التأمين غير واضحة'));
        const d = detail('d-1010');
        expect(d.vehicle?.plateNumber).toBe('أ ب ح 1234');
        expect(d.vehicleChangePending).toBeFalse();
        expect(d.vehicleChange).toEqual(jasmine.objectContaining({ status: 'rejected', rejectionReason: 'صورة التأمين غير واضحة', files: [] }));
        expect(d.decisions[0]).toEqual(jasmine.objectContaining({ action: 'vehicle_change_rejected', reason: 'صورة التأمين غير واضحة' }));
        expect(run(service.vehicleChangeFile('d-1010', 'vehicle_front')).error!.status).toBe(404);
      }));

      it('answers 409 NOT_PENDING once the captain cancelled', fakeAsync(() => {
        service.cancelVehicleChange('d-1011');
        expect(run(service.approveVehicleChange('d-1011')).error!.error.errorCode).toBe('DRIVER_VEHICLE_CHANGE_NOT_PENDING');
      }));
    });

    it('accepts or rejects a waiting renewal', fakeAsync(() => {
      run(service.approveRenewal('d-1001', 'vehicle_insurance'));
      const doc = (run(service.get('d-1001')).value as RideDriverDetail).documents.find((x) => x.type === 'vehicle_insurance')!;
      expect(doc.renewal).toBeNull();
      expect(doc.expiresOn).toBe('2028-01-02');
      run(service.rejectRenewal('d-1005', 'driving_license', 'صورة غير واضحة'));
      const lic = (run(service.get('d-1005')).value as RideDriverDetail).documents.find((x) => x.type === 'driving_license')!;
      expect(lic.renewal).toEqual(jasmine.objectContaining({ status: 'rejected', rejectionReason: 'صورة غير واضحة' }));
      expect(run(service.approveRenewal('d-1005', 'driving_license')).error!.status).toBe(409);
    }));
  });

  // ── TAS-3565 (C-020): every car of the captain, and each car's category ──────
  describe('the captain\'s cars (TAS-3565)', () => {
    describe('HTTP relay', () => {
      let service: RideDriversHttpService;
      let http: HttpTestingController;
      const base = `${environment.apiBaseUrl}/api/admin/ride/drivers`;

      beforeEach(() => {
        TestBed.configureTestingModule({ providers: [RideDriversHttpService, provideHttpClient(), provideHttpClientTesting()] });
        service = TestBed.inject(RideDriversHttpService);
        http = TestBed.inject(HttpTestingController);
      });

      afterEach(() => http.verify());

      it('opens any car\'s file by car id and type, as a blob', () => {
        service.vehicleDocumentFile('d/1', 'car 2', 'vehicle_insurance').subscribe();
        const req = http.expectOne(`${base}/d%2F1/vehicles/car%202/documents/vehicle_insurance/file`);
        expect(req.request.method).toBe('GET');
        expect(req.request.responseType).toBe('blob');
        req.flush(new Blob(['x']));
      });

      it('sets one car\'s category with PUT …/vehicles/{id}/category, and keeps the old route for the active car', () => {
        service.setCarCategory('d1', 'c2', 'comfort').subscribe();
        const car = http.expectOne(`${base}/d1/vehicles/c2/category`);
        expect(car.request.method).toBe('PUT');
        expect(car.request.body).toEqual({ categoryKey: 'comfort' });
        car.flush({});
        service.setVehicleCategory('d1', 'economy').subscribe();
        http.expectOne(`${base}/d1/vehicle/category`).flush({});
      });
    });

    describe('reading the answers', () => {
      it('reads cars (nested or flat), their insurance and documents, and drops rows without an id', () => {
        const d = toDriverDetail({
          driverId: 'd1',
          registration: { status: { statusKey: 'approved' } },
          cars: [
            { id: 'c1', isActive: true, canChoose: false, vehicle: { plateNumber: '1234 أ ب ح', make: 'Toyota', model: 'Camry', year: 2022, categoryKey: 'economy', categoryNameAr: 'اقتصادي' },
              insurance: { status: 'valid', expiresOn: '2028-01-01', expiresInDays: 400 }, seats: 4, photoCount: 4,
              documents: [{ type: 'vehicle_front', contentType: 'image/jpeg' }] },
            { id: 'c2', isActive: false, canChoose: false, cannotChooseReason: 'documents_expired', canRemove: true, plateNumber: '5678', make: 'Hyundai', model: 'Sonata', year: 2021,
              insurance: { status: 'expired', expiresOn: '2026-12-01', expiresInDays: -15 } },
            { isActive: false, plateNumber: 'no id' },
          ],
          vehicleChange: { kind: 'add', vehicleId: null, status: 'pending_review', plateNumber: '3456' },
        }, 'd1');
        expect(d.carsCount).toBe(3);
        expect(d.cars.map((c) => c.id)).toEqual(['c1', 'c2']);
        expect(d.cars[0]).toEqual(jasmine.objectContaining({ isActive: true, seats: 4, photoCount: 4 }));
        expect(d.cars[0].vehicle.categoryNameAr).toBe('اقتصادي');
        expect(d.cars[0].documents[0].type).toBe('vehicle_front');
        expect(d.cars[1].vehicle.make).toBe('Hyundai');
        expect(d.cars[1].cannotChooseReason).toBe('documents_expired');
        expect(d.cars[1].insurance).toEqual({ status: 'expired', expiresOn: '2026-12-01', expiresInDays: -15 });
        expect(d.vehicleChange?.kind).toBe('add');
        expect(d.vehicleChange?.vehicleId).toBeNull();
      });

      it('keeps the old shape when the relay sends no cars', () => {
        const d = toDriverDetail({ driverId: 'd1', registration: { vehicle: { plateNumber: '1' } }, vehicleChange: { kind: 'edit' } }, 'd1');
        expect(d.cars).toEqual([]);
        expect(d.carsCount).toBeNull();
        expect(d.vehicleChange?.vehicleId).toBeNull();
      });
    });

    describe('local data', () => {
      let service: RideDriversLocalService;
      beforeEach(() => (service = new RideDriversLocalService()));

      function run<T>(source: Observable<T>): { value?: T; error?: HttpErrorResponse } {
        const out: { value?: T; error?: HttpErrorResponse } = {};
        source.subscribe({ next: (v) => (out.value = v), error: (e) => (out.error = e) });
        tick(400);
        return out;
      }
      const detail = (id: string) => run(service.get(id)).value as RideDriverDetail;
      const car = { plateNumber: 'ن ي س 2468', make: 'نيسان', model: 'ألتيما', color: 'أزرق', year: 2024 };

      it('lists the active car first, then the others with why they can\'t be chosen', fakeAsync(() => {
        const d = detail('d-1006');
        expect(d.carsCount).toBe(3);
        expect(d.cars.map((c) => [c.id, c.isActive, c.cannotChooseReason])).toEqual([
          ['d-1006-car-1', true, null],
          ['d-1006-car-2', false, 'documents_expired'],
          ['d-1006-car-3', false, 'category_missing'],
        ]);
        expect(d.cars[1].insurance?.status).toBe('expired');
        // A captain with one car keeps one car, the active one.
        expect(detail('d-1001').cars.map((c) => c.isActive)).toEqual([true]);
      }));

      it('opens another car\'s file; refuses an unknown car or a non-car type', fakeAsync(() => {
        expect(run(service.vehicleDocumentFile('d-1006', 'd-1006-car-2', 'vehicle_insurance')).value).toEqual(jasmine.any(Blob));
        expect(run(service.vehicleDocumentFile('d-1006', 'd-1001-car-1', 'vehicle_insurance')).error!.error.errorCode).toBe('DRIVER_VEHICLE_NOT_FOUND');
        expect(run(service.vehicleDocumentFile('d-1006', 'd-1006-car-2', 'driving_license')).error!.error.errorCode).toBe('DRIVER_DOCUMENT_TYPE_INVALID');
      }));

      it('sets another car\'s category and logs it; the active car stays as it was', fakeAsync(() => {
        expect(run(service.setCarCategory('d-1006', 'd-1006-car-3', 'luxury')).error!.error.errorCode).toBe('CATEGORY_NOT_AVAILABLE');
        expect(run(service.setCarCategory('d-1006', 'd-1006-car-3', 'family_xl')).error).toBeUndefined();
        const d = detail('d-1006');
        expect(d.cars[2].vehicle.categoryKey).toBe('family_xl');
        expect(d.cars[2].canChoose).toBeTrue();
        expect(d.vehicle?.categoryKey).toBe('economy');
        expect(d.decisions[0]).toEqual(jasmine.objectContaining({ action: 'set_vehicle_category', categoryKey: 'family_xl' }));
        expect(run(service.setCarCategory('d-1006', 'nope', 'economy')).error!.error.errorCode).toBe('DRIVER_VEHICLE_NOT_FOUND');
      }));

      it('an add needs a category, then joins the cars not active; the captain\'s status does not change', fakeAsync(() => {
        service.startVehicleChange('d-1005', 'add', null, car, ['vehicle_insurance', 'vehicle_front']);
        expect(detail('d-1005').vehicleChange?.kind).toBe('add');
        expect(run(service.approveVehicleChange('d-1005')).error!.error.errorCode).toBe('DRIVER_VEHICLE_CATEGORY_REQUIRED');
        expect(run(service.approveVehicleChange('d-1005', 'comfort')).error).toBeUndefined();
        const d = detail('d-1005');
        expect(d.cars.length).toBe(2);
        expect(d.cars[1]).toEqual(jasmine.objectContaining({ isActive: false, canChoose: true }));
        expect(d.cars[1].vehicle).toEqual(jasmine.objectContaining({ plateNumber: car.plateNumber, categoryKey: 'comfort' }));
        expect(d.vehicle?.plateNumber).toBe('ح ط ي 6602'); // the active car is untouched
        expect(d.statusKey).toBe('approved');
      }));

      it('refuses an add past 3 cars', fakeAsync(() => {
        service.startVehicleChange('d-1006', 'add', null, car, []);
        expect(run(service.approveVehicleChange('d-1006', 'economy')).error!.error.errorCode).toBe('DRIVER_VEHICLE_LIMIT_REACHED');
        expect(detail('d-1006').cars.length).toBe(3);
      }));

      it('an edit of another car changes that car only, and shows it under review meanwhile', fakeAsync(() => {
        service.startVehicleChange('d-1006', 'edit', 'd-1006-car-2',
          { plateNumber: 'ر س ص 9012', make: 'هيونداي', model: 'سوناتا', color: 'أسود', year: 2021 }, ['vehicle_insurance']);
        const before = detail('d-1006');
        expect(before.vehicleChange?.vehicleId).toBe('d-1006-car-2');
        expect(before.cars[1].cannotChooseReason).toBe('change_pending');
        expect(before.cars[1].canRemove).toBeFalse();
        expect(run(service.approveVehicleChange('d-1006')).error).toBeUndefined();
        const after = detail('d-1006');
        expect(after.cars[1].documents.find((x) => x.type === 'vehicle_insurance')?.isExpired).toBeFalse();
        expect(after.cars[1].canChoose).toBeTrue();
        expect(after.cars[1].vehicle.categoryKey).toBe('comfort'); // an edit keeps its category
        expect(after.vehicle?.plateNumber).toBe('ك ل م 8814');
      }));
    });
  });
});

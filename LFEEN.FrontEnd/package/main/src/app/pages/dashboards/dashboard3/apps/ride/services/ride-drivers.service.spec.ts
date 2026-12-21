import { HttpErrorResponse, provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed, fakeAsync, tick } from '@angular/core/testing';
import { Observable } from 'rxjs';
import { environment } from '../../../../../../../environments/environment';
import { RideDriverDetail, RideDriverPage } from '../interfaces/ride-drivers.model';
import { toDriverDetail, toDriverPage, toServiceStatus } from '../utils/ride-drivers-normalize';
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
});

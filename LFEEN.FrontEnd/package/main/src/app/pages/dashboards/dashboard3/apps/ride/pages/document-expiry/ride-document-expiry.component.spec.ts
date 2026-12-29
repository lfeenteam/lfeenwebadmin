import { ComponentFixture, TestBed } from '@angular/core/testing';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { of, throwError } from 'rxjs';
import { RideExpiringDocument, RideExpiryPage, RideExpiryQuery } from '../../interfaces/ride-admin-screens.model';
import { RideDocumentExpiryApi } from '../../services/ride-document-expiry.service';
import { RideDocumentExpiryComponent } from './ride-document-expiry.component';

const doc = (o: Partial<RideExpiringDocument> = {}): RideExpiringDocument => ({
  driverId: 'd1', driverNameAr: 'ماجد', driverNameEn: 'Majed', plateNumber: null, documentTypeKey: 'driving_license',
  expiresOn: '2026-12-20', daysLeft: -9, isExpired: true, vehicleId: null, hasPendingRenewal: false, isOnline: false, cityZoneCode: 'riyadh', ...o,
});

const page = (items: RideExpiringDocument[], o: Partial<RideExpiryPage> = {}): RideExpiryPage => ({
  items, pageNumber: 1, pageSize: 20, totalCount: items.length, totalPages: items.length ? 1 : 0,
  expiredCount: items.filter((d) => d.isExpired).length, expiringSoonCount: items.filter((d) => !d.isExpired).length, ...o,
});

describe('RideDocumentExpiryComponent (TAS-3728)', () => {
  let fixture: ComponentFixture<RideDocumentExpiryComponent>;
  let calls: RideExpiryQuery[];
  let answer: (q: RideExpiryQuery) => ReturnType<RideDocumentExpiryApi['list']>;

  const el = (): HTMLElement => fixture.nativeElement;
  /** The list requests (the count requests use pageSize 1). */
  const listCalls = () => calls.filter((q) => q.pageSize !== 1);

  function setup() {
    calls = [];
    const api: RideDocumentExpiryApi = {
      list: (q) => { calls.push(q); return answer(q); },
      zones: () => of([{ code: 'riyadh', nameAr: 'الرياض', nameEn: 'Riyadh' }, { code: 'jeddah', nameAr: 'جدة', nameEn: 'Jeddah' }]),
    };
    TestBed.configureTestingModule({
      imports: [RideDocumentExpiryComponent, TranslateModule.forRoot(), TablerIconsModule.pick({})],
      providers: [{ provide: RideDocumentExpiryApi, useValue: api }],
    });
    fixture = TestBed.createComponent(RideDocumentExpiryComponent);
    fixture.detectChanges();
  }

  beforeEach(() => {
    answer = (q) => of(q.withinDays === 0
      ? page([doc()])
      : page([doc(), doc({ driverId: 'd2', daysLeft: 3, isExpired: false, isOnline: true, hasPendingRenewal: true, documentTypeKey: 'vehicle_inspection' })]));
  });

  it('opens on the expired tab (withinDays 0) and counts each window on the server', () => {
    setup();
    expect(listCalls()[0]).toEqual(jasmine.objectContaining({ withinDays: 0, type: null, city: null, pageNumber: 1 }));
    expect(calls.filter((q) => q.pageSize === 1).map((q) => q.withinDays).sort()).toEqual([0, 30, 7]);
    const c = fixture.componentInstance.counts();
    expect(c?.tabs).toEqual({ expired: 1, within7: 2, within30: 2 });
    expect(c?.soon7).toBe(1);
  });

  it('a tab asks its own window; the filters go to the API as type and city', () => {
    setup();
    const cmp = fixture.componentInstance;
    cmp.setBucket('within30');
    expect(listCalls().at(-1)?.withinDays).toBe(30);
    cmp.setDocType('vehicle_inspection');
    cmp.setZone('jeddah');
    expect(listCalls().at(-1)).toEqual(jasmine.objectContaining({ withinDays: 30, type: 'vehicle_inspection', city: 'jeddah', pageNumber: 1 }));
    cmp.setDocType('national_id'); // not tracked: never sent (the API answers 400)
    expect(listCalls().at(-1)?.type).toBeNull();
  });

  it('shows the online state and a renewal under review from the API row', () => {
    setup();
    fixture.componentInstance.setBucket('within7');
    fixture.detectChanges();
    const rows = el().querySelectorAll('tbody tr');
    expect(rows.length).toBe(2);
    expect(rows[1].textContent).toContain('d3.ride.screens.expiry.online');
    expect(rows[1].textContent).toContain('d3.ride.screens.expiry.renewalPending');
    expect(rows[0].textContent).toContain('d3.ride.screens.expiry.offline');
    expect(fixture.componentInstance.docTypes).toEqual(['driving_license', 'vehicle_registration', 'vehicle_insurance', 'vehicle_inspection']);
    // A menu pill (like the captains page), not the browser's own select.
    expect(el().querySelector('select')).toBeNull();
    expect(el().querySelector('[data-filter-pill="type"]')).not.toBeNull();
    expect(el().querySelector('[data-filter-pill="zone"]')).not.toBeNull();
  });

  it('pages on the server', () => {
    answer = () => of(page([doc()], { totalCount: 45, totalPages: 3 }));
    setup();
    fixture.componentInstance.goToPage(2);
    expect(listCalls().at(-1)?.pageNumber).toBe(2);
    fixture.componentInstance.goToPage(9);
    expect(listCalls().at(-1)?.pageNumber).toBe(3);
  });

  it('an error shows the retry block, not an empty list', () => {
    answer = () => throwError(() => new Error('500'));
    setup();
    fixture.detectChanges();
    expect(fixture.componentInstance.status()).toBe('error');
    expect(el().querySelector('[role="alert"]')).not.toBeNull();
  });
});

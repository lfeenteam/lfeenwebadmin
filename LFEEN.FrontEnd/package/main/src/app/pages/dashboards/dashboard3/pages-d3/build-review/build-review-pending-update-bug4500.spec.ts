import { TestBed } from '@angular/core/testing';
import { provideHttpClient } from '@angular/common/http';
import { provideHttpClientTesting } from '@angular/common/http/testing';
import { ActivatedRoute, convertToParamMap, provideRouter } from '@angular/router';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ToastrService } from 'ngx-toastr';
import { of } from 'rxjs';

import { TABLER_ICONS } from 'src/app/icon/tabler-icons';
import { BuildingReviewService } from '../../services/building-review.service';
import { UnitsService } from '../../services/units.service';
import { PermissionService } from '../../services/permission.service';
import { PageTitleOverrideService } from '../../services/page-title-override.service';
import { PageBreadcrumbTrailService } from '../../services/page-breadcrumb-trail.service';
import { PageBackOverrideService } from '../../services/page-back-override.service';
import { CopyService } from '../../services/copy.service';
import {
  PropertyBasicDataResponse,
  PropertyBasicDataSnapshot,
  PropertyDetailResponse,
  SectionDecisionStatus
} from '../../interfaces/building-card.model';
import { BuildReviewComponent } from './build-review.component';
import { ReviewBasicInfoComponent } from './review-basic-info/review-basic-info.component';

/**
 * BUG-4500: reviewing a host's edit of a published building (backend BUG-4285).
 *  1. Header badge: overallStatus HasPendingChanges → "Published — update pending review",
 *     not the default "Pending administrative review".
 *  2. A PendingUpdate section reads "Update pending review", not "Not reviewed yet" — while
 *     progress, gating and "next" still treat it as pending.
 *  3. Basic data: current (published) values beside the new ones, changed blocks highlighted.
 * Everything else must behave exactly as before.
 */
describe('BUG-4500 pending update of a published building', () => {
  const ID = 'PRP-4500';

  const commonProviders = () => [
    provideRouter([]),
    provideNoopAnimations(),
    provideHttpClient(),
    provideHttpClientTesting(),
    { provide: ToastrService, useValue: { success: () => {}, error: () => {}, warning: () => {} } },
    { provide: PermissionService, useValue: { has: () => true } },
    { provide: PageTitleOverrideService, useValue: { set: () => {}, clear: () => {} } },
    { provide: PageBreadcrumbTrailService, useValue: { set: () => {}, clear: () => {} } },
    { provide: PageBackOverrideService, useValue: { set: () => {}, clear: () => {} } },
    { provide: CopyService, useValue: { copy: () => true } },
  ];

  // ── 1 + 2: the building review page ──────────────────────────────────────
  describe('BuildReviewComponent', () => {
    const section = (decision: SectionDecisionStatus) => ({ decision, rejectionReason: null, reviewedAt: null });

    const detail = (overallStatus: string, sections: Partial<Record<'basic' | 'photos' | 'location' | 'terms' | 'license', SectionDecisionStatus>> = {},
                    extra: Partial<PropertyDetailResponse> = {}): PropertyDetailResponse => ({
      propertyId: 1, externalId: ID, name: 'برج النخيل', accountId: 'a', accountName: 'Host', accountLogoUrl: null,
      businessType: 'RegisteredEntity', propertyTypeName: 'Hotel', mainPhotoUrl: null, totalUnits: 3,
      region: null, city: null, district: null, streetName: null, buildingNumber: null, postalCode: null,
      formattedAddress: null, latitude: null, longitude: null,
      overallStatus: overallStatus as PropertyDetailResponse['overallStatus'], finalNotes: null,
      createdAt: '', updatedAt: '',
      basicDataSection: section(sections.basic ?? 'Approved'),
      photosSection: section(sections.photos ?? 'Approved'),
      locationSection: section(sections.location ?? 'Approved'),
      termsSection: section(sections.terms ?? 'Approved'),
      licenseSection: section(sections.license ?? 'Approved'),
      photosApprovedCount: 0, photosMinRequired: 0, completedSections: 0, progressPercentage: 0,
      canFinalApprove: false, isDisplayed: true, ...extra,
    } as PropertyDetailResponse);

    function render(data: PropertyDetailResponse, tab = '') {
      TestBed.configureTestingModule({
        imports: [BuildReviewComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
        providers: [
          ...commonProviders(),
          {
            provide: ActivatedRoute, useValue: {
              snapshot: { paramMap: convertToParamMap({ id: ID }), queryParamMap: convertToParamMap(tab ? { tab } : {}) },
              queryParamMap: of(convertToParamMap(tab ? { tab } : {})),
            }
          },
          { provide: BuildingReviewService, useValue: { getPropertyById: () => of(data), reload: () => {}, setTab: () => {} } },
          { provide: UnitsService, useValue: { countPendingUnits: () => of(0) } },
        ],
      });
      const fixture = TestBed.createComponent(BuildReviewComponent);
      fixture.detectChanges();
      return { fixture, cmp: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
    }

    it('HasPendingChanges → header badge "published — update pending review"', () => {
      const { fixture, cmp, el } = render(detail('HasPendingChanges', { basic: 'PendingUpdate' }));
      expect(cmp.headerStatusConfig.labelKey).toBe('d3.buildReview.status.publishedWithPendingChanges');
      expect(cmp.headerStatusConfig.mod).toBe('pending');
      expect(el.textContent).toContain('d3.buildReview.status.publishedWithPendingChanges');
      expect(el.textContent).not.toContain('d3.buildReview.status.adminReviewLabel');
      fixture.destroy();
    });

    it('the badge wins over ?tab=pendingChanges / new (it follows the real status)', () => {
      const { fixture, cmp } = render(detail('HasPendingChanges', { basic: 'PendingUpdate' }), 'new');
      expect(cmp.headerStatusConfig.labelKey).toBe('d3.buildReview.status.publishedWithPendingChanges');
      fixture.destroy();
    });

    it('PendingUpdate section card → "update pending review", other sections unchanged', () => {
      const { fixture, cmp, el } = render(detail('HasPendingChanges', { basic: 'PendingUpdate' }));
      const basic = cmp.reviewSections[0];
      expect(basic.status).toBe('pending');
      expect(basic.hasUpdate).toBeTrue();
      expect(cmp.sectionStatusKey(basic)).toBe('d3.buildReview.sections.statusPendingUpdate');
      expect(cmp.sectionNoteKey(basic)).toBe('d3.buildReview.layout.pendingUpdateNote');
      expect(cmp.sectionStatusMod(basic)).toBe('pending');

      const statuses = Array.from(el.querySelectorAll('.br-sec-status')).map(e => e.textContent!.trim());
      expect(statuses[0]).toBe('d3.buildReview.sections.statusPendingUpdate');
      expect(statuses.slice(1).every(s => s === 'd3.buildReview.sections.statusAccepted')).toBeTrue();
      expect(el.textContent).not.toContain('d3.buildReview.layout.pendingNote');
      fixture.destroy();
    });

    it('a PendingUpdate section still counts as not reviewed: progress, "next" and final approval unchanged', () => {
      const { fixture, cmp } = render(detail('HasPendingChanges', { basic: 'PendingUpdate' }));
      expect(cmp.completedCount).toBe(4);
      expect(cmp.allSectionsComplete).toBeFalse();
      expect(cmp.nextSectionIndex).toBe(0);
      expect(cmp.isFinalSuccess).toBeFalse();
      expect(cmp.viewOnly).toBeFalse();
      fixture.destroy();
    });

    it('deciding the section clears the "update" label', () => {
      const { fixture, cmp } = render(detail('HasPendingChanges', { basic: 'PendingUpdate' }));
      cmp.onSectionApproved(0, { propertyId: 1, section: 'BasicData', decision: 'Approved', overallStatus: 'Approved' });
      expect(cmp.reviewSections[0].hasUpdate).toBeFalse();
      expect(cmp.sectionStatusKey(cmp.reviewSections[0])).toBe('d3.buildReview.sections.statusAccepted');
      fixture.destroy();
    });

    it('UNCHANGED: a new building (Pending sections) still reads "not reviewed yet" / "pending review"', () => {
      const { fixture, cmp, el } = render(detail('UnderReview', { basic: 'Pending', photos: 'Pending' }, { isDisplayed: false }));
      expect(cmp.headerStatusConfig.labelKey).toBe('d3.buildReview.status.adminReviewLabel');
      expect(cmp.reviewSections[0].hasUpdate).toBeFalse();
      expect(cmp.sectionStatusKey(cmp.reviewSections[0])).toBe('d3.buildReview.sections.statusPending');
      expect(cmp.sectionNoteKey(cmp.reviewSections[0])).toBe('d3.buildReview.layout.pendingNote');
      expect(cmp.sectionStatusMod(cmp.reviewSections[0])).toBe('draft');
      expect(el.textContent).not.toContain('d3.buildReview.sections.statusPendingUpdate');
      fixture.destroy();
    });

    it('UNCHANGED: the other header statuses', () => {
      const cases: [string, boolean, string, string][] = [
        ['Approved', true, '', 'd3.buildReview.status.adopted'],
        ['Approved', false, '', 'd3.buildReview.status.readyToPublish'],
        ['Rejected', false, '', 'd3.buildReview.status.rejected'],
        ['Banned', true, '', 'd3.listingBan.card.badge'],
        ['', false, '', 'd3.buildReview.status.draftLabel'],
        ['Pending', false, 'new', 'd3.buildReview.status.newLabel'],
        ['UnderReview', false, '', 'd3.buildReview.status.adminReviewLabel'],
        ['PendingAfterRejection', false, '', 'd3.buildReview.status.adminReviewLabel'],
      ];
      const getter = Object.getOwnPropertyDescriptor(BuildReviewComponent.prototype, 'headerStatusConfig')!.get!;
      for (const [overallStatus, isDisplayed, originTab, expected] of cases) {
        expect(getter.call({ overallStatus, isDisplayed, originTab }).labelKey)
          .withContext(`${overallStatus}/${isDisplayed}/${originTab}`).toBe(expected);
      }
    });
  });

  // ── 3: inside the basic-data section ─────────────────────────────────────
  describe('ReviewBasicInfoComponent', () => {
    const published: PropertyBasicDataSnapshot = {
      propertyId: 1, decision: 'PendingUpdate', rejectionReason: null, reviewedAt: null,
      propertyTypeId: 1, propertyTypeName: 'فندق', name: 'برج النخيل', usage: 'Hospitality',
      hasLock: false, hasUnitServices: false,
      availableViewTypes: [{ id: 1, key: 'sea', name: 'إطلالة بحرية' }],
      numberOfFloors: 2, numberOfUnits: 4,
      floors: [
        { id: 10, name: 'الأرضي', unitCount: 2, floorIndex: 0 },
        { id: 11, name: 'الأول', unitCount: 2, floorIndex: 1 },
      ],
      services: [
        { serviceExternalId: 's1', serviceTypeId: 1, serviceTypeNameKey: 'Shopping', displayName: 'Shopping', isFree: false, cost: 5, costType: null },
      ],
      facilities: [
        { facilityId: 1, facilityTypeName: 'مسبح' },
        { facilityId: 2, facilityTypeName: 'واي فاي' },
      ],
      spokenLanguages: null,
    };

    const pendingEdit = (over: Partial<PropertyBasicDataResponse> = {}): PropertyBasicDataResponse => ({
      ...published,
      name: 'برج النخيل الجديد',
      hasUnitServices: true,
      // Same floors with new IDs and another order + one more floor.
      floors: [
        { id: 99, name: 'الأول', unitCount: 2, floorIndex: 1 },
        { id: 98, name: 'الأرضي', unitCount: 2, floorIndex: 0 },
        { id: 97, name: 'الثاني', unitCount: 3, floorIndex: 2 },
      ],
      numberOfFloors: 3,
      services: [
        ...published.services,
        { serviceExternalId: 's2', serviceTypeId: 1, serviceTypeNameKey: 'Shopping', displayName: 'Shopping', isFree: false, cost: 33, costType: null },
      ],
      facilities: [{ facilityId: 50, facilityTypeName: 'واي فاي' }, { facilityId: 51, facilityTypeName: 'موقف سيارات' }],
      hasPendingChanges: true,
      current: published,
      changedFields: ['name', 'hasUnitServices', 'floors', 'services', 'facilities'],
      ...over,
    });

    function render(data: PropertyBasicDataResponse) {
      TestBed.configureTestingModule({
        imports: [ReviewBasicInfoComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
        providers: [
          ...commonProviders(),
          { provide: BuildingReviewService, useValue: { getPropertyBasicData: () => of(data) } },
        ],
      });
      const fixture = TestBed.createComponent(ReviewBasicInfoComponent);
      fixture.componentRef.setInput('building', { district: '' });
      fixture.componentRef.setInput('propertyId', ID);
      fixture.detectChanges();
      return { fixture, cmp: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
    }

    it('shows the banner and one current/new row per changed field', () => {
      const { fixture, cmp, el } = render(pendingEdit());
      expect(cmp.isPendingUpdate).toBeTrue();
      expect(el.querySelector('.bi-update')).not.toBeNull();
      expect(el.textContent).toContain('d3.buildReview.basicInfo.pendingUpdate.banner');
      expect(cmp.changeRows.map(r => r.field)).toEqual(['name', 'hasUnitServices', 'floors', 'services', 'facilities']);

      const name = cmp.changeRows.find(r => r.field === 'name')!;
      expect(name.current).toBe('برج النخيل');
      expect(name.next).toBe('برج النخيل الجديد');

      const services = cmp.changeRows.find(r => r.field === 'hasUnitServices')!;
      expect(services.current).toBe('d3.buildReview.layout.disabled');
      expect(services.next).toBe('d3.buildReview.layout.enabled');
      fixture.destroy();
    });

    it('lists are compared by content: new IDs / order are not a change; same-named services are told apart by price', () => {
      const { fixture, cmp, el } = render(pendingEdit());
      const floors = cmp.changeRows.find(r => r.field === 'floors')!;
      expect(floors.added).toEqual(['الثاني (3)']);
      expect(floors.removed).toEqual([]);
      expect(floors.current).toContain('2');
      expect(floors.next).toContain('3');

      expect(cmp.changeRows.find(r => r.field === 'services')!.added).toEqual(['Shopping · 33']);
      const facilities = cmp.changeRows.find(r => r.field === 'facilities')!;
      expect(facilities.added).toEqual(['موقف سيارات']);
      expect(facilities.removed).toEqual(['مسبح']);

      expect(el.querySelectorAll('.bi-diff__chip.is-added').length).toBe(3);
      expect(el.querySelectorAll('.bi-diff__chip.is-removed').length).toBe(1);
      fixture.destroy();
    });

    it('highlights only the blocks holding a changed field', () => {
      const { fixture, cmp, el } = render(pendingEdit({ changedFields: ['floors'] }));
      expect(cmp.isBlockChanged('floors')).toBeTrue();
      expect(cmp.isBlockChanged('identity')).toBeFalse();
      expect(cmp.isBlockChanged('amenities')).toBeFalse();
      expect(el.querySelectorAll('.bi-card--changed').length).toBe(1);
      fixture.destroy();
    });

    it('a field name it does not know is still listed (by its name)', () => {
      const { fixture, cmp } = render(pendingEdit({ changedFields: ['NAME', 'somethingNew', 'name'] }));
      expect(cmp.changeRows.length).toBe(2);
      expect(cmp.changeRows[0].field).toBe('name');
      expect(cmp.changeRows[1]).toEqual(jasmine.objectContaining({ field: null, rawField: 'somethingNew' }));
      fixture.destroy();
    });

    it('hasPendingChanges with an empty changedFields → banner + "no differences" note', () => {
      const { fixture, cmp, el } = render(pendingEdit({ changedFields: [] }));
      expect(cmp.changeRows).toEqual([]);
      expect(el.textContent).toContain('d3.buildReview.basicInfo.pendingUpdate.noFieldChanges');
      expect(el.querySelector('.bi-card--changed')).toBeNull();
      fixture.destroy();
    });

    it('UNCHANGED: no edit (false / null / []) → page exactly as before', () => {
      const { fixture, cmp, el } = render({ ...published, decision: 'Pending', hasPendingChanges: false, current: null, changedFields: [] });
      expect(cmp.isPendingUpdate).toBeFalse();
      expect(cmp.changeRows).toEqual([]);
      expect(el.querySelector('.bi-update')).toBeNull();
      expect(el.querySelector('.bi-card--changed')).toBeNull();
      fixture.destroy();
    });

    it('UNCHANGED: an older backend without the new fields', () => {
      const { fixture, cmp, el } = render({ ...published, decision: 'Pending' });
      expect(cmp.isPendingUpdate).toBeFalse();
      expect(el.querySelector('.bi-update')).toBeNull();
      fixture.destroy();
    });
  });
});

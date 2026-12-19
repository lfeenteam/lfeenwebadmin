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
import { PropertyDetailResponse } from '../../interfaces/building-card.model';
import { BuildReviewComponent } from './build-review.component';

/**
 * BUG-4506: on 768–1439 the header fact cards ("Operator", "Building type") were squeezed into
 * three viewport-based columns and their values were cut to "Pr…" / "K…" by a one-line ellipsis
 * with no title. The grid now follows the hero column's width, values wrap (up to 3 lines) instead
 * of a one-line ellipsis, and each value carries its full text as a title.
 */
describe('BUG-4506 build-review header facts are readable', () => {
  const section = { decision: 'Pending', rejectionReason: null, reviewedAt: null };
  const base = {
    propertyId: 30, externalId: 'PRP-4506', name: 'Ora Mountain Hotel', accountId: 'a', accountName: 'Khalid',
    accountLogoUrl: null, businessType: 'RegisteredEntity', propertyTypeName: 'Private hospitality facility',
    mainPhotoUrl: null, totalUnits: 4,
    region: null, city: null, district: null, streetName: null, buildingNumber: null, postalCode: null,
    formattedAddress: null, latitude: null, longitude: null, overallStatus: 'PendingReview', finalNotes: null,
    createdAt: '', updatedAt: '',
    basicDataSection: section, photosSection: section, locationSection: section, termsSection: section, licenseSection: section,
    photosApprovedCount: 0, photosMinRequired: 0, completedSections: 0, progressPercentage: 0,
    canFinalApprove: false, isDisplayed: true,
  };

  function render(overrides: Partial<typeof base> = {}) {
    const detail = { ...base, ...overrides } as unknown as PropertyDetailResponse;
    TestBed.configureTestingModule({
      imports: [BuildReviewComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
      providers: [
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
        {
          provide: ActivatedRoute, useValue: {
            snapshot: { paramMap: convertToParamMap({ id: 'PRP-4506' }), queryParamMap: convertToParamMap({}) },
            queryParamMap: of(convertToParamMap({})),
          }
        },
        { provide: BuildingReviewService, useValue: { getPropertyById: () => of(detail), reload: () => {}, setTab: () => {} } },
        { provide: UnitsService, useValue: { countPendingUnits: () => of(0) } },
      ],
    });
    const fixture = TestBed.createComponent(BuildReviewComponent);
    fixture.detectChanges();
    return { fixture, cmp: fixture.componentInstance, el: fixture.nativeElement as HTMLElement };
  }

  const values = (el: HTMLElement) => Array.from(el.querySelectorAll<HTMLElement>('.br-fact__val'));

  it('operator and building type carry the full value as a title', () => {
    const { fixture, cmp, el } = render();
    const [operator, type] = values(el);
    expect(operator).withContext('operator value').toBeTruthy();
    expect(type).withContext('building type value').toBeTruthy();
    expect(operator.getAttribute('title')).toBe(cmp.building.organization);
    expect(operator.textContent!.trim()).toBe(cmp.building.organization);
    expect(type.getAttribute('title')).toBe('Private hospitality facility');
    expect(type.textContent!.trim()).toBe('Private hospitality facility');
    fixture.destroy();
  });

  it('values wrap instead of a one-line ellipsis', () => {
    const { fixture, el } = render();
    for (const v of values(el)) {
      expect(v.classList.contains('tw-truncate')).withContext('no single-line truncate').toBeFalse();
      expect(v.classList.contains('tw-line-clamp-3')).toBeTrue();
      expect(v.classList.contains('tw-break-words')).toBeTrue();
    }
    fixture.destroy();
  });

  it('facts grid sizes by the card width, not a fixed 3 columns per viewport', () => {
    const { fixture, el } = render();
    const grid = el.querySelector<HTMLElement>('.br-facts')!;
    expect(grid).toBeTruthy();
    expect(grid.className).not.toContain('sm:tw-grid-cols-3');
    expect(grid.className).toContain('sm:tw-grid-cols-[repeat(auto-fit,minmax(170px,1fr))]');
    expect(grid.querySelectorAll('.br-fact').length).toBe(3);
    fixture.destroy();
  });

  it('no operator → shows the dash without an empty title', () => {
    const { fixture, cmp, el } = render();
    cmp.building.organization = '';
    fixture.detectChanges();
    const [operator] = values(el);
    expect(operator.textContent!.trim()).toBe('—');
    expect(operator.hasAttribute('title')).toBeFalse();
    fixture.destroy();
  });

  it('Arabic type value is also titled', () => {
    const { fixture, el } = render({ propertyTypeName: 'مرفق ضيافة خاص' });
    const type = values(el)[1];
    expect(type.getAttribute('title')).toBe('مرفق ضيافة خاص');
    fixture.destroy();
  });
});

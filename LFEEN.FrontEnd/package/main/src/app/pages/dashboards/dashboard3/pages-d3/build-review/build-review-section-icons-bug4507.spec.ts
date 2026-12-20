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
import { StatsRowComponent } from '../team-management/components/stats-row/stats-row.component';

/**
 * BUG-4507: section icons (photos / terms / license) and the team-management stat icons
 * were <img> SVGs with a fixed #111110 stroke — invisible on the dark-mode icon box.
 * They are now tabler icons that inherit the box's theme colour (currentColor).
 */
const exportName = (name: string) =>
  'Icon' + name.toLowerCase().replace(/(?:^\w|\b\w)/g, c => c.toUpperCase()).replace(/[-_]/g, '');

describe('BUG-4507 theme-coloured section and stat icons', () => {
  const picked = TABLER_ICONS as unknown as Record<string, string>;

  describe('BuildReviewComponent section cards', () => {
    const section = { decision: 'Approved', rejectionReason: null, reviewedAt: null };
    const detail = {
      propertyId: 1, externalId: 'PRP-4507', name: 'B', accountId: 'a', accountName: 'Host', accountLogoUrl: null,
      businessType: 'RegisteredEntity', propertyTypeName: 'Hotel', mainPhotoUrl: null, totalUnits: 1,
      region: null, city: null, district: null, streetName: null, buildingNumber: null, postalCode: null,
      formattedAddress: null, latitude: null, longitude: null, overallStatus: 'PendingReview', finalNotes: null,
      createdAt: '', updatedAt: '',
      basicDataSection: section, photosSection: section, locationSection: section, termsSection: section, licenseSection: section,
      photosApprovedCount: 0, photosMinRequired: 0, completedSections: 0, progressPercentage: 0,
      canFinalApprove: false, isDisplayed: true,
    } as unknown as PropertyDetailResponse;

    function render() {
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
              snapshot: { paramMap: convertToParamMap({ id: 'PRP-4507' }), queryParamMap: convertToParamMap({}) },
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

    it('every section uses a registered tabler icon, none a static SVG file', () => {
      const { fixture, cmp } = render();
      const icons = cmp.reviewSections.map(s => s.tablerIcon);
      expect(icons).toEqual(['clipboard-list', 'photo', 'map-pin', 'file-text', 'license']);
      expect(cmp.reviewSections.every(s => !s.iconUrl)).toBeTrue();
      for (const name of icons) expect(picked[exportName(name!)]).withContext(name!).toBeTruthy();
      fixture.destroy();
    });

    it('section cards render inline SVG (currentColor), not <img>', () => {
      const { fixture, el } = render();
      const cards = Array.from(el.querySelectorAll('.br-sec'));
      expect(cards.length).toBeGreaterThan(0);
      for (const card of cards) {
        expect(card.querySelector('img')).toBeNull();
        expect(card.querySelector('i-tabler svg')).not.toBeNull();
      }
      fixture.destroy();
    });
  });

  describe('team-management StatsRowComponent', () => {
    const icons = ['users', 'archive', 'user-check', 'clock-hour-4'];

    it('all stat icon names are registered', () => {
      for (const name of icons) expect(picked[exportName(name)]).withContext(name).toBeTruthy();
    });

    it('renders them as inline SVG inside the coloured wrapper', () => {
      TestBed.configureTestingModule({
        imports: [StatsRowComponent, TranslateModule.forRoot(), TablerIconsModule.pick(TABLER_ICONS)],
        providers: [provideNoopAnimations()],
      });
      const fixture = TestBed.createComponent(StatsRowComponent);
      fixture.componentInstance.stats = icons.map(icon => ({ label: 'x', value: 1, icon, color: 'primary' as const, valueColor: '' }));
      fixture.detectChanges();
      const wrappers = Array.from((fixture.nativeElement as HTMLElement).querySelectorAll('.stat-icon-wrapper'));
      expect(wrappers.length).toBe(icons.length);
      for (const w of wrappers) {
        expect(w.querySelector('img')).toBeNull();
        expect(w.querySelector('i-tabler svg')).not.toBeNull();
      }
      fixture.destroy();
    });
  });
});

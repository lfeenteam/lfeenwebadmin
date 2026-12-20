import { Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { BuildingWithUnits } from '../../../interfaces/unit-card.model';
import { ViewMode } from '../../../interfaces/dashboard-sub-header.model';
import { UnitCardComponent } from './unit-card/unit-card.component';
import { UnitCardReviewComponent } from './unit-card-review/unit-card-review.component';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { BannedListingCardComponent } from 'src/app/components/dashboard3/ban-listing/banned-listing-card/banned-listing-card.component';
import { UnitsService } from '../../../services/units.service';
import { AppPluralPipe } from 'src/app/pipes/app-plural.pipe';

const UNIT_COUNT_TABS = ['draft', 'published', 'new', 'underReview', 'rejected', 'pendingChanges', 'banned'];

@Component({
  selector: 'app-cards-units',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, UnitCardComponent, UnitCardReviewComponent, DashboardEmptyComponent, BannedListingCardComponent, AppPluralPipe],
  templateUrl: './cards-units.component.html',
  styleUrl: './cards-units.component.scss'
})
export class CardsUnitsComponent {
  @Input() buildings: BuildingWithUnits[] = [];
  @Input() isReviewTab: boolean = false;
  @Input() viewMode: ViewMode = 'grid';
  /** A search or filter is applied, so an empty list means "no matches", not "no units". */
  @Input() hasFilters = false;
  @Output() clearFilters = new EventEmitter<void>();
  @Input() activeTab: string = 'published';

  private unitsService = inject(UnitsService);

  /** BUG-4068: image URLs (building photo / account logo) that failed to load fall back to
   *  initials / the store icon, like the buildings page. Keyed by URL so a replaced image is tried again. */
  private brokenImages = new Set<string>();

  canShowImage(url: string | null | undefined): boolean {
    return !!url && !this.brokenImages.has(url);
  }

  onImageError(url: string | null | undefined): void {
    if (url) this.brokenImages.add(url);
  }

  get isBannedTab(): boolean {
    return this.activeTab === 'banned';
  }

  onBanChanged(): void {
    this.unitsService.reload();
  }

  constructor(
    private router: Router,
    private route: ActivatedRoute,
    private translate: TranslateService
  ) {}

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  /** The building header counts this tab's units, so it names their status — not always "published" (BUG-2421). */
  get unitsCountKey(): string {
    const tab = UNIT_COUNT_TABS.includes(this.activeTab) ? this.activeTab : 'published';
    return `d3.allUnits.cardsUnits.unitsCount.${tab}`;
  }

  get emptyTitleKey(): string {
    return `d3.emptyState.units.${this.activeTab}.title`;
  }

  get emptyDescKey(): string {
    return `d3.emptyState.units.${this.activeTab}.desc`;
  }

  goToBuildReview(buildingId: string): void {
    this.router.navigate(['../build-review', buildingId], { relativeTo: this.route });
  }
  goToAccountReview(accountId: string | undefined): void {
    if (!accountId) return;
    const lang = this.router.url.split('/')[1] || 'ar';
    this.router.navigate([lang, 'd3', 'account-management', 'review', accountId]);
  }

  getLocationLabel(building: BuildingWithUnits): string {
  const district = building.units.find(u => u.district)?.district;
  return district ?? building.location;
}

  getAccountStatusKey(building: BuildingWithUnits): string {
    switch (building.accountStatus) {
      case 'Approved': return 'd3.allUnits.cardsUnits.account.status.approved';
      case 'Rejected': return 'd3.allUnits.cardsUnits.account.status.rejected';
      default:         return 'd3.allUnits.cardsUnits.account.status.pending';
    }
  }

  getAccountStatusClass(building: BuildingWithUnits): string {
    switch (building.accountStatus) {
      case 'Approved': return 'account-chip--approved';
      case 'Rejected': return 'account-chip--rejected';
      default:         return 'account-chip--pending';
    }
  }
}

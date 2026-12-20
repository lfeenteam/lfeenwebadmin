import { Component, Input, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { Router, ActivatedRoute } from '@angular/router';
import { RowLinkService } from 'src/app/services/row-link.service';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { UnitCardItem } from '../../../../interfaces/unit-card.model';
import { ViewMode } from '../../../../interfaces/dashboard-sub-header.model';
import { BanListingButtonComponent } from 'src/app/components/dashboard3/ban-listing/ban-listing-button/ban-listing-button.component';
import { CatalogIconComponent } from 'src/app/components/dashboard3/catalog-icon/catalog-icon.component';
import { UnitsService } from '../../../../services/units.service';

@Component({
  selector: 'app-unit-card-review',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, BanListingButtonComponent, CatalogIconComponent],
  templateUrl: './unit-card-review.component.html',
  styleUrl: './unit-card-review.component.scss'
})
export class UnitCardReviewComponent {
  @Input() unit!: UnitCardItem;
  @Input() forceUnderReviewStyle: boolean = false;
  @Input() buildingId!: string;
  @Input() viewMode: ViewMode = 'grid';
  @Input() activeTab = '';
  /** Only unit of its building: laid out as one wide card instead of a lone small one. */
  @Input() wide = false;
  /** Position in the grid, for the staggered entrance. */
  @Input() index = 0;

  private unitsService = inject(UnitsService);
  private rowLinks = inject(RowLinkService);

  constructor(
    private router: Router,
    private route: ActivatedRoute,
    private translate: TranslateService
  ) {}

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  get isLockedDisplay(): boolean {
    return this.unit.status === 'stopped' && !this.forceUnderReviewStyle;
  }

  /** Pill colour for the card's status. */
  get tone(): 'ok' | 'warn' | 'bad' | 'mute' {
    switch (this.unit.status) {
      case 'active':  return 'ok';
      case 'banned':  return 'bad';
      case 'draft':
      case 'stopped': return 'mute';
      default:        return 'warn';
    }
  }

  get badgeConfig(): { labelKey: string; mod: string } {
    switch (this.unit.status) {
      case 'active':         return { labelKey: 'd3.allUnits.unitCard.statusApproved',      mod: 'active'         };
      case 'draft':           return { labelKey: 'd3.allUnits.unitCard.statusDraft',         mod: 'draft'          };
      case 'stopped':        return { labelKey: 'd3.allUnits.unitCard.statusStopped',        mod: 'stopped'        };
      case 'pending':        return { labelKey: 'd3.allUnits.unitCard.statusPending',        mod: 'pending'        };
      case 'underReview':    return { labelKey: 'd3.allUnits.unitCard.statusUnderReview',    mod: 'underReview'    };
      case 'pendingChanges': return { labelKey: 'd3.allUnits.unitCard.statusPendingChanges', mod: 'pendingChanges' };
      case 'pendingAfterRejection': return { labelKey: 'd3.allUnits.unitCard.statusPendingAfterRejection', mod: 'pendingAfterRejection' };
      case 'banned':         return { labelKey: 'd3.listingBan.card.badge',                   mod: 'stopped'        };
    }
  }

  get servicesPricingKey(): string {
    return this.unit.servicesPricingType === 'free'
      ? 'd3.allUnits.unitCard.servicesFree'
      : 'd3.allUnits.unitCard.servicesPaid';
  }

  get isFreeServices(): boolean {
    return this.unit.servicesPricingType === 'free';
  }

  private reviewTree() {
    return this.router.createUrlTree(['../unit-review', this.buildingId, this.unit.id], {
      relativeTo: this.route,
      queryParams: this.activeTab ? { tab: this.activeTab } : {}
    });
  }

  /** The unit's real address, for its link (BUG-4026); none while the card is locked. */
  get reviewHref(): string | null {
    return this.isLockedDisplay ? null : this.rowLinks.href(this.reviewTree());
  }

  goToReview(event?: Event): void {
    this.rowLinks.open(this.reviewTree(), event);
  }

  onBanChanged(): void {
    this.unitsService.reload();
  }
}

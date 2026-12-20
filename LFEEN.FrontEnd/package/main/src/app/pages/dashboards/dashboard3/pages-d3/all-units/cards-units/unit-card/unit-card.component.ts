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
  selector: 'app-unit-card',
  standalone: true,
  imports: [CommonModule, TablerIconsModule, TranslateModule, BanListingButtonComponent, CatalogIconComponent],
  templateUrl: './unit-card.component.html',
  styleUrl: './unit-card.component.scss'
})
export class UnitCardComponent {
  @Input() unit!: UnitCardItem;
  @Input() viewMode: ViewMode = 'grid';
  @Input() buildingId = '';
  @Input() activeTab = '';
  /** Only unit of its building: laid out as one wide card instead of a lone small one. */
  @Input() wide = false;
  /** Position in the grid, for the staggered entrance. */
  @Input() index = 0;

  private unitsService = inject(UnitsService);
  private rowLinks = inject(RowLinkService);

  constructor(
    private translate: TranslateService,
    private router: Router,
    private route: ActivatedRoute
  ) {}

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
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

  goToReview(event?: Event): void {
    const tree = this.router.createUrlTree(
      ['../unit-review', this.buildingId, this.unit.id],
      {
        relativeTo: this.route,
        queryParams: { mode: 'view', ...(this.activeTab === 'draft' ? { tab: 'draft' } : {}) }
      }
    );
    // Ctrl/⌘+click or a middle click opens the unit in a new tab (BUG-4026).
    this.rowLinks.open(tree, event);
  }

  onBanChanged(): void {
    this.unitsService.reload();
  }
}

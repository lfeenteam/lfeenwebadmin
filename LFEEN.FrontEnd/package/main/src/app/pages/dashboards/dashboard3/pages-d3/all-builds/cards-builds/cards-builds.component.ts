import { Component, EventEmitter, Input, Output, inject } from '@angular/core';
import { CommonModule } from '@angular/common';
import { ActivatedRoute, Router } from '@angular/router';
import { RowLinkService } from 'src/app/services/row-link.service';
import { TablerIconsModule } from 'angular-tabler-icons';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { BuildingCardItem, BuildingViewMode } from '../../../interfaces/building-card.model';
import { DashboardEmptyComponent } from 'src/app/components/dashboard3/dashboard-empty/dashboard-empty.component';
import { BannedListingCardComponent } from 'src/app/components/dashboard3/ban-listing/banned-listing-card/banned-listing-card.component';
import { BanListingButtonComponent } from 'src/app/components/dashboard3/ban-listing/ban-listing-button/ban-listing-button.component';
import { CatalogIconComponent } from 'src/app/components/dashboard3/catalog-icon/catalog-icon.component';
import { BuildingReviewService } from '../../../services/building-review.service';

type Tone = 'ok' | 'warn' | 'bad' | 'mute';

/**
 * Buildings as photo-led cards or a table. One layout for every tab except "banned"
 * (ban date + reason keep their own card). Review tabs open the review page, the rest
 * open it in view mode — same routes the old card components used.
 */
@Component({
  selector: 'app-cards-builds',
  standalone: true,
  imports: [
    CommonModule,
    TablerIconsModule,
    TranslateModule,
    DashboardEmptyComponent,
    BannedListingCardComponent,
    BanListingButtonComponent,
    CatalogIconComponent
  ],
  templateUrl: './cards-builds.component.html',
  styleUrl: './cards-builds.component.scss'
})
export class CardsBuildsComponent {
  @Input() buildings: BuildingCardItem[] = [];
  @Input() viewMode: BuildingViewMode = 'grid';
  @Input() activeTab: string = 'published';
  /** A search or filter is applied, so an empty list means "no matches", not "no buildings". */
  @Input() hasFilters = false;
  @Output() clearFilters = new EventEmitter<void>();

  private buildingService = inject(BuildingReviewService);
  private router = inject(Router);
  private rowLinks = inject(RowLinkService);
  private route = inject(ActivatedRoute);
  private translate = inject(TranslateService);

  /** Photos that failed to load fall back to initials. */
  private brokenPhotos = new Set<string>();

  onBanChanged(): void {
    this.buildingService.reload();
  }

  get emptyTitleKey(): string {
    return `d3.emptyState.builds.${this.activeTab}.title`;
  }

  get emptyDescKey(): string {
    return `d3.emptyState.builds.${this.activeTab}.desc`;
  }

  get currentDir(): 'rtl' | 'ltr' {
    return this.translate.currentLang === 'en' ? 'ltr' : 'rtl';
  }

  isReview(b: BuildingCardItem): boolean {
    return b.tab === 'new' || b.tab === 'underReview' || b.tab === 'pendingChanges';
  }

  private buildingTree(b: BuildingCardItem) {
    // Review tabs go to the decision page; the others open it read-only.
    return this.router.createUrlTree(['../build-review', b.id], {
      relativeTo: this.route,
      ...(this.isReview(b) ? {} : { queryParams: { mode: 'view' } })
    });
  }

  /** The building's real address, for its link (BUG-4026). */
  buildingHref(b: BuildingCardItem): string {
    return this.rowLinks.href(this.buildingTree(b));
  }

  open(b: BuildingCardItem, event?: Event): void {
    this.rowLinks.open(this.buildingTree(b), event);
  }

  /**
   * Enter on the card/row itself opens it. Enter on a button inside (ban, view) bubbles up here
   * too — that button handles its own action, so ignore it (BUG-4229/4228: it navigated away
   * behind the ban dialog, and Esc then dropped focus on <body>).
   */
  openFromKeyboard(b: BuildingCardItem, event: Event): void {
    if (event.target !== event.currentTarget) return;
    this.open(b);
  }

  statusKey(b: BuildingCardItem): string {
    switch (b.tab) {
      case 'rejected':       return 'd3.allBuilds.buildingCard.statusRejected';
      case 'draft':          return 'd3.allBuilds.buildingCard.statusDraft';
      case 'new':            return 'd3.allBuilds.underReview.newBadge';
      case 'underReview':    return 'd3.allBuilds.underReview.statusLabel';
      case 'pendingChanges': return b.pendingChangesReason === 'pendingAfterRejection'
                               ? 'd3.allBuilds.underReview.pendingAfterRejectionBadge'
                               : 'd3.allBuilds.underReview.pendingChangesBadge';
      default:               return b.status === 'stopped'
                               ? 'd3.allBuilds.buildingCard.statusStopped'
                               : 'd3.allBuilds.buildingCard.statusActive';
    }
  }

  tone(b: BuildingCardItem): Tone {
    if (b.tab === 'rejected') return 'bad';
    if (b.tab === 'draft' || b.status === 'stopped') return 'mute';
    if (this.isReview(b)) return 'warn';
    return 'ok';
  }

  /** Tooltip for statuses that need a word of explanation. */
  statusHint(b: BuildingCardItem): string {
    return b.tab === 'published' && b.status === 'stopped' ? 'd3.allBuilds.layout.stoppedHint' : '';
  }

  hasPhoto(b: BuildingCardItem): boolean {
    return !!b.mainPhotoUrl && !this.brokenPhotos.has(b.id);
  }

  onPhotoError(b: BuildingCardItem): void {
    this.brokenPhotos.add(b.id);
  }

  initials(text: string): string {
    return (text ?? '').trim().slice(0, 2).toUpperCase() || '—';
  }

  /** Bar width, clamped so a bad value never overflows. */
  occupancyWidth(b: BuildingCardItem): number {
    return Math.max(0, Math.min(100, b.occupancy ?? 0));
  }
}

import { Component, EventEmitter, HostListener, Input, Output, computed } from '@angular/core';
import { CommonModule } from '@angular/common';
import { RouterModule } from '@angular/router';
import { TranslateModule, TranslateService } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { PageBreadcrumbCrumb } from '../../../pages/dashboards/dashboard3/services/page-breadcrumb-trail.service';
import { CoreService } from '../../../services/core.service';
import { appLocale } from 'src/app/utils/locale-format.util';
import { TextDirPipe } from 'src/app/pipes/text-dir.pipe';
import { HeaderActionsComponent } from '../header-actions/header-actions.component';
import { TruncateTitleDirective } from '../truncate-title/truncate-title.directive';
import { GlobalSearchTriggerComponent } from '../global-search/global-search-trigger.component';

@Component({
  selector: 'app-dashboard3-page-header',
  standalone: true,
  imports: [CommonModule, RouterModule, TranslateModule, TablerIconsModule, TextDirPipe, HeaderActionsComponent, TruncateTitleDirective, GlobalSearchTriggerComponent],
  templateUrl: './page-header.component.html',
  styleUrl: './page-header.component.scss',
})
export class PageHeaderComponent {
  isOnline = navigator.onLine;
  @Input({ required: true }) titleKey!: string;
  @Input() titleOverride: string | null = null;
  @Input() breadcrumbKey = 'd3.header.platform';
  @Input() breadcrumbRoute: string[] | null = null;
  @Input() breadcrumbQueryParams: Record<string, string> | null = null;
  @Input() extraCrumbs: PageBreadcrumbCrumb[] | null = null;
  @Input() showLive = true;
  @Input() showDate = true;
  @Input() showBack = false;
  @Input() statusBadge: { text: string; color: string } | null = null;
  @Input() actionButton: { text: string; icon?: string; color?: string; action: string } | null = null;
  /** Whether the mobile sidebar drawer is open — drives the ☰ button's aria-expanded. */
  @Input() sidebarOpen = false;

  @Output() sidebarToggle = new EventEmitter<void>();
  @Output() back = new EventEmitter<void>();
  @Output() action = new EventEmitter<string>();

  constructor(private translate: TranslateService, private settings: CoreService) {}

  // Sourced from CoreService's signal (not translate.currentLang) so the
  // header/breadcrumb-arrow direction updates the instant the language
  // changes, instead of waiting on a getter to be re-checked by change
  // detection (which a lang switch doesn't reliably trigger).
  readonly dir = computed(() => this.settings.getOptionsSignal()().dir);
  readonly isRtl = computed(() => this.dir() === 'rtl');

  get currentDate(): string {
    const locale = appLocale(this.translate.currentLang);
    return new Intl.DateTimeFormat(locale, { year: 'numeric', month: 'long', day: 'numeric' }).format(new Date());
  }

  onSidebarToggle(event: Event): void {
    event.stopPropagation();
    this.sidebarToggle.emit();
  }

  onBack(event: Event): void {
    event.stopPropagation();
    this.back.emit();
  }

  onAction(event: Event): void {
    event.stopPropagation();
    if (this.actionButton?.action) {
      this.action.emit(this.actionButton.action);
    }
  }

  @HostListener('window:online')
  onOnline(): void {
    this.isOnline = true;
  }

  @HostListener('window:offline')
  onOffline(): void {
    this.isOnline = false;
  }
}

import {
  AfterViewInit, Component, ElementRef, EventEmitter, Input, NgZone, OnChanges, OnDestroy,
  Output, QueryList, ViewChild, ViewChildren,
} from '@angular/core';
import { CommonModule } from '@angular/common';
import { TranslateModule } from '@ngx-translate/core';
import { TablerIconsModule } from 'angular-tabler-icons';
import { ComplaintTab } from '../../interfaces/complaint.model';
import { RovingFocusDirective } from '../../../../directives/roving-focus.directive';

/**
 * Segmented tab control: a white thumb slides under the active tab. Each tab can show its
 * total once that tab has loaded (counts are null until then, so nothing is guessed).
 */
@Component({
  selector: 'app-complaint-tabs-bar',
  standalone: true,
  imports: [RovingFocusDirective, CommonModule, TranslateModule, TablerIconsModule],
  templateUrl: './complaint-tabs-bar.component.html',
  styleUrl: './complaint-tabs-bar.component.scss'
})
export class ComplaintTabsBarComponent implements AfterViewInit, OnChanges, OnDestroy {
  @Input() activeTab: ComplaintTab = 'customers';
  @Input() counts: Partial<Record<ComplaintTab, number | null>> = {};
  /** BUG-4124: the tabs this admin may open; null shows all of them. */
  @Input() visibleTabs: ComplaintTab[] | null = null;
  @Output() tabChange = new EventEmitter<ComplaintTab>();

  @ViewChild('track') track?: ElementRef<HTMLElement>;
  @ViewChildren('tabBtn') tabButtons?: QueryList<ElementRef<HTMLButtonElement>>;

  readonly tabs: { key: ComplaintTab; labelKey: string }[] = [
    { key: 'hosts',     labelKey: 'd3.complaints.tabs.hosts'     },
    { key: 'customers', labelKey: 'd3.complaints.tabs.customers' },
    { key: 'resolved',  labelKey: 'd3.complaints.tabs.resolved'  },
    { key: 'ratings',   labelKey: 'd3.complaints.tabs.ratings'   },
    { key: 'employees', labelKey: 'd3.complaints.tabs.employees' },
  ];

  /** The tabs actually rendered — the button QueryList follows this list's order. */
  shownTabs = this.tabs;

  thumb = { left: 0, width: 0, ready: false };

  /** Whether tabs are hidden past the start / end edge of the scrolling strip. */
  canScrollStart = false;
  canScrollEnd = false;

  private resizeObserver?: ResizeObserver;
  /**
   * BUG-4484: the tab (and its width) last brought into view. A tab's count arrives after it
   * loads and widens it, so the same tab is revealed again when its width changes — but not on
   * every resize, so a strip the user scrolled by hand stays where they left it.
   */
  private lastRevealed?: { tab: ComplaintTab; width: number };

  constructor(private zone: NgZone) {}

  ngAfterViewInit(): void {
    // Tab widths change when translations or the font arrive, so follow their size.
    if (typeof ResizeObserver !== 'undefined' && this.track) {
      this.resizeObserver = new ResizeObserver(() => this.zone.run(() => this.placeThumb()));
      this.resizeObserver.observe(this.track.nativeElement);
      this.tabButtons?.forEach(b => this.resizeObserver!.observe(b.nativeElement));
    }
    queueMicrotask(() => this.placeThumb());
  }

  ngOnChanges(): void {
    const visible = this.visibleTabs;
    this.shownTabs = visible ? this.tabs.filter(t => visible.includes(t.key)) : this.tabs;
    queueMicrotask(() => this.placeThumb());
  }

  ngOnDestroy(): void {
    this.resizeObserver?.disconnect();
  }

  countFor(key: ComplaintTab): number | null {
    const value = this.counts[key];
    return typeof value === 'number' ? value : null;
  }

  updateScrollState(): void {
    const el = this.track?.nativeElement;
    if (!el) return;
    const maxScroll = el.scrollWidth - el.clientWidth;
    if (maxScroll <= 1) {
      this.canScrollStart = false;
      this.canScrollEnd = false;
      return;
    }
    // RTL reports a negative scrollLeft in modern browsers — use the distance from start.
    const scrolled = Math.abs(el.scrollLeft);
    this.canScrollStart = scrolled > 1;
    this.canScrollEnd = scrolled < maxScroll - 1;
  }

  scrollTabs(direction: 1 | -1): void {
    const el = this.track?.nativeElement;
    if (!el) return;
    const isRtl = getComputedStyle(el).direction === 'rtl';
    el.scrollBy({ left: el.clientWidth * 0.6 * direction * (isRtl ? -1 : 1), behavior: 'smooth' });
  }

  private placeThumb(): void {
    const index = this.shownTabs.findIndex(t => t.key === this.activeTab);
    const button = this.tabButtons?.get(index)?.nativeElement;
    if (!button) return;
    this.thumb = { left: button.offsetLeft, width: button.offsetWidth, ready: true };
    this.revealActiveTab(button);
    this.updateScrollState();
  }

  /** Bring a newly selected tab fully into the strip if it sits half under an edge. */
  private revealActiveTab(button: HTMLElement): void {
    const el = this.track?.nativeElement;
    if (!el || el.scrollWidth - el.clientWidth <= 1) return;
    const width = button.offsetWidth;
    if (this.lastRevealed?.tab === this.activeTab && this.lastRevealed.width === width) return;
    this.lastRevealed = { tab: this.activeTab, width };
    const strip = el.getBoundingClientRect();
    const tab = button.getBoundingClientRect();
    // Keep the tab clear of the edge arrow (4px inset + 24px) with a little air;
    // matches scroll-padding-inline on .tabs-wrapper.
    const pad = 36;
    if (tab.left < strip.left + pad) {
      el.scrollBy({ left: tab.left - strip.left - pad, behavior: 'smooth' });
    } else if (tab.right > strip.right - pad) {
      el.scrollBy({ left: tab.right - strip.right + pad, behavior: 'smooth' });
    }
  }
}

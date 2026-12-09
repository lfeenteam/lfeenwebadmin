import { AfterViewInit, Directive, ElementRef, NgZone, OnDestroy, inject } from '@angular/core';

/**
 * Marks a dashboard section for its entrance: it fades in and rises as it scrolls into
 * view, and the cards of a `.d3-stagger` grid inside it follow one after another
 * (styles in assets/scss/d3/_dashboard.scss). Sections already on screen when the page
 * opens play at once, so nothing above the fold waits.
 *
 * Fallbacks keep the content visible: without IntersectionObserver, or under
 * prefers-reduced-motion, the section is marked shown immediately.
 */
@Directive({
  selector: '[d3Reveal]',
  standalone: true,
  host: { class: 'd3-reveal' },
})
export class RevealDirective implements AfterViewInit, OnDestroy {
  private readonly host = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly zone = inject(NgZone);
  private observer?: IntersectionObserver;

  ngAfterViewInit(): void {
    const node = this.host.nativeElement;
    const reduced = typeof window !== 'undefined' && !!window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (typeof IntersectionObserver === 'undefined' || reduced) {
      node.classList.add('is-in');
      return;
    }

    // Outside Angular: toggling a class needs no change detection.
    this.zone.runOutsideAngular(() => {
      this.observer = new IntersectionObserver(
        (entries) => {
          if (entries.some((e) => e.isIntersecting)) {
            node.classList.add('is-in');
            this.observer?.disconnect();
          }
        },
        // Start a little before the section's top edge is fully on screen.
        { threshold: 0, rootMargin: '0px 0px -60px 0px' },
      );
      this.observer.observe(node);
    });
  }

  ngOnDestroy(): void {
    this.observer?.disconnect();
  }
}

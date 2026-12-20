import { Directive, ElementRef, Input, NgZone, OnChanges, afterNextRender, inject, DestroyRef } from '@angular/core';

/** Width of the fade on an edge that still hides content (px). */
const FADE = 32;

/**
 * Overflow hint for a strip of tabs / segments that scrolls sideways on phones
 * (BUG-3886 / BUG-3747 pattern): the edge that still hides tabs fades out, so the admin
 * can see there is more to scroll to, and the open tab is kept in view.
 *
 * Only the host's own `mask-image` and `scrollLeft` are touched, so the strip's layout,
 * its classes and any thumb measured inside it are left as they were. Nothing shows when
 * everything fits. Works in RTL and LTR (the faded edge follows where content hides).
 *
 * Usage — put it on the element that has `overflow-x: auto`; bind the open tab so it is
 * brought into view when it changes (the tab must carry the `active` class):
 *   <div class="tabs" [appScrollHint]="activeTab">…<button [class.active]="…">…</div>
 */
@Directive({
  selector: '[appScrollHint]',
  standalone: true,
})
export class ScrollHintDirective implements OnChanges {
  /** The open tab (any value); when it changes the `.active` child is scrolled into view. */
  @Input() appScrollHint: unknown;

  private readonly host: HTMLElement = inject(ElementRef<HTMLElement>).nativeElement;
  private readonly zone = inject(NgZone);
  private readonly destroyRef = inject(DestroyRef);
  private ready = false;
  private mask = '';
  private frame = 0;

  constructor() {
    afterNextRender(() => {
      this.ready = true;
      this.zone.runOutsideAngular(() => this.listen());
      this.update();
      this.reveal(false);
    });
  }

  ngOnChanges(): void {
    if (!this.ready) return;
    // Wait for the new `active` class to be rendered.
    this.zone.runOutsideAngular(() => requestAnimationFrame(() => this.reveal(true)));
  }

  private listen(): void {
    const onScroll = () => this.schedule();
    this.host.addEventListener('scroll', onScroll, { passive: true });
    window.addEventListener('resize', onScroll, { passive: true });

    // Content can grow without the strip resizing (translations load, a count arrives),
    // so watch the children too, and re-watch them when the list of tabs changes.
    let resize: ResizeObserver | undefined;
    let mutation: MutationObserver | undefined;
    if (typeof ResizeObserver !== 'undefined') {
      resize = new ResizeObserver(onScroll);
      const watch = () => {
        resize!.disconnect();
        resize!.observe(this.host);
        Array.from(this.host.children).forEach(c => resize!.observe(c));
      };
      watch();
      if (typeof MutationObserver !== 'undefined') {
        mutation = new MutationObserver(() => { watch(); onScroll(); });
        mutation.observe(this.host, { childList: true });
      }
    }
    document.fonts?.ready.then(onScroll);

    this.destroyRef.onDestroy(() => {
      this.host.removeEventListener('scroll', onScroll);
      window.removeEventListener('resize', onScroll);
      resize?.disconnect();
      mutation?.disconnect();
      cancelAnimationFrame(this.frame);
    });
  }

  private schedule(): void {
    cancelAnimationFrame(this.frame);
    this.frame = requestAnimationFrame(() => this.update());
  }

  /** Fades the edge(s) that still hide content; clears the mask when all fits. */
  private update(): void {
    const el = this.host;
    const max = el.scrollWidth - el.clientWidth;
    let hiddenLeft = false;
    let hiddenRight = false;
    if (max > 1) {
      // RTL reports scrollLeft from 0 (start, right edge) down to -max.
      const rtl = getComputedStyle(el).direction === 'rtl';
      const fromStart = Math.abs(el.scrollLeft);
      const hiddenStart = fromStart > 1;
      const hiddenEnd = fromStart < max - 1;
      hiddenLeft = rtl ? hiddenEnd : hiddenStart;
      hiddenRight = rtl ? hiddenStart : hiddenEnd;
    }

    const mask = hiddenLeft || hiddenRight
      ? `linear-gradient(to right, ${hiddenLeft ? `transparent 0, #000 ${FADE}px` : '#000 0'}, `
        + `${hiddenRight ? `#000 calc(100% - ${FADE}px), transparent 100%` : '#000 100%'})`
      : '';
    if (mask === this.mask) return;
    this.mask = mask;
    el.style.setProperty('-webkit-mask-image', mask);
    el.style.setProperty('mask-image', mask);
  }

  /** Scrolls the strip (sideways only) so the `.active` child is clear of the fades. */
  private reveal(smooth: boolean): void {
    const el = this.host;
    if (el.scrollWidth - el.clientWidth <= 1) return;
    const active = Array.from(el.children).find(c => c.classList.contains('active')) as HTMLElement | undefined;
    if (!active) return;
    const box = el.getBoundingClientRect();
    const tab = active.getBoundingClientRect();
    let dx = 0;
    if (tab.left < box.left + FADE) dx = tab.left - box.left - FADE;
    else if (tab.right > box.right - FADE) dx = tab.right - box.right + FADE;
    if (Math.abs(dx) < 1) return;
    const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    el.scrollBy({ left: dx, behavior: smooth && !reduce ? 'smooth' : 'auto' });
  }
}

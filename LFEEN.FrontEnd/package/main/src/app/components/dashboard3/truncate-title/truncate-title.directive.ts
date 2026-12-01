import { Directive, ElementRef, NgZone, OnDestroy, OnInit, inject } from '@angular/core';

/**
 * Gives an ellipsed single-line text a native `title` with its full text — only while it is
 * actually cut off (scrollWidth > clientWidth), so untruncated labels get no redundant tooltip.
 * Re-checks when the element resizes (viewport, sidebar, container queries) and when its text
 * changes (language switch, async labels). Never overwrites a `title` it did not set itself.
 *
 * Usage: <h1 class="..." d3TruncateTitle>{{ title }}</h1>
 */
@Directive({
  selector: '[d3TruncateTitle]',
  standalone: true,
})
export class TruncateTitleDirective implements OnInit, OnDestroy {
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef);
  private readonly zone = inject(NgZone);
  private resize: ResizeObserver | null = null;
  private mutation: MutationObserver | null = null;
  private frame: number | null = null;
  private owned = false;

  ngOnInit(): void {
    const node = this.el.nativeElement;
    this.zone.runOutsideAngular(() => {
      if (typeof ResizeObserver !== 'undefined') {
        this.resize = new ResizeObserver(() => this.schedule());
        this.resize.observe(node);
      }
      if (typeof MutationObserver !== 'undefined') {
        this.mutation = new MutationObserver(() => this.schedule());
        this.mutation.observe(node, { childList: true, characterData: true, subtree: true });
      }
      this.schedule();
    });
  }

  ngOnDestroy(): void {
    this.resize?.disconnect();
    this.mutation?.disconnect();
    if (this.frame != null) cancelAnimationFrame(this.frame);
  }

  private schedule(): void {
    if (this.frame != null) return;
    this.frame = requestAnimationFrame(() => {
      this.frame = null;
      this.update();
    });
  }

  private update(): void {
    const node = this.el.nativeElement;
    // A title set by the template (or someone else) wins — leave it alone.
    if (!this.owned && node.hasAttribute('title')) return;
    const text = (node.textContent ?? '').replace(/\s+/g, ' ').trim();
    const truncated = !!text && (node.scrollWidth > node.clientWidth + 1 || this.clampedVertically(node));
    if (truncated) {
      if (node.getAttribute('title') !== text) node.setAttribute('title', text);
      this.owned = true;
    } else if (this.owned) {
      node.removeAttribute('title');
      this.owned = false;
    }
  }

  /** A multi-line `line-clamp` cuts by height, not width. Only checked when a clamp is
   *  active: single-line text can report a scrollHeight a pixel or two over its box. */
  private clampedVertically(node: HTMLElement): boolean {
    const clamp = getComputedStyle(node).getPropertyValue('-webkit-line-clamp');
    if (!clamp || clamp === 'none') return false;
    return node.scrollHeight > node.clientHeight + 1;
  }
}

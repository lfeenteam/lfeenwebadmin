import { Component, signal } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';
import { PlatformOfferFormComponent } from './platform-offer-form.component';
import {
  PLATFORM_OFFER_BANNER_ACCEPT,
  PlatformOfferBannerRejection,
} from './interfaces/platform-offer.model';

/**
 * BUG-4217: the «صورة البانر» drop zone in the offer form had no Tab stop. Its
 * <input type="file"> sat inside <label class="upload"> with `display:none`, so Tab went
 * from the English description straight to the «الخصم» section header and a keyboard or
 * screen-reader user could not upload a banner at all.
 *
 * The host below repeats the form's banner markup (platform-offer-form.component.html) and
 * loads the form's real stylesheets, so the CSS fix itself is what's tested. The change
 * handler is the form's own `file()` taken from the component prototype.
 */
const proto = PlatformOfferFormComponent.prototype as any;

@Component({
  standalone: true,
  template: `
    <label>
      الوصف (إنجليزي)
      <textarea id="desc-en"></textarea>
    </label>
    <label class="upload" [class.has-image]="!!preview()">
      @if (preview()) {
        <img [src]="preview()" alt="" />
      }
      <span class="upload-cta">{{ preview() ? 'تغيير البانر' : 'رفع صورة البانر' }}</span>
      <input
        type="file"
        [attr.accept]="bannerAccept"
        [attr.aria-invalid]="bannerError() ? true : null"
        aria-describedby="po-banner-hint po-banner-err"
        (change)="file($event)"
      />
    </label>
    <small class="field-hint" id="po-banner-hint">PNG أو JPG أو WEBP، بحد أقصى 10 ميجابايت</small>
    @if (bannerError(); as reason) {
      <small class="field-error" id="po-banner-err" role="alert">{{ reason }}</small>
    }
    <button type="button" id="discount-header" aria-expanded="false">الخصم</button>
  `,
  styleUrls: ['./platform-offers.component.scss', './platform-offers-layout.scss'],
})
class BannerHost {
  preview = signal('');
  bannerError = signal<PlatformOfferBannerRejection | null>(null);
  readonly bannerAccept = PLATFORM_OFFER_BANNER_ACCEPT;
  banner: File | null = null;
  file = proto.file;
  setPreview = proto.setPreview;
}

describe('Platform offer form — banner upload keyboard (BUG-4217)', () => {
  let fixture: ComponentFixture<BannerHost>;
  let host: BannerHost;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [BannerHost] });
    fixture = TestBed.createComponent(BannerHost);
    host = fixture.componentInstance;
    document.body.appendChild(fixture.nativeElement); // focus and layout need a real page
    fixture.detectChanges();
  });

  afterEach(() => {
    const url = host.preview();
    if (url.startsWith('blob:')) URL.revokeObjectURL(url);
    fixture.nativeElement.remove();
  });

  const zone = () => fixture.nativeElement.querySelector('label.upload') as HTMLLabelElement;
  const input = () => zone().querySelector('input[type=file]') as HTMLInputElement;

  /** Tab order of the host as the browser builds it (no positive tabindex is used here). */
  function tabStops(): HTMLElement[] {
    const all = fixture.nativeElement.querySelectorAll(
      'input, textarea, select, button, a[href], [tabindex]',
    ) as NodeListOf<HTMLElement>;
    return Array.from(all).filter((el) => {
      const style = getComputedStyle(el);
      return el.tabIndex >= 0 && !el.hasAttribute('disabled') && style.display !== 'none' && style.visibility !== 'hidden';
    });
  }

  function pick(file: File) {
    const dt = new DataTransfer();
    dt.items.add(file);
    input().files = dt.files;
    input().dispatchEvent(new Event('change'));
    fixture.detectChanges();
  }

  it('the file input is not display:none and is a Tab stop between the description and «الخصم»', () => {
    expect(getComputedStyle(input()).display).not.toBe('none');
    expect(input().tabIndex).toBe(0);
    const order = tabStops().map((el) => el.id || el.tagName.toLowerCase());
    expect(order).toEqual(['desc-en', 'input', 'discount-header']);
  });

  it('takes keyboard focus', () => {
    input().focus();
    expect(document.activeElement).toBe(input());
  });

  it('stays visually hidden, so the drop zone looks the same', () => {
    const box = input().getBoundingClientRect();
    expect(box.width).toBeLessThanOrEqual(1);
    expect(box.height).toBeLessThanOrEqual(1);
    expect(getComputedStyle(input()).position).toBe('absolute');
    // The zone keeps its own size (min-height 150px), unaffected by the hidden input.
    expect(zone().getBoundingClientRect().height).toBeGreaterThanOrEqual(150);
  });

  it('is named by the drop zone text and described by the hint', () => {
    expect(input().labels?.[0]).toBe(zone());
    expect(zone().textContent).toContain('رفع صورة البانر');
    expect(input().getAttribute('aria-describedby')).toContain('po-banner-hint');
    expect(document.getElementById('po-banner-hint')).not.toBeNull();
  });

  it('shows a focus ring on the drop zone when focused from the keyboard', () => {
    expect(getComputedStyle(zone()).outlineStyle).toBe('none');
    // focusVisible: true is what a Tab focus gives (Chromium).
    input().focus({ focusVisible: true } as FocusOptions);
    expect(input().matches(':focus-visible')).toBeTrue();
    expect(getComputedStyle(zone()).outlineStyle).toBe('solid');
    input().blur();
    expect(getComputedStyle(zone()).outlineStyle).toBe('none');
  });

  it('a click on the drop zone still reaches the file input (mouse path unchanged)', () => {
    let clicked = 0;
    input().addEventListener('click', (e) => {
      clicked++;
      e.preventDefault(); // don't open the real file dialog in the test browser
    });
    zone().click();
    expect(clicked).toBe(1);
  });

  it('a valid image picked through the input becomes the banner and the preview', () => {
    pick(new File([new Uint8Array(1024)], 'banner.png', { type: 'image/png' }));
    expect(host.bannerError()).toBeNull();
    expect(host.banner?.name).toBe('banner.png');
    expect(host.preview()).toMatch(/^blob:/);
    expect(zone().classList).toContain('has-image');
    expect(zone().textContent).toContain('تغيير البانر');
    // After a pick the input is still reachable by keyboard, to change the banner.
    expect(getComputedStyle(input()).display).not.toBe('none');
    expect(input().value).toBe(''); // cleared so the same file can be picked again
  });

  it('a refused file shows the error, linked to the input and announced', () => {
    pick(new File([new Uint8Array(10)], 'anim.gif', { type: 'image/gif' }));
    expect(host.bannerError()).toBe('type');
    expect(host.banner).toBeNull();
    expect(input().getAttribute('aria-invalid')).toBe('true');
    const err = document.getElementById('po-banner-err');
    expect(err?.getAttribute('role')).toBe('alert');
    expect(input().getAttribute('aria-describedby')).toContain('po-banner-err');
  });
});

import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

/**
 * BUG-4342: in light mode the price on the dark «أفضل قيمة» period card was almost invisible.
 * The card sets `color: #fff`, but the price sits in `<span class="money-value">`, whose global
 * rule sets its own `color: var(--d3-slate-900)` (#0F172A in light mode), so it ignored the card.
 *
 * The host below repeats the period-card markup and the `#money` template of
 * subscription-service-settings.component.html and loads the page's real stylesheets, so the CSS
 * fix itself is what's tested. The palette variable is set on the wrapper the way
 * src/assets/scss/d3/_palette.scss sets it for each theme.
 */
@Component({
  standalone: true,
  template: `
    <div id="wrap" [style.--d3-slate-900]="ink">
      <div class="ssx-plans">
        <div class="ssx-plan" id="regular">
          <small>شهر واحد</small>
          <b><span class="money-value d-inline-flex">80 <span class="currency-icon-sm"></span></span></b>
          <span class="ssx-plan__meta">30 يومًا</span>
        </div>
        <div class="ssx-plan is-best" id="best">
          <span class="ssx-plan__flag">أفضل قيمة</span>
          <small>3 شهور</small>
          <b><span class="money-value d-inline-flex">240 <span class="currency-icon-sm"></span></span></b>
          <s>300</s>
          <span class="ssx-plan__meta">90 يومًا</span>
        </div>
      </div>
      <!-- .money-value outside the cards (pricing summary / tables) -->
      <span class="money-value" id="outside">12.5%</span>
    </div>
  `,
  styleUrls: ['./subscription-service-settings.component.scss', './subscription-service-settings-layout.scss'],
})
class PlansHost {
  ink = '#0F172A';
}

const WHITE = 'rgb(255, 255, 255)';
const LIGHT_INK = 'rgb(15, 23, 42)'; // #0F172A
const DARK_INK = 'rgb(234, 240, 254)'; // #EAF0FE

describe('Subscription service settings — best-value price contrast (BUG-4342)', () => {
  let fixture: ComponentFixture<PlansHost>;

  beforeEach(() => {
    TestBed.configureTestingModule({ imports: [PlansHost] });
    fixture = TestBed.createComponent(PlansHost);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
  });

  afterEach(() => fixture.nativeElement.remove());

  const el = (sel: string) => fixture.nativeElement.querySelector(sel) as HTMLElement;
  const color = (sel: string) => getComputedStyle(el(sel)).color;

  function theme(ink: string) {
    fixture.componentInstance.ink = ink;
    fixture.detectChanges();
  }

  it('light mode: the best-value price is white like the card text', () => {
    expect(color('#best')).toBe(WHITE);
    expect(color('#best .money-value')).toBe(WHITE);
  });

  it('dark mode: the best-value price stays white', () => {
    theme('#EAF0FE');
    expect(color('#best .money-value')).toBe(WHITE);
  });

  it('the other text on the best card keeps its own colours', () => {
    expect(color('#best > small')).toBe('rgba(255, 255, 255, 0.65)');
    expect(color('#best .ssx-plan__meta')).toBe('rgba(255, 255, 255, 0.65)');
    expect(color('#best > s')).toBe('rgba(255, 255, 255, 0.45)');
    expect(color('#best .ssx-plan__flag')).toBe('rgb(17, 17, 16)');
    expect(getComputedStyle(el('#best .currency-icon-sm')).backgroundColor).toBe(WHITE);
  });

  it('a regular card price keeps the dark ink in light mode and the light ink in dark mode', () => {
    expect(color('#regular .money-value')).toBe(LIGHT_INK);
    theme('#EAF0FE');
    expect(color('#regular .money-value')).toBe(DARK_INK);
  });

  it('.money-value outside the cards is unchanged', () => {
    expect(color('#outside')).toBe(LIGHT_INK);
    expect(getComputedStyle(el('#outside')).fontSize).toBe('14px');
  });

  it('the card price keeps its size and weight', () => {
    for (const sel of ['#best .money-value', '#regular .money-value']) {
      const style = getComputedStyle(el(sel));
      expect(style.fontSize).toBe('22px');
      expect(style.fontWeight).toBe('900');
    }
  });
});

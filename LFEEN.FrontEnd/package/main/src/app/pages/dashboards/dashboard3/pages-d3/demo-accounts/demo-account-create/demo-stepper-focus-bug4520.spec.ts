import { Component } from '@angular/core';
import { ComponentFixture, TestBed } from '@angular/core/testing';

/**
 * BUG-4520: «−», the field and «+» of the .dc-stepper (demo-account create + signup-links create)
 * showed no focus ring of their own — the global ring (offset +2px) was clipped by the stepper's
 * overflow: hidden, the field has outline: none, so only the :focus-within frame showed and the
 * three states looked the same. Each part now draws a 2px ring inside itself (offset -4px).
 *
 * The hosts below use the real component stylesheets (and Karma loads the global styles.scss),
 * so these are the computed styles the browser really applies.
 */

const STEPPER = `
  <div class="dc-duration">
    <div class="dc-stepper" dir="ltr">
      <button type="button" class="dec" aria-label="Decrease">−</button>
      <input type="text" inputmode="numeric" value="14" />
      <button type="button" class="inc" aria-label="Increase">+</button>
    </div>
  </div>
  <input class="after" type="text" />`;

@Component({
  standalone: true,
  template: STEPPER,
  styleUrls: ['./demo-account-create.component.scss', './demo-account-create-layout.scss'],
})
class DemoCreateStepperHost {}

@Component({
  standalone: true,
  template: `
    <div class="dc-stepper sl-stepper-lg" dir="ltr">
      <button type="button" class="dec" aria-label="Decrease">−</button>
      <input type="text" inputmode="numeric" value="5" />
      <button type="button" class="inc" aria-label="Increase">+</button>
    </div>
    ${STEPPER}`,
  styleUrls: [
    './demo-account-create.component.scss',
    '../demo-signup-links/signup-links-create/signup-links-create.component.scss',
    './demo-account-create-layout.scss',
    '../demo-signup-links/signup-links-create/signup-links-create-layout.scss',
  ],
})
class SignupLinksStepperHost {}

const px = (v: string) => parseFloat(v) || 0;

describe('BUG-4520 – stepper «−» / field / «+» each show their own focus ring', () => {
  let fixture: ComponentFixture<unknown>;
  let el: HTMLElement;

  function render(host: typeof DemoCreateStepperHost | typeof SignupLinksStepperHost) {
    TestBed.configureTestingModule({ imports: [host] });
    fixture = TestBed.createComponent(host);
    fixture.detectChanges();
    el = fixture.nativeElement as HTMLElement;
    document.body.appendChild(el); // attached, so focus and computed styles are real
  }

  afterEach(() => {
    el?.remove();
    fixture?.destroy();
  });

  const parts = (stepper: HTMLElement) => ({
    dec: stepper.querySelector<HTMLButtonElement>('button.dec')!,
    field: stepper.querySelector<HTMLInputElement>('input')!,
    inc: stepper.querySelector<HTMLButtonElement>('button.inc')!,
  });

  function focusPart(part: HTMLElement) {
    part.focus();
    expect(document.activeElement).withContext('focus moved').toBe(part);
    expect(part.matches(':focus-visible')).withContext(':focus-visible (no mouse in Karma)').toBeTrue();
  }

  /** The ring is drawn inside the part and its corners stay inside the stepper's rounded corners. */
  function expectInsetRing(part: HTMLElement, stepper: HTMLElement) {
    const cs = getComputedStyle(part);
    expect(cs.outlineStyle).toBe('solid');
    expect(px(cs.outlineWidth)).toBe(2);
    expect(cs.outlineColor).not.toBe('rgba(0, 0, 0, 0)');
    const inset = -px(cs.outlineOffset);
    expect(inset).withContext('outline-offset must be negative (inside the clip)').toBeGreaterThanOrEqual(4);

    // The ring's outer corner sits `inset` px in from the stepper's inner edge; it must fall
    // inside the inner corner curve (radius r) or overflow: hidden cuts it.
    const scs = getComputedStyle(stepper);
    const r = px(scs.borderTopLeftRadius) - px(scs.borderTopWidth);
    expect((r - inset) * Math.SQRT2).withContext('ring corner inside the rounded corner').toBeLessThanOrEqual(r);
  }

  function expectThreeDistinctStates(stepper: HTMLElement) {
    const { dec, field, inc } = parts(stepper);
    for (const focused of [dec, field, inc]) {
      focusPart(focused);
      expectInsetRing(focused, stepper);
      // Only the focused part carries a ring → the three states no longer look the same.
      for (const other of [dec, field, inc].filter(p => p !== focused)) {
        expect(getComputedStyle(other).outlineStyle).withContext('unfocused part').toBe('none');
      }
    }
  }

  describe('demo-accounts/new (app-demo-account-create)', () => {
    beforeEach(() => render(DemoCreateStepperHost));

    it('Tab order «−» → field → «+»: each one shows its own ring inside the stepper', () => {
      expectThreeDistinctStates(el.querySelector<HTMLElement>('.dc-stepper')!);
    });

    it('unchanged: the stepper still clips and still shows the :focus-within frame', () => {
      const stepper = el.querySelector<HTMLElement>('.dc-stepper')!;
      stepper.style.transition = 'none'; // read the end value, not the 0.2s transition's start
      const before = getComputedStyle(stepper).boxShadow;
      expect(getComputedStyle(stepper).overflow).toBe('hidden');

      parts(stepper).dec.focus();
      expect(stepper.matches(':focus-within')).toBeTrue();
      expect(getComputedStyle(stepper).boxShadow).not.toBe(before);
      expect(getComputedStyle(stepper).boxShadow).not.toBe('none');
    });

    it('unchanged: no ring when nothing in the stepper is focused', () => {
      el.querySelector<HTMLInputElement>('input.after')!.focus();
      const { dec, field, inc } = parts(el.querySelector<HTMLElement>('.dc-stepper')!);
      for (const p of [dec, field, inc]) expect(getComputedStyle(p).outlineStyle).toBe('none');
    });

    it('unchanged: a disabled «−» is skipped by Tab (cannot take focus)', () => {
      const { dec } = parts(el.querySelector<HTMLElement>('.dc-stepper')!);
      dec.disabled = true;
      dec.focus();
      expect(document.activeElement).not.toBe(dec);
    });
  });

  describe('signup-links create (app-signup-links-create)', () => {
    beforeEach(() => render(SignupLinksStepperHost));

    it('large stepper (number of links, radius 14px): each part shows its own ring', () => {
      expectThreeDistinctStates(el.querySelector<HTMLElement>('.sl-stepper-lg')!);
    });

    it('regular stepper (trial / link validity days): each part shows its own ring', () => {
      expectThreeDistinctStates(el.querySelector<HTMLElement>('.dc-duration .dc-stepper')!);
    });
  });
});

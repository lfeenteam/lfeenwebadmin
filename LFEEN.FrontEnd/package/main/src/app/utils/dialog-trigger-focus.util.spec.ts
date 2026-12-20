import { ChangeDetectorRef } from '@angular/core';
import { focusAfterRender, isFocusLost, refocusTriggerOr } from './dialog-trigger-focus.util';

/** BUG-3882: where focus goes once a money dialog's action is over. */
describe('dialog-trigger-focus util (BUG-3882)', () => {
  let root: HTMLElement;
  let trigger: HTMLButtonElement;
  let heading: HTMLHeadingElement;
  let other: HTMLButtonElement;
  let cdr: jasmine.SpyObj<ChangeDetectorRef>;

  beforeEach(() => {
    root = document.createElement('div');
    root.innerHTML = `
      <h2 tabindex="-1">Refunds</h2>
      <button type="button" class="row-btn">Retry</button>
      <button type="button" class="other">Other</button>`;
    document.body.appendChild(root);
    heading = root.querySelector('h2')!;
    trigger = root.querySelector('.row-btn')!;
    other = root.querySelector('.other')!;
    cdr = jasmine.createSpyObj<ChangeDetectorRef>('ChangeDetectorRef', ['detectChanges']);
    (document.activeElement as HTMLElement | null)?.blur();
  });

  afterEach(() => root.remove());

  describe('isFocusLost', () => {
    it('is true on <body>', () => {
      expect(document.activeElement).toBe(document.body);
      expect(isFocusLost()).toBeTrue();
    });

    it('is false on a live, enabled element', () => {
      other.focus();
      expect(isFocusLost()).toBeFalse();
    });
  });

  describe('refocusTriggerOr', () => {
    it('focuses the row button again once its lock is released', () => {
      refocusTriggerOr(trigger, cdr, heading);
      expect(cdr.detectChanges).toHaveBeenCalled();
      expect(document.activeElement).toBe(trigger);
    });

    it('falls back to the heading while the row button stays disabled', () => {
      trigger.disabled = true;
      refocusTriggerOr(trigger, cdr, heading);
      expect(document.activeElement).toBe(heading);
    });

    it('falls back to the heading when the row was removed by a reload', () => {
      trigger.remove();
      refocusTriggerOr(trigger, cdr, heading);
      expect(document.activeElement).toBe(heading);
    });

    it('falls back to the heading when there was no trigger', () => {
      refocusTriggerOr(null, cdr, heading);
      expect(document.activeElement).toBe(heading);
    });

    it('moves from the parked heading back to the row button once it is enabled again', () => {
      trigger.disabled = true;
      refocusTriggerOr(trigger, cdr, heading);  // request in flight
      expect(document.activeElement).toBe(heading);
      trigger.disabled = false;                 // request failed, lock released
      refocusTriggerOr(trigger, cdr, heading);
      expect(document.activeElement).toBe(trigger);
    });

    it('never takes focus back from where the user moved it', () => {
      other.focus();
      refocusTriggerOr(trigger, cdr, heading);
      expect(document.activeElement).toBe(other);
    });

    it('does nothing (and does not throw) with neither a usable trigger nor a fallback', () => {
      trigger.remove();
      expect(() => refocusTriggerOr(trigger, cdr, undefined)).not.toThrow();
      expect(document.activeElement).toBe(document.body);
    });
  });

  describe('focusAfterRender', () => {
    it('focuses the first present, enabled selector after the render', async () => {
      root.insertAdjacentHTML('beforeend', '<div class="err" role="alert" tabindex="-1">Failed</div>');
      focusAfterRender(cdr, root, '.err', '.row-btn');
      expect(cdr.detectChanges).toHaveBeenCalled();
      await Promise.resolve();
      expect(document.activeElement).toBe(root.querySelector('.err'));
    });

    it('skips a missing or disabled selector', async () => {
      trigger.disabled = true;
      focusAfterRender(cdr, root, '.err', '.row-btn', '.other');
      await Promise.resolve();
      expect(document.activeElement).toBe(other);
    });

    it('takes focus left on a control inside the dialog (Firefox keeps it on the re-enabled confirm button)', async () => {
      root.insertAdjacentHTML('beforeend', '<div class="err" role="alert" tabindex="-1">Failed</div>');
      trigger.focus();
      focusAfterRender(cdr, root, '.err');
      await Promise.resolve();
      expect(document.activeElement).toBe(root.querySelector('.err'));
    });

    it('leaves focus alone when it is outside the dialog', async () => {
      const outside = document.createElement('button');
      document.body.appendChild(outside);
      outside.focus();
      focusAfterRender(cdr, root, '.other');
      await Promise.resolve();
      expect(document.activeElement).toBe(outside);
      outside.remove();
    });
  });
});

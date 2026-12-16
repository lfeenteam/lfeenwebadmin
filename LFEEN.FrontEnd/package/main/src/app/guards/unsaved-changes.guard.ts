import { inject } from '@angular/core';
import { CanDeactivateFn } from '@angular/router';
import { LoginService } from '../pages/dashboards/dashboard3/services/login/login.service';

// Kept free of component/dialog imports: app.routes.ts loads this file eagerly.

export interface HasUnsavedChanges {
  hasUnsavedChanges(): boolean;
  /** Asks the admin whether to drop the unsaved edits. */
  confirmDiscard(): Promise<boolean>;
  /**
   * The save the admin started and that is still on its way, or null. Resolves true once
   * the server has it (BUG-3885): leaving then loses nothing, so the guard waits for it
   * instead of warning that the edits will be lost.
   */
  pendingSave?(): Promise<boolean> | null;
}

/**
 * The "leave without saving?" confirm already open for a page. A second navigation while it
 * is up (a hash edit fires both popstate and hashchange) gets the same answer instead of a
 * second dialog stacked on the first (BUG-3885).
 */
const openConfirms = new WeakMap<HasUnsavedChanges, Promise<boolean>>();

/** The ':lang' segment every app URL starts with ("/ar/d3/roles/add" → "/ar"). */
const LANG_PREFIX = /^\/(ar|en)(?=[/?#]|$)/;

/**
 * True when the only difference between the two URLs is the language ("/ar/d3/roles/add" →
 * "/en/d3/roles/add"). The router reuses the same page component for that, so whatever was typed
 * stays on screen: nothing is left behind, and "leave without saving?" must not ask (BUG-3696).
 */
export function isLanguageSwitchOnly(fromUrl: string | undefined, toUrl: string | undefined): boolean {
  if (!fromUrl || !toUrl) return false;
  const from = LANG_PREFIX.exec(fromUrl);
  const to = LANG_PREFIX.exec(toUrl);
  if (!from || !to || from[1] === to[1]) return false;
  return fromUrl.slice(from[0].length) === toUrl.slice(to[0].length);
}

/** Asks before leaving a page with unsaved edits (in-app navigation; tab close uses beforeunload). */
export const unsavedChangesGuard: CanDeactivateFn<HasUnsavedChanges> = (component, _route, currentState, nextState) => {
  if (!component) return true;
  // Switching the language keeps the same page and its edits (BUG-3696).
  if (isLanguageSwitchOnly(currentState?.url, nextState?.url)) return true;
  // inject() only works synchronously here, not after waiting for a save.
  const login = inject(LoginService);

  const decide = (): boolean | Promise<boolean> => {
    if (!component.hasUnsavedChanges()) return true;
    // The session ended (401 → login redirect): nothing could be saved anyway.
    if (!login.isLoggedIn()) return true;
    const open = openConfirms.get(component);
    if (open) return open;
    const answer = component.confirmDiscard();
    openConfirms.set(component, answer);
    const clear = () => {
      if (openConfirms.get(component) === answer) openConfirms.delete(component);
    };
    answer.then(clear, clear);
    return answer;
  };

  // A save is on its way: once it lands, leave if nothing is left unsaved (anything typed
  // meanwhile still asks). If it fails, stay so the admin sees why — unless it failed
  // because the session ended, where the login redirect must go through.
  const saving = component.pendingSave?.();
  if (saving) {
    const afterSave = (ok: boolean) => (ok || !login.isLoggedIn() ? decide() : false);
    return saving.then(afterSave, () => afterSave(false));
  }
  return decide();
};

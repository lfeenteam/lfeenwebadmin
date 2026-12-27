import { TranslateService } from '@ngx-translate/core';
import { sendableVersion } from 'src/app/guards/stale-state.util';

// Mirrors the /api/call-scripts payloads. Platform-wide (not merchant-scoped):
// only two scenarios exist today, and multiple scripts can exist per scenario
// (version history) but at most one is isActive at a time.

export type CallScriptScenarioType =
  | 'ExtensionOfferAvailable'
  | 'ExtensionNotAvailable'
  | (string & {});

export interface CallScriptOption {
  digit: string;
  description: string;
  responseMessageFileUrl?: string | null;
}

export interface CallScript {
  id: number;
  scenarioType: CallScriptScenarioType;
  scenarioLabel: string;
  audioFileUrl: string;
  options: CallScriptOption[];
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
  /**
   * False when no version of this row's scenario is active (subscribed merchants then get only
   * the fallback message). Optional: an older API build doesn't send it.
   */
  scenarioHasActiveScript?: boolean;
  /**
   * TAS-3308: the script's version, sent back unchanged with an edit; the server refuses with
   * 409 STALE_STATE when the script was saved since. Missing on older builds.
   */
  version?: string | number | null;
}

export interface CreateCallScriptRequest {
  scenarioType: CallScriptScenarioType;
  audioFileUrl: string;
  options: CallScriptOption[];
  isActive: boolean;
}

// scenarioType is fixed at creation and can't be changed through this request.
export interface UpdateCallScriptRequest {
  audioFileUrl: string;
  options: CallScriptOption[];
  isActive: boolean;
  /**
   * Sent as true only after the admin confirmed deactivating the last active version of its
   * scenario — without it the API refuses with IVR_SCRIPT_LAST_ACTIVE_CONFIRM_REQUIRED.
   */
  confirmLeaveScenarioWithoutScript?: boolean;
  /** TAS-3308: the loaded script's version; left out when unknown (the server then skips the check). */
  version?: string | number;
}

/** `{ version }` for an update body when the loaded script has a usable one (TAS-3308), else `{}`. */
export function callScriptVersionField(script: Pick<CallScript, 'version'>): { version?: string | number } {
  const version = sendableVersion(script.version);
  return version === null ? {} : { version };
}

// Fixed set per the API contract — there is no endpoint to discover scenarios
// dynamically. Used to populate the scenario picker when creating a script;
// the raw value is what's sent to the API.
export const CALL_SCRIPT_SCENARIOS: CallScriptScenarioType[] = [
  'ExtensionOfferAvailable',
  'ExtensionNotAvailable',
];

/**
 * Display name for a scenario: the localized label when we have one, else the
 * API's scenarioLabel (English only), else the raw enum value so an unknown
 * scenario added by the backend still renders something.
 */
export function scenarioDisplayName(
  translate: TranslateService,
  scenarioType: CallScriptScenarioType,
  apiLabel?: string | null
): string {
  const key = `d3.callScripts.scenarios.${scenarioType}.label`;
  const translated = translate.instant(key);
  if (translated && translated !== key) return translated;
  return apiLabel || scenarioType;
}

/** Short explanation shown under a scenario in the picker; empty when unknown. */
export function scenarioHint(translate: TranslateService, scenarioType: CallScriptScenarioType): string {
  const key = `d3.callScripts.scenarios.${scenarioType}.hint`;
  const translated = translate.instant(key);
  return translated && translated !== key ? translated : '';
}

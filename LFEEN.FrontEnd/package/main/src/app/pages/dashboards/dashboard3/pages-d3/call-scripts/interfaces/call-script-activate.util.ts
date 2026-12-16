import { CallScriptFileState, unverifiedAudioConfirm } from '../components/call-script-dialog/call-script-dialog.component';

export interface ActivateConfirmContent {
  title: string;
  /** Translation key; takes {{scenario}}. */
  messageKey: string;
  tone: 'success' | 'warning';
  confirmLabel?: string;
}

/**
 * The confirmation shown before activating a version from the list/drawer (BUG-4147).
 * Same rule as the form (BUG-4127): a main file that failed to load, or whose check hasn't
 * finished, gets the warning instead of the plain confirmation — a warning, not a block, because
 * the browser can fail on files the IVR plays. "Stops the active version" is only said when the
 * scenario really has one.
 */
export function activateConfirmContent(fileState: CallScriptFileState, scenarioHasActive: boolean): ActivateConfirmContent {
  const suffix = scenarioHasActive ? '' : 'NoActive';
  const unverified = unverifiedAudioConfirm(fileState, true);
  if (unverified) {
    return {
      title: 'd3.callScripts.unverifiedFileConfirm.title',
      messageKey: `d3.callScripts.unverifiedFileConfirm.${unverified === 'error' ? 'activateError' : 'activateLoading'}${suffix}`,
      tone: 'warning',
      confirmLabel: 'd3.callScripts.unverifiedFileConfirm.action',
    };
  }
  return {
    title: 'd3.callScripts.activateConfirm.title',
    messageKey: scenarioHasActive ? 'd3.callScripts.activateConfirm.message' : 'd3.callScripts.activateConfirm.messageNoActive',
    tone: 'success',
  };
}

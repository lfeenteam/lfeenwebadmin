import { activateConfirmContent } from './call-script-activate.util';

describe('activateConfirmContent (BUG-4147)', () => {
  it('keeps the current confirmation when the file played and another version is active', () => {
    expect(activateConfirmContent('ok', true)).toEqual({
      title: 'd3.callScripts.activateConfirm.title',
      messageKey: 'd3.callScripts.activateConfirm.message',
      tone: 'success',
    });
  });

  it('does not claim to stop an active version when the scenario has none', () => {
    const c = activateConfirmContent('ok', false);
    expect(c.messageKey).toBe('d3.callScripts.activateConfirm.messageNoActive');
    expect(c.tone).toBe('success');
  });

  it('warns when the file failed to load', () => {
    expect(activateConfirmContent('error', true)).toEqual({
      title: 'd3.callScripts.unverifiedFileConfirm.title',
      messageKey: 'd3.callScripts.unverifiedFileConfirm.activateError',
      tone: 'warning',
      confirmLabel: 'd3.callScripts.unverifiedFileConfirm.action',
    });
    expect(activateConfirmContent('error', false).messageKey).toBe('d3.callScripts.unverifiedFileConfirm.activateErrorNoActive');
  });

  it('warns while the file check is still running', () => {
    expect(activateConfirmContent('loading', true).messageKey).toBe('d3.callScripts.unverifiedFileConfirm.activateLoading');
    expect(activateConfirmContent('loading', false).messageKey).toBe('d3.callScripts.unverifiedFileConfirm.activateLoadingNoActive');
  });

  it('treats an unchecked file (idle) as fine, like the form does', () => {
    expect(activateConfirmContent('idle', true).tone).toBe('success');
  });
});

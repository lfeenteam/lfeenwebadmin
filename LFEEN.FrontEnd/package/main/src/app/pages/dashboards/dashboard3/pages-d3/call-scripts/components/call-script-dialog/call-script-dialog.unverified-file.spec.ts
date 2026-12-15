import { unverifiedAudioConfirm } from './call-script-dialog.component';

describe('unverifiedAudioConfirm (BUG-4127)', () => {
  it('asks before activating a version whose file failed to load', () => {
    expect(unverifiedAudioConfirm('error', true)).toBe('error');
  });

  it('asks before activating while the file check is still running', () => {
    expect(unverifiedAudioConfirm('loading', true)).toBe('loading');
  });

  it('does not ask when the file played', () => {
    expect(unverifiedAudioConfirm('ok', true)).toBeNull();
  });

  it('does not ask when nothing was checked (no URL / invalid URL)', () => {
    expect(unverifiedAudioConfirm('idle', true)).toBeNull();
  });

  it('never asks for an inactive version — it reaches no call', () => {
    expect(unverifiedAudioConfirm('error', false)).toBeNull();
    expect(unverifiedAudioConfirm('loading', false)).toBeNull();
    expect(unverifiedAudioConfirm('ok', false)).toBeNull();
    expect(unverifiedAudioConfirm('idle', false)).toBeNull();
  });
});

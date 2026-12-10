// Lock, sleep and the panic key: the PC goes quiet and the pictures pause, then everything is as it was.
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { api } from '../src/lib/api.js';
import { appAudioMixer } from '../src/media/appAudioMixer.js';
import { applyPresence } from '../src/presence/away.js';

const posted = () => api.post.mock.calls.map(([, body]) => body.away);

beforeEach(() => {
  vi.spyOn(api, 'post').mockResolvedValue({ ok: true });
  applyPresence({ away: false, panic: false }, {});
  api.post.mockClear();
  appAudioMixer.setMasterMuted(false);
});

describe('presence', () => {
  it('pauses on lock and resumes, once each', () => {
    applyPresence({ away: true }, {});
    applyPresence({ away: true }, {});
    expect(appAudioMixer.masterMuted).toBe(true);
    applyPresence({ away: false }, {});
    expect(appAudioMixer.masterMuted).toBe(false);
    expect(posted()).toEqual([true, false]);
  });

  it('leaves a lock alone when the setting is off, but never the panic key', () => {
    applyPresence({ away: true }, { pause_when_locked: false });
    expect(posted()).toEqual([]);
    applyPresence({ away: false, panic: true }, { pause_when_locked: false });
    expect(posted()).toEqual([true]);
  });

  it('puts back what was muted before', () => {
    appAudioMixer.setMasterMuted(true);
    applyPresence({ away: true }, {});
    applyPresence({ away: false }, {});
    expect(appAudioMixer.masterMuted).toBe(true);
  });
});

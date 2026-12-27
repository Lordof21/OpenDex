// "Turning Wi-Fi on would cut this very connection": asked before the phone's Wi-Fi is switched while OpenDeX reaches the phone through
// it. A phone that turns Wi-Fi on may shut its own hotspot, and a computer on that hotspot loses the phone AND its internet; a phone that
// turns off the Wi-Fi it shares with the computer is gone as well. The backend knows which network carries the session.
import { create } from 'zustand';
import { api } from '../lib/api.js';

/** A phone that does not answer must not hold the switch up. */
const QUESTION_TIMEOUT_MS = 4000;

export const useRadioGuard = create((set, get) => ({
  question: null, // { kind: 'hotspot' | 'wifi', resolve }

  /** True when Wi-Fi may be switched to `on`. */
  async mayTurnWifi(on) {
    if (get().question) return false;
    let link = null;
    try {
      link = await api.get('/api/device/hotspot-link', { timeoutMs: QUESTION_TIMEOUT_MS });
    } catch {
      return true;
    }
    const kind = on && link?.over_hotspot ? 'hotspot' : !on && link?.over_wifi ? 'wifi' : null;
    if (!kind) return true;
    const answer = await new Promise((resolve) => set({ question: { kind, resolve } }));
    set({ question: null });
    return answer;
  },
  answer: (go) => get().question?.resolve(go),
}));

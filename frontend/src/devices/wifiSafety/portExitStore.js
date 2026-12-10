// "5555 kapısı açık — kapatılsın mı?": asked before the user leaves ("Bağlantıyı kes", quitting) while the setting says "ask".
// The backend knows whether there is anything to ask (app/main.py tcpip_exit_question) and does the closing.
import { create } from 'zustand';
import { api } from '../../lib/api.js';

/** A backend that does not answer must not hold up leaving. */
const QUESTION_TIMEOUT_MS = 3000;

export const usePortExitStore = create((set, get) => ({
  dialog: null, // { port, resolve } — the open question

  /**
   * True when leaving may go on, false when the user gave up.
   * `reveal` is awaited before the dialog appears (quitting from the tray: the window may be hidden).
   */
  async ask({ reveal } = {}) {
    if (get().dialog) return false;                          // already being asked
    let question = null;
    try {
      question = await api.get('/api/device/tcpip/exit-question', { timeoutMs: QUESTION_TIMEOUT_MS });
    } catch {
      /* no backend to ask: nothing it could close either */
    }
    if (!question?.ask) return true;
    await reveal?.();
    const answer = await new Promise((resolve) => set({ dialog: { port: question.port, resolve } }));
    set({ dialog: null });
    if (!answer) return false;
    try {
      await api.post('/api/device/tcpip/exit-choice', answer, { timeoutMs: QUESTION_TIMEOUT_MS });
    } catch {
      /* the backend's default (closing) then applies */
    }
    return true;
  },

  /** `{ close, remember }`, or null to give up. */
  answer(value) {
    get().dialog?.resolve(value);
  },
}));

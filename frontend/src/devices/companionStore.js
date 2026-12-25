// OpenDeX's own phone app: its state from the backend, and the one panel that installs, updates and pairs it.
// The panel opens by itself only when the app and this OpenDeX cannot work together as they are, at most once per connection,
// and never into something the user is busy with (companionModel.js has the rules and the words).
import { create } from 'zustand';
import { api } from '../lib/api.js';
import { logger } from '../lib/logger.js';
import { invokeShell } from '../lib/tauriShell.js';
import { selectActiveJobs, useTransferStore } from '../files/transferStore.js';
import { ensureIcon } from '../links/appLinks.js';
import { useSetupStore } from '../setup/setupModel.js';
import { useNotificationStore } from '../state/notificationStore.js';
import { openUpdatesApp, useUpdatesStore } from '../updates/updatesStore.js';
import { useWindowStore } from '../window/windowStore.js';
import { t } from '../i18n/index.js';
import { LATER, closeMeans, mustWait, stepView, surfaceFor } from './companionModel.js';

const PHONE_APP = 'com.opendex.phone';
export const TOAST_ID = 'opendex-phone-app';
const RECHECK_MS = 15_000;
const CALM_MS = 10_000;       // free this long after having been busy: not into the gap between two things
const DONE_MS = 3_000;
const FIRST_MOVE_MS = 60_000; // "now slide your finger": until the pointer moved, at the latest

async function busyWith() {
  return {
    screen: Boolean(await invokeShell('user_busy')),
    window: useWindowStore.getState().windows.some((win) => win.fullscreen && !win.minimized),
    files: selectActiveJobs(useTransferStore.getState()).length > 0,
    call: useNotificationStore.getState().notifications.some((item) => item.kind === 'call'),
    question: Boolean(document.querySelector('[role="dialog"][aria-modal="true"]')),
  };
}

export const useCompanionStore = create((set, get) => {
  let looking = null;
  let closing = null;
  let closingIn = null;

  /** Opens the panel once the user is free; `after`: what the last look found. */
  async function look(after = 'free') {
    const busy = mustWait(await busyWith());
    if (get().panel !== 'waiting') return;
    if (get().surface() !== 'panel') {
      set({ panel: 'closed' });
    } else if (busy) {
      looking = setTimeout(() => look('busy'), RECHECK_MS);
    } else if (after === 'busy') {
      looking = setTimeout(look, CALM_MS);
    } else if ((await invokeShell('desktop_visible')) === false) {
      set({ panel: 'closed', quiet: true });
      announceInWindows();
    } else {
      set({ panel: 'open' });
    }
  }

  /** OpenDeX is in the tray: one Windows notification in place of a panel that nobody would see. */
  async function announceInWindows() {
    const { title, body, buttons } = stepView(get().status);
    await ensureIcon(PHONE_APP);
    await invokeShell('win_toast_show', {
      spec: {
        id: TOAST_ID, package: PHONE_APP, appName: 'OpenDeX', title, body, popup: true, buttons: [{ id: 'show', label: buttons[0].label }],
      },
    });
  }

  function closeSoon({ job, phones }) {
    const first = job.action === 'install' && phones.some((phone) => phone.this_device && !phone.moved);
    const wait = first ? FIRST_MOVE_MS : DONE_MS;
    if (wait === closingIn) return;
    clearTimeout(closing);
    closingIn = wait;
    closing = setTimeout(get().close, wait);
  }

  function stopClosing() {
    clearTimeout(closing);
    closingIn = null;
  }

  return {
    status: null,          // GET /api/companion; null until the backend has answered once
    panel: 'closed',       // 'closed' | 'waiting' (for the user to be free) | 'open' | 'minimised'
    quiet: false,          // the user closed it: nothing by itself until the phone connects anew
    busy: false,           // a request of ours is on its way
    problem: null,         // why the backend refused it

    /** What may be shown now, the open panel aside. */
    surface() {
      const { status, quiet } = get();
      return quiet ? 'none' : surfaceFor(status, {
        now: Date.now() / 1000,
        updateFirst: Boolean(useUpdatesStore.getState().announced),
        firstSession: useSetupStore.getState().firstSession,
      });
    },

    async load() {
      try {
        get().onEvent(await api.get('/api/companion'));
      } catch (err) {
        logger.warn('companion', 'durum okunamadı', err);   // the app is optional: nothing is shown
      }
    },

    onEvent(status) {
      const known = get().status?.job?.id;
      const { panel, busy } = get();
      set({ status });
      const { job, state } = status;
      if (job?.step !== 'done') stopClosing();
      if (job) {
        const stuck = job.step === 'failed' || job.step === 'blocked';
        if (job.step === 'done') {
          if (panel !== 'closed') closeSoon(status);
        } else if (panel === 'minimised' && stuck) {
          set({ panel: 'open' });                           // it needs the user again
        } else if ((panel === 'closed' || panel === 'waiting') && !stuck && job.id !== known) {
          set({ panel: 'minimised' });                      // started on the phone, or taken up again
        }
        return;
      }
      if (state === null) set({ quiet: false });            // no phone: whatever comes next is a new connection
      if (panel === 'minimised' || (panel === 'open' && !busy && !(state in LATER))) set({ panel: 'closed' });
      if (get().panel === 'closed' && get().surface() === 'panel') {
        clearTimeout(looking);
        set({ panel: 'waiting' });
        look();
      }
    },

    show: () => set({ panel: 'open' }),

    /** The one thing that can be done now (`status.action`): install, update, replace or open the app. */
    async start() {
      if (get().busy) return;
      set({ busy: true, problem: null, panel: 'open' });
      try {
        await api.post('/api/companion/install', { action: get().status.action });
      } catch (err) {
        set({ problem: err.code ?? 'not_allowed' });
      } finally {
        set({ busy: false });
      }
    },

    async answer(answer) {
      try {
        get().onEvent(await api.put('/api/companion/answer', { answer }));
      } catch (err) {
        logger.warn('companion', 'yanıt yazılamadı', err);  // it asks again at the next connection
      }
    },

    /** The cross, Esc and every "later": what it means depends on the step. */
    async close() {
      const { status } = get();
      const means = closeMeans(status);
      if (means === 'minimise') {
        set({ panel: 'minimised' });
        return;
      }
      stopClosing();
      set({ panel: 'closed', quiet: true, problem: null });
      if (means === 'later') {
        if (status.state in LATER) await get().answer(LATER[status.state]);
        return;
      }
      await api.post('/api/companion/cancel').catch((err) => {
        logger.warn('companion', 'iş durdurulamadı', err);  // it began to install in this very moment, or the phone is gone
      });
    },

    async never() {
      set({ panel: 'closed' });
      await get().answer('never');
    },

    opendex() {
      get().close();
      openUpdatesApp();
    },  };
});

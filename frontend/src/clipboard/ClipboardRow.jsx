// "Pano": off (two buttons; nothing is read by itself), automatic (the last copy on either side is put on the other) or "Bağlantı öner"
// (a link copied on the phone is offered as "PC'de aç" in its window; nothing is written to this PC's clipboard).
// Used by the tray panel's phone tab and by the desktop's quick controls. Hidden when the phone cannot do it.
import React, { useCallback, useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { usePanelLook } from '../taskbar/PanelShell.jsx';
import { ArrowDownToLine, ArrowUpFromLine, ClipboardList, Monitor, Smartphone } from 'lucide-react';
import { api } from '../lib/api.js';
import { openClipboardLinkOnPhone, openPhoneClipboardLinkOnPc } from '../links/pageLinks.js';
import { subscribeToBackendEvents } from '../events/eventStream.js';
import { appTitleFor } from '../desktop/appRegistry.js';
import { useSystemStore } from '../state/systemStore.js';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';

const toast = (message, tone) => useSystemStore.getState().pushToast?.(message, { tone });

// The last answer, so the row is there from the first frame when its screen comes back (it was popping in and pushing
// what is above it).
let lastState = null;

// Left to right as the settings list them; the pill names them shortly (the full name is its tooltip).
export const CLIPBOARD_MODES = [['manual', 'clipboard.off', 'clipboard.off'], ['auto', 'clipboard.auto', 'clipboard.auto'], ['links', 'clipboard.links_short', 'clipboard.links']];

function useClipboardState() {
  const [state, setState] = useState(lastState);
  useEffect(() => { lastState = state; }, [state]);
  const connected = useSystemStore((s) => s.connectionState === 'connected');
  const load = useCallback(() => {
    api.get('/api/clipboard').then(setState).catch(() => setState(null));
  }, []);
  useEffect(() => {
    if (!connected) return undefined;
    load();
    return subscribeToBackendEvents((event) => {
      if (event.type === 'clipboard_synced' || event.type === 'clipboard_link_copied' || event.type === '__stream_open') load();
    });
  }, [connected, load]);
  return [connected ? state : null, setState];
}

/**
 * What was last copied across, in a line: where from (the phone — and the app that was in front when it was copied — or this PC), when, and for
 * ONE web address its site (never the address itself). It is the tooltip of the way that is on: it was a status text beside the buttons, and it was cut off.
 */
export function lastCopyText(last, time) {
  if (!last || !time) return '';
  const fromPhone = last.direction === 'to_pc' || last.direction === 'offered';
  const app = last.package ? appTitleFor(last.package) : '';
  const origin = !fromPhone ? t('clipboard.from_pc', { time }) : app ? t('clipboard.from_phone_app', { app, time }) : t('clipboard.from_phone', { time });
  return last.host ? `${origin} · ${last.host}` : origin;
}

export const copyTimeOf = (last) => last && new Date(last.at * 1000).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

const COPY = { send: ['/api/clipboard/send', 'clipboard.sent'], fetch: ['/api/clipboard/fetch', 'clipboard.fetched'] };

/** The clipboard's state and everything that can be done with it. */
export function useClipboard() {
  const [state, setState] = useClipboardState();
  const [busy, setBusy] = useState(false);
  const during = async (work) => {
    setBusy(true);
    try {
      await work();
    } catch (err) {
      toast(err.message || t('clipboard.failed'), 'error');
    } finally {
      setBusy(false);
    }
  };
  return {
    state,
    busy,
    setMode: (mode) => api.put('/api/clipboard/mode', { mode }).then(setState)
      .catch((err) => toast(err.message || t('clipboard.failed'), 'error')),
    copy: (way) => during(async () => {
      const [path, done] = COPY[way];
      await api.post(path);
      toast(t(done), 'success');
    }),
    openLink: (where) => during(where === 'phone' ? openClipboardLinkOnPhone : openPhoneClipboardLinkOnPc),
  };
}

/** `round`: the panels' language (rounder, the chosen mode in ink); the tray panel always has it. */
export default function ClipboardRow({ className, round = false }) {
  const { state, busy, setMode, copy, openLink } = useClipboard();
  const panel = usePanelLook() || round;
  if (!state?.supported) return null;

  const synced = copyTimeOf(state.last);
  const syncedText = lastCopyText(state.last, synced);
  return (
    <div className={cn('flex h-8 shrink-0 items-center gap-2 rounded-full border border-border/70 pl-2.5 pr-1', className)}>
      {/* With the two hand buttons there are four: the name gives way to them (its icon says it on hover). */}
      <span className="shrink-0" data-tooltip={state.mode === 'auto' ? undefined : t('clipboard.title')}><ClipboardList className="size-4 text-muted-foreground" strokeWidth={1.8} aria-hidden="true" /></span>
      {state.mode === 'auto' && <span className="truncate text-[12px] font-semibold">{t('clipboard.title')}</span>}
      <span role="radiogroup" aria-label={t('clipboard.title')} className={cn('flex shrink-0 bg-muted p-0.5', panel ? 'rounded-full' : 'rounded-xl')}>
        {CLIPBOARD_MODES.map(([mode, shortLabel, fullLabel]) => (
          <button
            key={mode}
            type="button"
            role="radio"
            aria-checked={state.mode === mode}
            aria-label={t(fullLabel)}
            data-tooltip={state.mode === mode && syncedText ? `${t(fullLabel)} · ${syncedText}` : t(fullLabel)}
            data-tooltip-position="bottom"
            onClick={() => setMode(mode)}
            className={cn('relative cursor-pointer text-[11px] leading-6 outline-none focus-visible:ring-2 focus-visible:ring-ring',
              panel ? 'rounded-full px-2' : 'rounded-xl px-1.5',
              state.mode === mode
                ? cn('font-semibold', panel ? 'z-10 text-primary-foreground' : 'bg-popover text-foreground shadow-sm')
                : 'text-muted-foreground hover:text-foreground')}
          >
            {panel && state.mode === mode && <motion.span layoutId="clip-mode" aria-hidden="true" className="absolute inset-0 bg-primary" style={{ borderRadius: 12 }} />}
            <span className="relative">{t(shortLabel)}</span>
          </button>
        ))}
      </span>
      <span className="ml-auto flex shrink-0 items-center">
        {/* Two ways to open the one https link a clipboard holds — each side's own clipboard, read now because the button was pressed
            (the manual mode reads nothing otherwise): the PC's opens on the phone, the phone's opens in this PC's browser. */}
        {[[Smartphone, 'phone', 'links.telefonda_ac', 'links.telefonda_ac_ipucu', 'clipboard-open-link'],
          [Monitor, 'pc', 'links.pc_de_ac', 'links.pano_pc_de_ac_ipucu', 'clipboard-open-link-pc']].map(([Icon, where, label, tip, testId]) => (
          <button
            key={testId}
            type="button"
            disabled={busy}
            aria-label={t(label)}
            data-tooltip={t(tip)}
            data-tooltip-position="bottom"
            data-tooltip-align="end"
            data-testid={testId}
            onClick={() => openLink(where)}
            className="grid size-[30px] shrink-0 cursor-pointer place-items-center rounded-full outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          >
            <Icon className="size-3.5" />
          </button>
        ))}
        {state.mode !== 'auto' && <span aria-hidden="true" className="mx-0.5 h-3.5 w-px shrink-0 bg-border" />}
        {/* The two hand buttons are there whenever nothing moves by itself: "Kapalı" and "Bağlantı öner" (which only ever OFFERS a link). */}
        {state.mode !== 'auto' && (
          [['send', ArrowUpFromLine, 'clipboard.send', 'clipboard.send_tip'],
            ['fetch', ArrowDownToLine, 'clipboard.fetch', 'clipboard.fetch_tip']].map(([way, Icon, label, tip]) => (
            <button
              key={way}
              type="button"
              disabled={busy}
              aria-label={t(label)}
              data-tooltip={t(tip)}
              data-tooltip-position="bottom"
              data-tooltip-align="end"
              onClick={() => copy(way)}
              className="grid size-[30px] shrink-0 cursor-pointer place-items-center rounded-full outline-none hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
            >
              <Icon className="size-3.5" />
            </button>
          ))
        )}
      </span>
    </div>
  );
}

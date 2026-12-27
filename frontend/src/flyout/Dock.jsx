// The way around the tray panel, the phone app's own bar (mobile/src/components/TabBar.tsx): one round capsule whose bubble stretches from
// tab to tab, and a tab's icon gives a turn when it becomes the present one. Drawn along the capsule the bubble stays under the finger, also
// half way between two tabs, and the screens come along by the same part; let go, both settle on the nearest. Beside it one round button:
// into DeX, or out of it. What scrolls passes under both, frosted.
import React, { useEffect, useRef } from 'react';
import { animate, useMotionValue } from 'framer-motion';
import { LayoutDashboard } from 'lucide-react';
import { PillTabs } from '../ui/PillTabs.jsx';
import { useSystemStore } from '../state/systemStore.js';
import { invokeShell } from '../lib/tauriShell.js';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import { useFlyoutStore } from './flyoutStore.js';
import { sendCommand } from './desktopMirror.js';
import { pageStyle } from './Pager.jsx';

/** What a pane that scrolls or fills leaves free for it: 56 px, 12 px under it and 8 over it. */
export const DOCK_ROOM = 'pb-[76px]';
const MEANT_PX = 6;       // sideways: less is a press that trembled
const PULL = 0.18;        // of a screen: how far it can be drawn past the last one

/** `onGrab`: a finger is on the capsule, every screen has to be there now. */
export default function Dock({ tabs, tab, transition, onGrab = () => {} }) {
  const connected = useSystemStore((s) => s.connectionState === 'connected');
  const desktopVisible = useFlyoutStore((s) => s.desktopVisible);
  const { setTab } = useFlyoutStore.getState();
  const toggleDesktop = () => {
    if (desktopVisible) invokeShell('hide_desktop');
    else sendCommand({ type: 'enterDesktop' });
  };
  const capsule = useRef(null);
  const pill = useRef(null);
  const drag = useRef(null);                   // { x, moved, finger }: the finger's place in tabs (1.5: half way), while it is down
  const behind = useMotionValue(0);            // how far the bubble still has to go to the finger that has just taken it
  const drew = useRef(false);                  // the pointer that is up now has drawn, not pressed
  const last = tabs.length - 1;

  const pages = () => tabs.map(({ id }) => document.getElementById(`fly-pane-${id}`));
  const placeOf = (clientX) => {
    const box = capsule.current.getBoundingClientRect();
    return ((clientX - box.left) / box.width) * tabs.length - 0.5;
  };
  const draw = () => {
    if (!drag.current?.moved) return;
    const at = drag.current.finger + behind.get();
    const inside = Math.min(last, Math.max(0, at));
    pill.current?.slideTo(inside);
    // Past the end the screen resists, so that the finger feels where it is.
    const screen = inside + PULL * Math.max(-1, Math.min(1, at - inside));
    pages().forEach((page, index) => {
      if (page) Object.assign(page.style, { transition: 'none', visibility: Math.abs(index - screen) < 1 ? 'visible' : 'hidden', transform: `translateX(${(index - screen) * 100}%)` });
    });
  };
  const drawn = useRef(draw);
  drawn.current = draw;
  useEffect(() => behind.on('change', () => drawn.current()), [behind]);

  const take = (event) => {
    if (event.button > 0) return;
    drew.current = false;
    drag.current = { x: event.clientX, moved: false, finger: placeOf(event.clientX) };
    onGrab();
  };
  const follow = (event) => {
    const held = drag.current;
    if (!held || (!held.moved && Math.abs(event.clientX - held.x) < MEANT_PX)) return;
    held.finger = placeOf(event.clientX);
    if (!held.moved) {
      held.moved = true;
      capsule.current.setPointerCapture?.(event.pointerId);
      behind.jump(tabs.findIndex((item) => item.id === tab) - held.finger);
      animate(behind, 0, { type: 'spring', visualDuration: 0.18, bounce: 0 });
    }
    draw();
  };
  const letGo = (chosen) => {
    const held = drag.current;
    drag.current = null;
    if (!held?.moved) return;
    drew.current = true;
    behind.stop();
    const index = chosen === null ? tabs.findIndex((item) => item.id === tab) : Math.min(last, Math.max(0, Math.round(held.finger)));
    // From where they stand to their places, by hand: React writes nothing when the tab stays the same.
    pages().forEach((page, i) => page && Object.assign(page.style, pageStyle(i - index)));
    if (tabs[index].id === tab) pill.current?.release();
    else setTab(tabs[index].id);
  };
  return (
    <div className="absolute inset-x-3 bottom-3 z-30 flex h-14 gap-2">
      <div
        ref={capsule}
        className="frost min-w-0 flex-1 touch-none rounded-full border border-border/70 shadow-lg"
        onPointerDown={take}
        onPointerMove={follow}
        onPointerUp={() => letGo()}
        onPointerCancel={() => letGo(null)}
        // The press that ends a draw is none on the tab under it.
        onClickCapture={(event) => { if (drew.current) event.stopPropagation(); drew.current = false; }}
      >
        <PillTabs dock pill={pill} tabs={tabs} active={tab} onChange={setTab} idPrefix="fly" label={t('flyout.panel_adi')} transition={transition} />
      </div>
      {connected && (
        <button
          type="button"
          onClick={toggleDesktop}
          aria-label={desktopVisible ? t('flyout.dexten_cik') : t('flyout.dexe_gec')}
          data-tooltip={desktopVisible ? t('flyout.dexten_cik_ipucu') : t('flyout.dexe_gec_ipucu')}
          aria-keyshortcuts="Control+D"
          className={cn(
            'grid size-14 shrink-0 cursor-pointer place-items-center rounded-full shadow-lg outline-none transition-transform duration-150 focus-visible:ring-2 focus-visible:ring-ring active:scale-90',
            desktopVisible ? 'frost border border-border/70' : 'bg-primary text-primary-foreground',
          )}
        >
          <LayoutDashboard className="size-[22px]" strokeWidth={1.9} />
        </button>
      )}
    </div>
  );
}

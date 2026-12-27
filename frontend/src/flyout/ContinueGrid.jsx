// Five-across tiles: an open window comes forward, anything else is opened.
import React from 'react';
import { motion } from 'framer-motion';
import { Smartphone } from 'lucide-react';
import AppPlate from './AppPlate.jsx';
import { appId, appName } from '../taskbar/launcher/launcherModel.js';
import { invokeShell } from '../lib/tauriShell.js';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import { sendCommand } from './desktopMirror.js';
import { openFromPanel } from './openFromPanel.js';

function activate({ window: win, app }) {
  if (!win) return openFromPanel(app);
  invokeShell('flyout_hide');
  return sendCommand({ type: 'reveal', id: win.id });
}

export default function ContinueGrid({ items }) {
  // Tiles move only when the list itself changes (not while a tab slides past).
  const order = items.map((item) => item.key).join('|');
  return (
    <div className="grid grid-cols-5 gap-y-1.5">
      {items.map((item) => {
        const name = appName(item.app);
        const onPhone = Boolean(item.window?.handoffToPhone);
        return (
          <motion.button
            layout="position"
            layoutDependency={order}
            key={item.key}
            type="button"
            onClick={() => activate(item)}
            title={name}
            aria-label={onPhone ? `${name} · ${t('flyout.telefonda')}` : name}
            className="flex min-w-0 cursor-pointer flex-col items-center group/app gap-1.5 rounded-xl outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <span className="relative">
              <AppPlate pkg={appId(item.app)} name={name} size={50} />
              {onPhone && (
                <span aria-hidden="true" className="absolute -bottom-1 -right-1 grid size-4 place-items-center rounded-full border border-border bg-popover">
                  <Smartphone className="size-2.5" />
                </span>
              )}
              {item.window && !onPhone && <span aria-hidden="true" className="absolute -bottom-[3px] left-1/2 h-[5px] w-3.5 -translate-x-1/2 rounded-full border border-background bg-primary" />}
            </span>
            <span className={cn('w-full truncate px-0.5 text-center text-[11px] leading-[14px]', item.window && 'font-semibold')}>{name}</span>
          </motion.button>
        );
      })}
    </div>
  );
}

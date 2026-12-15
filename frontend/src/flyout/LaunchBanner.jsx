// What a shortcut or "Send to" asked for, while the panel is open: apps waiting for the phone, and how a send went.
import React from 'react';
import { X } from 'lucide-react';
import AppIcon from '../ui/AppIcon.jsx';
import { useLaunchStore } from '../links/launches.js';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import { sendCommand } from './desktopMirror.js';

const TONE = { error: 'text-destructive', warning: 'text-warning', success: 'text-status-active', info: 'text-muted-foreground' };

export default function LaunchBanner() {
  const waiting = useLaunchStore((s) => s.waiting);
  const send = useLaunchStore((s) => s.send);
  if (!waiting.length && !send) return null;
  return (
    <div role="status" className="mx-3 mb-2 shrink-0 rounded-2xl border border-border/70 bg-card px-3 py-2 text-[11px] shadow-xs">
      {waiting.length > 0 && (
        <>
          <p className="text-muted-foreground">{t('links.waiting_title')}</p>
          <ul className="mt-1.5 flex flex-wrap gap-1.5">
            {waiting.map((app) => (
              <li key={app.package} className="flex max-w-full items-center gap-1.5 rounded-full border border-border bg-muted/40 py-0.5 pl-1 pr-1">
                <AppIcon pkg={app.package} displayName={app.display_name} size={18} />
                <span className="min-w-0 truncate">{app.display_name}</span>
                <button
                  type="button"
                  aria-label={t('links.waiting_remove', { name: app.display_name })}
                  onClick={() => sendCommand({ type: 'dropWaiting', package: app.package })}
                  className="grid size-4 cursor-pointer place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-foreground"
                >
                  <X className="size-3" />
                </button>
              </li>
            ))}
          </ul>
        </>
      )}
      {send && <p className={cn(waiting.length && 'mt-1.5', TONE[send.tone] || TONE.info)}>{send.text}</p>}
    </div>
  );
}

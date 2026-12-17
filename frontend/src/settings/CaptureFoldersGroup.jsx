// "Kayıt klasörleri" — where screenshots and videos are saved, one folder for each (Settings › Windows & handoff). Each kind is a
// row with its folder, a button that opens the SHELL's folder picker (the page never names a path to write to:
// src-tauri/src/capture.rs keeps the choice) and, once a folder was chosen, a way back to the default (Pictures / Videos \ OpenDeX).
// Only here, not in the quick DeX panel: it is set once and left. The group exists only in the desktop app: in a plain browser
// captures are downloads and there is nothing to choose.
import React, { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Camera, RotateCcw, Video } from 'lucide-react';
import { Group, useSettingsUi } from './controls.jsx';
import { baseName, foldersAvailable, pickFolder, readFolders, resetFolder } from '../window/captureFolders.js';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';

const KIND_ICON = { screenshots: Camera, videos: Video };

function FolderRow({ kind, label, info, busy, onPick, onReset }) {
  const Icon = KIND_ICON[kind];
  const name = info ? (info.custom && !info.fallback ? baseName(info.path) || info.path : t('capture.varsayilan')) : '…';
  return (
    <div data-capture-folder={kind} className="flex items-center gap-3 px-3.5 py-3">
      <span className="grid size-8 shrink-0 place-items-center rounded-full bg-muted text-muted-foreground" aria-hidden="true">
        <Icon className="size-4" strokeWidth={1.9} />
      </span>
      <span className="min-w-0 flex-1" title={info?.path}>
        <span className="block truncate text-[12.5px] font-semibold leading-[17px] text-foreground">{label}</span>
        <span className="block truncate text-[11px] leading-[15px] text-muted-foreground">{name}</span>
      </span>
      {info?.custom && (
        <button
          type="button"
          aria-label={t('capture.klasor_varsayilana')}
          data-tooltip={t('capture.klasor_varsayilana')}
          disabled={busy}
          onClick={onReset}
          className="grid size-8 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground outline-none transition-colors hover:bg-accent hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring disabled:cursor-default disabled:opacity-50"
        >
          <RotateCcw className="size-4" strokeWidth={1.9} />
        </button>
      )}
      <button
        type="button"
        disabled={busy}
        onClick={onPick}
        className="flex h-8 shrink-0 cursor-pointer items-center rounded-full bg-primary px-3.5 text-[11.5px] font-semibold text-primary-foreground outline-none transition-[background-color,transform] hover:bg-primary/90 focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97] disabled:cursor-default disabled:opacity-60"
      >
        {t('capture.klasor_degistir')}
      </button>
    </div>
  );
}

export default function CaptureFoldersGroup() {
  const [folders, setFolders] = useState(null);
  const [busy, setBusy] = useState(null);
  const [problem, setProblem] = useState(null);
  const { flashId } = useSettingsUi();    // the search lands here and flashes this card

  useEffect(() => {
    if (!foldersAvailable()) return undefined;
    let alive = true;
    readFolders().then((next) => { if (alive) setFolders(next); });
    return () => { alive = false; };
  }, []);

  if (!foldersAvailable()) return null;

  const run = async (kind, action) => {
    setBusy(kind);
    setProblem(null);
    try {
      const next = await action(kind);
      if (next) setFolders(next);                      // null: the picker was cancelled
    } catch {
      setProblem(t('capture.klasor_yazilamaz'));
    } finally {
      setBusy(null);
    }
  };

  const fallback = folders && (folders.screenshots.fallback || folders.videos.fallback);
  const note = problem || (fallback ? t('capture.klasor_yedek') : null);

  return (
    <div data-setting-id="captureFolders" className={cn('space-y-1.5 rounded-2xl transition-colors', flashId === 'captureFolders' && 'settings-flash')}>
      <Group title={t('capture.klasorler')}>
        <FolderRow
          kind="screenshots"
          label={t('capture.klasor_ekran')}
          info={folders?.screenshots}
          busy={busy === 'screenshots'}
          onPick={() => run('screenshots', pickFolder)}
          onReset={() => run('screenshots', resetFolder)}
        />
        <FolderRow
          kind="videos"
          label={t('capture.klasor_video')}
          info={folders?.videos}
          busy={busy === 'videos'}
          onPick={() => run('videos', pickFolder)}
          onReset={() => run('videos', resetFolder)}
        />
      </Group>
      {note && (
        <motion.p initial={{ opacity: 0 }} animate={{ opacity: 1 }} role="status" className={cn('px-1 text-[11px] leading-[15px]', problem ? 'text-destructive' : 'text-muted-foreground')}>
          {note}
        </motion.p>
      )}
    </div>
  );
}

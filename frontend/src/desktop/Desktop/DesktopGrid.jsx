import React from 'react';
import { AnimatePresence } from 'framer-motion';
import { Folder } from 'lucide-react';

import AppIcon from '../../ui/AppIcon.jsx';
import { OpeningRing } from '../../window/OpeningRing.jsx';
import DesktopLoadingSkeleton from '../DesktopLoadingSkeleton.jsx';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { isImeKey } from '../../lib/ime.js';
import { CELLS, COLUMNS, ROWS, SCALE_VALUE, scaleMargin } from './layout.js';

/**
 * Masaüstü ızgarası. AnimatePresence'in DOĞRUDAN çocuğu olan bir <div ref> React 18.3'te "`ref` is not a prop" uyarısı verir
 * (AnimatePresence çocuğun props'unu okur): ref bu yüzden `boxRef` adıyla geçirilip kutuya burada bağlanır.
 */
function GridBox({ boxRef, ...props }) {
  return <div ref={boxRef} {...props} />;
}

/** The slot grid with its icons (or the loading skeleton while the layout is being read). */
export default function DesktopGrid({
  loading, deviceLabel, spin, gridRef, layout, resolve, iconDrag, openMenu, handleItemClick, handleItemDoubleClick, selected, scale,
  iconVersions, iconEpoch, editingId, setEditingId, editingName, setEditingName, handleSaveRename,
}) {
  const dragging = iconDrag.draggingCell;
  const target = iconDrag.overCell;
  return (
    <AnimatePresence mode="wait">
      {loading ? (
        <DesktopLoadingSkeleton key="loading-skeleton" deviceLabel={deviceLabel || t('common.android_cihazi')} />
      ) : (
        <GridBox
          key={spin}
          boxRef={gridRef}
          className="relative grid h-full w-full min-h-0 flex-1 gap-1"
          style={{
            gridTemplateColumns: `repeat(${COLUMNS}, minmax(0, 1fr))`,
            gridTemplateRows: `repeat(${ROWS}, minmax(0, 1fr))`,
          }}
        >
          {Array.from({ length: CELLS }, (_, cell) => {
            const id = layout[cell];
            const entry = resolve(id);
            const occupied = Boolean(entry);
            const isDropTarget = target === cell && !occupied && dragging !== null;

            return (
              <div
                key={cell}
                data-desktop-cell={cell}
                onContextMenu={(event) => openMenu(event, cell, id ?? null)}
                className={cn(
                  'relative grid min-h-0 min-w-0 place-items-center rounded-[8px] transition-colors',
                  isDropTarget && 'bg-accent/45 ring-1 ring-primary/50'
                )}
              >
                {entry && id && (
                  <button
                    type="button"
                    {...iconDrag.bind(cell)}
                    style={iconDrag.styleFor(cell)}
                    onClick={(event) => handleItemClick(event, id, entry)}
                    onDoubleClick={(event) => handleItemDoubleClick(event, id, entry)}
                    aria-label={entry.name}
                    title={entry.name}
                    className={cn(
                      'relative flex size-full min-w-0 touch-none cursor-default flex-col items-center justify-center gap-1 rounded-[8px] px-0.5 py-1 text-center transition-all duration-150 hover:bg-accent/35',
                      selected === id && 'bg-accent/60 ring-1 ring-primary/45 shadow-sm',
                      dragging === cell && 'opacity-90 shadow-lg'
                    )}
                  >
                    <span
                      className="origin-center transition-transform duration-150"
                      style={{ transform: `scale(${SCALE_VALUE[scale] || 1})`, marginBlock: scaleMargin(SCALE_VALUE[scale]) }}
                    >
                      {entry.kind === 'app' ? (
                        <div className="relative flex size-12 items-center justify-center shrink-0 pointer-events-none">
                          <AppIcon
                            pkg={entry.app.package}
                            displayName={entry.app.display_name}
                            size={44}
                            version={iconVersions[entry.app.package] || iconEpoch}
                          />
                          <OpeningRing pkg={entry.app.package} />
                        </div>
                      ) : (
                        <span className="relative grid size-11 place-items-center rounded-[12px] border border-border/80 bg-muted/80 text-foreground/85 shadow-sm liquid-edge overflow-hidden">
                          {entry.appIds && entry.appIds.length > 0 ? (
                            <div className="grid grid-cols-2 gap-0.5 p-1 size-full place-items-center">
                              {entry.appIds.slice(0, 4).map((pkg) => (
                                <div key={pkg} className="size-4 flex items-center justify-center overflow-hidden">
                                  <AppIcon pkg={pkg} size={15} />
                                </div>
                              ))}
                            </div>
                          ) : (
                            <Folder className="size-6 text-app-files" strokeWidth={1.9} />
                          )}
                          {entry.appIds && entry.appIds.length > 0 && (
                            <span className="absolute -top-1 -right-1 flex size-4 items-center justify-center rounded-full bg-primary text-[11px] font-bold text-primary-foreground shadow-sm">
                              {entry.appIds.length}
                            </span>
                          )}
                        </span>
                      )}
                    </span>

                    {editingId === id ? (
                      <input
                        type="text"
                        autoFocus
                        aria-label={t('files.yeni_ad')}
                        value={editingName}
                        onChange={(e) => setEditingName(e.target.value)}
                        onKeyDown={(e) => {
                          e.stopPropagation();
                          if (isImeKey(e)) return;
                          if (e.key === 'Enter') handleSaveRename(id);
                          if (e.key === 'Escape') setEditingId(null);
                        }}
                        onBlur={() => handleSaveRename(id)}
                        onClick={(e) => e.stopPropagation()}
                        onDoubleClick={(e) => e.stopPropagation()}
                        className="w-full text-center text-[11px] font-medium leading-[13px] bg-popover text-foreground rounded border border-primary px-1 py-0.5 outline-none shadow-sm z-20"
                      />
                    ) : (
                      <span className="desktop-ink w-full truncate px-1 text-[11px] font-medium leading-[13px] select-none">
                        {entry.name}
                      </span>
                    )}
                  </button>
                )}
              </div>
            );
          })}
        </GridBox>
      )}
    </AnimatePresence>
  );
}

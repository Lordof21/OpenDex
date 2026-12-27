// The layout editor, over the picture itself: the points are dragged where the game has its buttons, and everything else is in one body at the
// lower edge (Capsule.jsx). Design: docs/design/KEYMAPPER.md
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { Crosshair, Ellipsis, Move, Play, Redo2, ScanEye, Undo2 } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { pushEscapeHandler } from '../../lib/escapeStack.js';
import { t } from '../../i18n/index.js';
import VirtualPad from '../../gamepad/VirtualPad.jsx';
import Button from '../../ui/Button.jsx';
import { isWindowKey, useKeymapStore } from '../keymapStore.js';
import { LIMITS, findConflicts, hitPoint, roundPosition } from '../model.js';
import { Capsule } from './Capsule.jsx';
import InputPage from './InputPage.jsx';
import LayoutPanel from './LayoutPanel.jsx';
import NodePanel from './NodePanel.jsx';
import NodeView from './NodeView.jsx';
import { CopyFromDialog, ImportDialog } from './dialogs.jsx';
import { freeSpot, snapPosition } from './snapping.js';
import { useKeymapActivity } from './useKeymapActivity.js';
import { isWaitingForKey } from './useListen.js';
import { tip } from './tip.js';

const EMPTY = Object.freeze([]);
const NARROW_PX = 560;
const NUDGE = 0.005;
const NUDGE_FINE = 0.001;
const SIZE_FIELD = { tap: ['size', LIMITS.tapSize], dpad: ['radius', LIMITS.dpadRadius], look: ['radius', LIMITS.lookRadius] };
const isTyping = (target) => Boolean(target?.closest?.('input, textarea, select, [contenteditable="true"]'));

/** 40 px, round; with room it says its name. */
function CapsuleButton({ icon: Icon, label, short, showName = false, on = false, className, ...rest }) {
  return (
    <button
      type="button"
      aria-label={label}
      {...(showName ? null : tip(label))}
      className={cn(
        'flex h-10 min-w-10 shrink-0 cursor-pointer items-center justify-center gap-1.5 rounded-full text-[12px] font-semibold outline-none transition-[background-color,color,transform] duration-150 hover:bg-accent active:scale-95 focus-visible:ring-2 focus-visible:ring-ring disabled:pointer-events-none disabled:opacity-35',
        showName && 'px-3',
        on && 'bg-muted',
        className,
      )}
      {...rest}
    >
      {Icon && <Icon className="size-4 shrink-0" aria-hidden="true" />}
      {showName && <span>{short}</span>}
    </button>
  );
}
const Divider = () => <span aria-hidden="true" className="mx-0.5 h-5 w-px shrink-0 bg-border" />;

export default function Workbench({ win, layoutKeyId, device, deviceKnown = true, frame, isHeaderOpen = false, onClose }) {
  // Where the layout is kept: the window's own (`win:<id>`) or the app's.
  const pkg = layoutKeyId || win.package;
  const ownLayout = isWindowKey(pkg);
  const nodes = useKeymapStore((s) => s.presets[pkg]) ?? EMPTY;
  const uiPrefs = useKeymapStore((s) => s.uiPrefs);
  const mouseLook = useKeymapStore((s) => s.prefs.mouseLook);
  const canUndo = useKeymapStore((s) => (s.history[pkg]?.past.length ?? 0) > 0);
  const canRedo = useKeymapStore((s) => (s.history[pkg]?.future.length ?? 0) > 0);
  const layoutEnabled = useKeymapStore((s) => !s.layoutOff[pkg]);

  const frameRef = useRef(null);
  const [selectedId, setSelectedId] = useState(null);
  const [preview, setPreview] = useState(null);        // { id, patch, guides } while something is dragged
  const [page, setPage] = useState(null);              // the layout panel's page, or null: closed
  const [dialog, setDialog] = useState(null);          // 'import' | 'copy'
  const [notice, setNotice] = useState(null);
  const [listenFor, setListenFor] = useState(null);    // a new point waits for its inputs at once
  const [input, setInput] = useState(null);            // { id, side }: the page of one input of that point
  // "Try it": keys, mouse and controller really go to the phone, and the points light up. The editor's body stays.
  const trying = useKeymapStore((s) => s.livePlayWindowId === win.id);
  const setTrying = useCallback((on) => useKeymapStore.getState().setLivePlayWindowId(on ? win.id : null), [win.id]);
  const narrow = frame.box.w > 0 && frame.box.w < NARROW_PX;

  const shown = useMemo(() => (preview ? nodes.map((n) => (n.id === preview.id ? { ...n, ...preview.patch } : n)) : nodes), [nodes, preview]);
  const shownRef = useRef(shown);
  shownRef.current = shown;
  const conflicts = useMemo(() => findConflicts(shown), [shown]);
  const selected = shown.find((n) => n.id === selectedId) || null;
  const activity = useKeymapActivity(win.id);
  const hud = useMemo(() => ({ scale: uiPrefs.hudScale, opacity: uiPrefs.hudOpacity, showLabels: true }), [uiPrefs.hudScale, uiPrefs.hudOpacity]);

  const select = useCallback((id) => {
    setInput(null);
    setSelectedId(id);
    if (id) setPage(null);
  }, []);
  useEffect(() => {
    if (selectedId && !nodes.some((n) => n.id === selectedId)) setSelectedId(null);
  }, [nodes, selectedId]);
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(null), 2200);
    return () => clearTimeout(timer);
  }, [notice]);

  // ───────────────────────────────────────────────────────────────────────────────────────────── The layout
  const actions = useMemo(() => ({
    update: (patch, coalesce) => useKeymapStore.getState().updateNodeInPackage(pkg, selectedId, patch, coalesce ? { coalesce } : undefined),
    remove: () => {
      useKeymapStore.getState().removeNodeFromPackage(pkg, selectedId);
      setSelectedId(null);
    },
    duplicate: () => {
      const id = useKeymapStore.getState().duplicateNodeInPackage(pkg, selectedId);
      if (id) setSelectedId(id);
    },
  }), [pkg, selectedId]);

  const addNode = useCallback((type) => {
    const store = useKeymapStore.getState();
    const current = store.getKeymapForPackage(pkg);
    const existing = type !== 'tap' && current.find((n) => n.type === type);
    if (existing) {
      select(existing.id);                              // there is one of each: it is the one that is meant
      return;
    }
    const free = (stick, other) => (current.some((n) => n.pad === stick) ? other : stick);
    const defaults = {
      tap: { key: '', ...freeSpot(current) },
      dpad: { pad: free('left', 'right'), ...freeSpot(current, { rx: 0.2, ry: 0.68 }) },
      look: { pad: free('right', 'left'), ...freeSpot(current, { rx: 0.72, ry: 0.45 }) },
    };
    const id = store.addNodeToPackage(pkg, { type, ...defaults[type] });
    if (!id) return;
    if (type === 'tap') setListenFor(id);
    select(id);
  }, [pkg, select]);

  const runUndo = useCallback(() => useKeymapStore.getState().undoKeymap(pkg), [pkg]);
  const runRedo = useCallback(() => useKeymapStore.getState().redoKeymap(pkg), [pkg]);
  const exportLayout = async () => {
    try {
      await navigator.clipboard.writeText(useKeymapStore.getState().exportLayout(pkg));
      setNotice(t('keymapper.duzen_panoya_kopyalandi'));
    } catch {
      setNotice(t('keymapper.pano_kullanilamadi'));
    }
  };

  // ───────────────────────────────────────────────────────────────────────────────────────────── Drag and resize
  const beginGesture = useCallback((e, node, compute) => {
    const el = frameRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    if (!(rect.width > 0) || !(rect.height > 0)) return;
    const start = { x: e.clientX, y: e.clientY };
    let last = null;
    let moved = false;
    const onMove = (ev) => {
      if (!moved && Math.hypot(ev.clientX - start.x, ev.clientY - start.y) < 3) return;
      moved = true;
      last = compute(ev, rect);
      setPreview({ id: node.id, patch: last.patch, guides: last.guides });
    };
    const finish = (commit) => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      window.removeEventListener('pointercancel', onCancel);
      setPreview(null);
      if (commit && moved && last) useKeymapStore.getState().updateNodeInPackage(pkg, node.id, last.patch);
    };
    const onUp = () => finish(true);
    const onCancel = () => finish(false);
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onCancel);
  }, [pkg]);

  const onNodePointerDown = useCallback((e, node) => {
    if (trying || e.button !== 0) return;
    if (e.target.closest?.('[data-resize-handle]')) return;
    e.preventDefault();
    e.stopPropagation();
    select(node.id);
    const rect = frameRef.current?.getBoundingClientRect();
    if (!rect) return;
    const grabX = e.clientX - (rect.left + node.rx * rect.width);
    const grabY = e.clientY - (rect.top + node.ry * rect.height);
    beginGesture(e, node, (ev, r) => {
      const snapped = snapPosition(
        { rx: (ev.clientX - grabX - r.left) / r.width, ry: (ev.clientY - grabY - r.top) / r.height },
        { nodes: shownRef.current, selfId: node.id, enabled: uiPrefs.snap && !ev.altKey, grid: uiPrefs.grid, frame: { w: r.width, h: r.height } },
      );
      return { patch: { rx: roundPosition(snapped.rx), ry: roundPosition(snapped.ry) }, guides: snapped.guides };
    });
  }, [beginGesture, trying, select, uiPrefs.grid, uiPrefs.snap]);

  const onResizeStart = useCallback((e, node) => {
    if (trying || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();
    const [field, limits] = SIZE_FIELD[node.type];
    const short = Math.min(device.w, device.h) || 720;
    beginGesture(e, node, (ev, r) => {
      const centerX = r.left + node.rx * r.width;
      const devicePx = Math.abs(ev.clientX - centerX) / (r.width / (device.w || r.width));
      const value = Math.min(limits.max, Math.max(limits.min, devicePx / short));
      return { patch: { [field]: Math.round(value * 10000) / 10000 }, guides: { x: null, y: null } };
    });
  }, [beginGesture, device.h, device.w, trying]);

  // ───────────────────────────────────────────────────────────────────────────────────────────────── Shortcuts
  useEffect(() => {
    if (trying || dialog) return undefined;
    const onKeyDown = (e) => {
      if (isWaitingForKey() || isTyping(e.target)) return;
      const mod = e.ctrlKey || e.metaKey;
      const key = e.key.toLowerCase();
      if (mod && key === 'z') {
        e.preventDefault();
        if (e.shiftKey) runRedo();
        else runUndo();
        return;
      }
      if (mod && key === 'y') {
        e.preventDefault();
        runRedo();
        return;
      }
      if (!selectedId) return;
      if (mod && key === 'd') {
        e.preventDefault();
        actions.duplicate();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        actions.remove();
      } else if (e.key.startsWith('Arrow') && !mod) {
        e.preventDefault();
        const node = shownRef.current.find((n) => n.id === selectedId);
        if (!node) return;
        const step = e.shiftKey ? NUDGE_FINE : NUDGE;
        const dx = e.key === 'ArrowRight' ? step : e.key === 'ArrowLeft' ? -step : 0;
        const dy = e.key === 'ArrowDown' ? step : e.key === 'ArrowUp' ? -step : 0;
        actions.update({ rx: roundPosition(node.rx + dx), ry: roundPosition(node.ry + dy) }, `nudge:${selectedId}`);
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [actions, dialog, runRedo, runUndo, selectedId, trying]);

  // Esc takes one step back at a time: out of trying, then the open panel, and last the editor (KeymapperOverlay.jsx).
  const open = page !== null || selectedId !== null;
  useEffect(() => {
    if (!trying && !open) return undefined;
    return pushEscapeHandler(() => {
      if (trying) {
        setTrying(false);
        return;
      }
      setPage(null);
      setSelectedId(null);
    });
  }, [trying, open, setTrying]);

  const guides = preview?.guides;
  const side = selected && input?.id === selected.id ? input.side : null;
  const view = trying ? 'try' : page ? 'layout' : selected ? `node:${selected.id}${side ? `:${side}` : ''}` : 'capsule';
  // Of the point that is selected; it stays where it was while it is dragged.
  const at = nodes.find((n) => n.id === selectedId);
  const spot = useMemo(
    () => (at && !page ? { x: frame.rect.left + at.rx * frame.rect.width, y: frame.rect.top + at.ry * frame.rect.height } : null),
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [at?.rx, at?.ry, page, frame.rect],
  );
  const points = useMemo(
    () => nodes.map((n) => ({ x: frame.rect.left + n.rx * frame.rect.width, y: frame.rect.top + n.ry * frame.rect.height })),
    [nodes, frame.rect],
  );
  const has = (type) => nodes.some((n) => n.type === type);

  return (
    <>
      {/* The rectangle in which the picture is really drawn. Points are shares of it. */}
      <div
        ref={frameRef}
        data-keymap-frame=""
        data-testid="keymap-frame"
        style={{ position: 'absolute', ...frame.style }}
        onPointerDown={(e) => {
          if (e.target !== e.currentTarget) return;
          setSelectedId(null);
          setPage(null);
        }}
        className={cn('outline-1 outline-dashed outline-primary/50', trying && 'pointer-events-none')}
      >
        {uiPrefs.grid && (
          <span
            aria-hidden="true"
            className="pointer-events-none absolute inset-0"
            style={{
              backgroundImage: 'linear-gradient(to right, rgb(255 255 255 / 0.10) 1px, transparent 1px), linear-gradient(to bottom, rgb(255 255 255 / 0.10) 1px, transparent 1px)',
              backgroundSize: '2.5% 2.5%',
            }}
          />
        )}
        <span aria-hidden="true" className="pointer-events-none absolute inset-y-0 left-1/2 w-px bg-primary/25" />
        <span aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-1/2 h-px bg-primary/25" />
        {guides?.x != null && <span aria-hidden="true" data-guide="x" className="pointer-events-none absolute inset-y-0 w-px bg-primary" style={{ left: `${guides.x * 100}%` }} />}
        {guides?.y != null && <span aria-hidden="true" data-guide="y" className="pointer-events-none absolute inset-x-0 h-px bg-primary" style={{ top: `${guides.y * 100}%` }} />}

        {shown.map((node) => {
          const point = hitPoint(node, device.w, device.h);
          return (
            <NodeView
              key={node.id}
              node={node}
              frame={{ w: frame.rect.width, h: frame.rect.height }}
              device={device}
              mode="edit"
              selected={node.id === selectedId && !trying}
              active={activity}
              conflict={conflicts.has(node.id)}
              dimmed={!layoutEnabled}
              hud={hud}
              coordsText={node.id === selectedId && !trying ? (deviceKnown ? `${point.x} × ${point.y} px` : `${(node.rx * 100).toFixed(1)}% · ${(node.ry * 100).toFixed(1)}%`) : null}
              onPointerDown={trying ? undefined : onNodePointerDown}
              onResizeStart={onResizeStart}
            />
          );
        })}
      </div>

      <Capsule view={view} wide={view !== 'capsule' && view !== 'try'} box={frame.box} points={points} point={spot} headerOpen={isHeaderOpen} away={Boolean(preview)}
        lead={(
          <AnimatePresence>
            {view === 'capsule' && nodes.length === 0 && (
              <motion.div
                key="empty"
                data-workbench-chrome=""
                data-testid="keymap-empty"
                initial={{ opacity: 0, y: 8 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0 }}
                className="pointer-events-auto flex max-w-xs flex-col items-center gap-3 rounded-[26px] border border-border/70 p-4 text-center text-popover-foreground shadow-window frost"
              >
                <p className="text-[12.5px] font-semibold">{t('keymapper.duzen_bos')}</p>
                <p className="text-[11px] leading-snug text-muted-foreground">{t('keymapper.bos_duzen_nasil')}</p>
                <Button size="lg" onClick={() => setPage('templates')}>{t('keymapper.sablon_sec')}</Button>
              </motion.div>
            )}
          </AnimatePresence>
        )}
      >
        {view === 'capsule' && (
          <div role="toolbar" aria-label={t('window.tus_duzeni')} className="flex items-center gap-0.5">
            <CapsuleButton icon={Undo2} label={t('keymapper.geri_al_ctrl_z')} disabled={!canUndo} onClick={runUndo} />
            <CapsuleButton icon={Redo2} label={t('keymapper.yinele_ctrl_y')} disabled={!canRedo} onClick={runRedo} />
            <Divider />
            <CapsuleButton icon={Crosshair} data-add="tap" label={t('keymapper.tus_ekle')} short={t('keymapper.nokta_dugme')} showName={!narrow} onClick={() => addNode('tap')} />
            <CapsuleButton icon={Move} data-add="dpad" label={t('keymapper.joystick_ekle')} short={t('keymapper.nokta_hareket')} showName={!narrow} on={has('dpad')} onClick={() => addNode('dpad')} />
            <CapsuleButton icon={ScanEye} data-add="look" label={t('keymapper.bakis_alani_ekle')} short={t('keymapper.bakis_etiketi_kisa')} showName={!narrow} on={has('look')} onClick={() => addNode('look')} />
            <Divider />
            <CapsuleButton icon={Play} data-testid="live-play-toggle" label={t('keymapper.dene_ne')} short={t('keymapper.dene')} showName={!narrow} disabled={nodes.length === 0 || !layoutEnabled} onClick={() => setTrying(true)} />
            <CapsuleButton icon={Ellipsis} label={t('keymapper.daha_fazla')} onClick={() => setPage(nodes.length ? 'pad' : 'templates')} />
            <Button size="lg" className="px-5" onClick={onClose}>{t('keymapper.bitti')}</Button>
          </div>
        )}
        {view === 'try' && (
          <div data-testid="live-play-band" className="flex items-center gap-3 pl-3">
            <span aria-hidden="true" className="size-2 shrink-0 animate-pulse rounded-full bg-status-active" />
            <span className="min-w-0 truncate text-[12px] font-semibold">{t(narrow ? 'keymapper.dene' : 'keymapper.deniyorsun')}</span>
            <Button size="lg" onClick={() => setTrying(false)}>{t('keymapper.denemeyi_bitir')}</Button>
          </div>
        )}
        {view === 'layout' && (
          <LayoutPanel
            page={page}
            setPage={setPage}
            onBack={() => setPage(null)}
            appPkg={win.package}
            layoutPkg={pkg}
            nodes={nodes}
            own={ownLayout}
            enabled={layoutEnabled}
            onNotice={setNotice}
            onApplied={() => { setPage(null); setNotice(t('keymapper.sablon_uygulandi')); }}
            onOwn={(own) => { useKeymapStore.getState().setWindowLayoutOwned(win.id, win.package, own); }}
            onPromote={() => { if (useKeymapStore.getState().promoteWindowLayout(win.id, win.package)) setNotice(t('keymapper.uygulama_duzeni_guncellendi')); }}
            onExport={exportLayout}
            onImport={() => setDialog('import')}
            onCopy={() => setDialog('copy')}
            onClear={() => {
              useKeymapStore.getState().clearPackageKeymap(pkg);
              setPage(null);
              setNotice(t('keymapper.duzen_temizlendi_geri_alabilirsin'));
            }}
          />
        )}
        {side && view.startsWith('node:') && <InputPage side={side} node={selected} update={actions.update} onBack={() => setInput(null)} />}
        {selected && !side && view.startsWith('node:') && (
          <NodePanel
            node={selected}
            nodes={shown}
            device={device}
            deviceKnown={deviceKnown}
            actions={actions}
            mouseLook={mouseLook}
            setMouseLook={(on) => useKeymapStore.getState().setMousePrefs({ mouseLook: on })}
            onSelect={select}
            onClose={() => setSelectedId(null)}
            onOpenInput={(which) => setInput({ id: selected.id, side: which })}
            autoListen={listenFor === selected.id}
            onListening={() => setListenFor(null)}
          />
        )}
      </Capsule>
      <VirtualPad className={trying ? 'bottom-20' : undefined} />

      <AnimatePresence>
        {notice && (
          <motion.div
            key="notice"
            role="status"
            data-testid="keymap-notice"
            initial={{ opacity: 0, y: -8 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            className={cn('pointer-events-none absolute inset-x-0 z-50 flex justify-center', isHeaderOpen ? 'top-12' : 'top-3')}
          >
            <span className="rounded-full bg-primary px-4 py-2 text-[11.5px] font-semibold text-primary-foreground shadow-window">{notice}</span>
          </motion.div>
        )}
      </AnimatePresence>

      <ImportDialog
        open={dialog === 'import'}
        onClose={() => setDialog(null)}
        onImport={(text) => {
          const result = useKeymapStore.getState().importLayout(pkg, text);
          if (result.ok) setPage(null);
          return result;
        }}
      />
      <CopyFromDialog
        open={dialog === 'copy'}
        onClose={() => setDialog(null)}
        sources={dialog === 'copy' ? useKeymapStore.getState().packagesWithLayouts(pkg) : EMPTY}
        onCopy={(from) => {
          useKeymapStore.getState().copyLayout(from, pkg);
          setPage(null);
          setDialog(null);
        }}
      />
    </>
  );
}

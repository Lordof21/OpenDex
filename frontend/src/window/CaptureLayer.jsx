// The capture layer of one window: choosing a part of its picture with the mouse (screenshot or video), the frame that stays while a
// part is being recorded, and the shelf that shows what was just captured. It sits over the whole window frame, beside the Hub;
// only the window's picture is dimmed and selectable (the part of it that is visible), so the title bar stays usable.
//
// Nothing the user does here reaches the phone: the layer is not inside the picture's element, and it takes the keyboard focus, so
// neither the pointer nor the keys are injected while a rectangle is being drawn.
//
// The geometry (what is selectable, what a rectangle is in the stream's own pixels) is captureRegion.js; the capture itself is
// screenshot.js / recording.js, which cut from the picture's canvas — never from the screen — so nothing drawn here is in the result.
import React, { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Camera, Crop, FolderOpen, Square, Video, X } from 'lucide-react';
import { IconButton } from '../ui/IconButton.jsx';
import Button from '../ui/Button.jsx';
import { Segmented } from '../flyout/parts.jsx';
import { pushEscapeHandler } from '../lib/escapeStack.js';
import { isImeKey } from '../lib/ime.js';
import { inTauri } from '../lib/isTauri.js';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import { closeArea, hideShelf, setAreaMode, useCaptureStore } from './captureStore.js';
import { baseName, revealCapture } from './captureFolders.js';
import { contentRect, dragRect, intersect, isSelection, moveRect, resizeRect, sizeLabel, toSource } from './captureRegion.js';
import { pictureOf, takeScreenshot } from './screenshot.js';
import { startRecording, stopRecording, useRecordingStore } from './recording.js';

const SCRIM = 'rgba(0, 0, 0, 0.45)';
const SHELF_MS = 6000;
const FLASH_MS = 180;
const HANDLE_AT = { nw: [0, 0], n: [0.5, 0], ne: [1, 0], e: [1, 0.5], se: [1, 1], s: [0.5, 1], sw: [0, 1], w: [0, 0.5] };
const HANDLE_CURSOR = { nw: 'nwse-resize', se: 'nwse-resize', ne: 'nesw-resize', sw: 'nesw-resize', n: 'ns-resize', s: 'ns-resize', e: 'ew-resize', w: 'ew-resize' };

const px = (rect) => ({ left: rect.x, top: rect.y, width: rect.w, height: rect.h });
const wait = (ms) => new Promise((resolve) => { window.setTimeout(resolve, ms); });
const clock = (ms) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};
const near = (a, b) => Math.abs(a - b) < 0.5;
const sameRect = (a, b) => near(a.x, b.x) && near(a.y, b.y) && near(a.w, b.w) && near(a.h, b.h);

/**
 * Where the window's picture is, in the layer's own coordinates: the picture as drawn (`content`), the part of it that can be seen
 * (`visible`), and its size in stream pixels (`src`). Null while the window has no picture.
 */
function usePictureGeometry(winId, rootRef) {
  const [geom, setGeom] = useState(null);
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return undefined;
    let watched = null;
    let observer = null;
    const measure = () => {
      const picture = pictureOf(winId);
      if (!picture) {
        setGeom(null);
        return;
      }
      if (picture !== watched) {
        watched = picture;
        observer?.disconnect();
        if (typeof ResizeObserver !== 'undefined') {
          observer = new ResizeObserver(measure);
          [root, picture, picture.parentElement].filter(Boolean).forEach((el) => observer.observe(el));
        }
      }
      const origin = root.getBoundingClientRect();
      const local = (r) => ({ x: r.left - origin.left, y: r.top - origin.top, w: r.width, h: r.height });
      const src = { w: picture.width, h: picture.height };
      const content = contentRect(local(picture.getBoundingClientRect()), src, getComputedStyle(picture).objectFit);
      const visible = intersect(content, local((picture.parentElement || picture).getBoundingClientRect()));
      setGeom((prev) => (prev && prev.src.w === src.w && prev.src.h === src.h && sameRect(prev.content, content) && sameRect(prev.visible, visible) ? prev : { content, visible, src }));
    };
    measure();
    window.addEventListener('resize', measure);
    const timer = setInterval(measure, 400);          // the canvas can be replaced (a new stream) without anything resizing
    return () => {
      window.removeEventListener('resize', measure);
      clearInterval(timer);
      observer?.disconnect();
    };
  }, [winId, rootRef]);
  return geom;
}

export default function CaptureLayer({ winId }) {
  const area = useCaptureStore((s) => (s.area && s.area.winId === winId ? s.area : null));
  const shelf = useCaptureStore((s) => (s.shelf && s.shelf.winId === winId ? s.shelf : null));
  const rootRef = useRef(null);
  return (
    <div ref={rootRef} className="pointer-events-none absolute inset-0 z-[115]">
      {area && <AreaLayer area={area} winId={winId} rootRef={rootRef} />}
      <AnimatePresence>{shelf && <Shelf key={shelf.id} item={shelf} />}</AnimatePresence>
    </div>
  );
}

function AreaLayer({ area, winId, rootRef }) {
  const geom = usePictureGeometry(winId, rootRef);
  useEffect(() => {
    if (!geom) {
      const timer = setTimeout(() => { if (!pictureOf(winId)) closeArea(); }, 1200);   // a picture that is only late is waited for
      return () => clearTimeout(timer);
    }
    return undefined;
  }, [geom, winId]);
  if (!geom) return null;
  return area.phase === 'recording'
    ? <RecordingFrame area={area} winId={winId} geom={geom} />
    : <Picker area={area} winId={winId} geom={geom} rootRef={rootRef} />;
}

// ─── Choosing a part ────────────────────────────────────────────────────────────────────────────────────────────

function Picker({ area, winId, geom, rootRef }) {
  const reduce = useReducedMotion();
  const { visible, content, src } = geom;
  const geomRef = useRef(geom);
  geomRef.current = geom;
  const [rect, setRectState] = useState(null);
  const rectRef = useRef(null);
  const setRect = (next) => { rectRef.current = next; setRectState(next); };
  const [phase, setPhase] = useState('idle');          // idle · dragging · ready · counting · flash
  const phaseRef = useRef('idle');
  const to = (next) => { phaseRef.current = next; setPhase(next); };
  const [count, setCount] = useState(0);
  const drag = useRef(null);
  const bound = useRef(null);                       // the listeners of the drag that is running
  const cancelled = useRef(false);
  const pickerRef = useRef(null);
  const { mode, title } = area;

  const point = (e) => {
    const origin = rootRef.current.getBoundingClientRect();
    return { x: e.clientX - origin.left, y: e.clientY - origin.top };
  };
  const region = (r) => toSource(r, geomRef.current.content, geomRef.current.src);

  // The keyboard belongs to the layer while it is open (so no key goes to the phone), and Esc steps back one level at a time.
  useEffect(() => { pickerRef.current?.focus({ preventScroll: true }); }, []);
  useEffect(() => pushEscapeHandler(() => {
    if (phaseRef.current === 'counting') {
      cancelled.current = true;
      setCount(0);
      to(rectRef.current ? 'ready' : 'idle');
    } else if (rectRef.current) {
      setRect(null);
      to('idle');
    } else {
      closeArea();
    }
  }), []);   // eslint-disable-line react-hooks/exhaustive-deps

  // A picture that changed size under a selection makes the selection mean something else: start again.
  const sizeKey = `${Math.round(visible.w)}x${Math.round(visible.h)}x${src.w}x${src.h}`;
  const seen = useRef(sizeKey);
  useEffect(() => {
    if (seen.current === sizeKey) return;
    seen.current = sizeKey;
    if (rectRef.current && phaseRef.current !== 'counting') {
      setRect(null);
      to('idle');
    }
  }, [sizeKey]);   // eslint-disable-line react-hooks/exhaustive-deps

  // The close that follows the flash belongs to this picker: left running after it, it would close the next selection.
  const closing = useRef(0);
  useEffect(() => () => window.clearTimeout(closing.current), []);
  const commitImage = (r) => {
    to('flash');
    takeScreenshot(winId, title, region(r));
    closing.current = window.setTimeout(closeArea, reduce ? 0 : FLASH_MS);
  };

  const startVideo = async (r) => {
    const part = r ? region(r) : null;
    cancelled.current = false;
    to('counting');
    for (let n = 3; n > 0; n -= 1) {
      setCount(n);
      await wait(1000);                                 // eslint-disable-line no-await-in-loop
      if (cancelled.current) return;
    }
    setCount(0);
    const started = await startRecording(winId, title, part);
    if (!started || !part) closeArea();                 // a part: the layer stays as the frame (startRecording told the store)
  };

  const wholeWindow = () => {
    if (mode === 'image') {
      takeScreenshot(winId, title, null);
      closeArea();
    } else {
      startVideo(null);
    }
  };

  const confirm = () => {
    const r = rectRef.current;
    if (!r || !isSelection(r)) return;
    if (mode === 'image') commitImage(r);
    else startVideo(r);
  };

  const begin = (e, kind, handle) => {
    if (e.button !== 0 || phaseRef.current === 'counting' || phaseRef.current === 'flash') return;
    e.preventDefault();
    e.stopPropagation();
    drag.current = { kind, handle, start: point(e), rect0: rectRef.current };
    if (kind === 'new') {
      setRect(null);
      to('dragging');
    }
    pickerRef.current?.focus({ preventScroll: true });
    unbind();
    bound.current = { onMove, onUp };
    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
    window.addEventListener('pointercancel', onUp);
  };

  function unbind() {
    if (!bound.current) return;
    window.removeEventListener('pointermove', bound.current.onMove);
    window.removeEventListener('pointerup', bound.current.onUp);
    window.removeEventListener('pointercancel', bound.current.onUp);
    bound.current = null;
  }

  function onMove(e) {
    const d = drag.current;
    if (!d) return;
    const p = point(e);
    const bounds = geomRef.current.visible;
    if (d.kind === 'new') setRect(dragRect(d.start, p, bounds, { square: e.shiftKey, center: e.altKey }));
    else if (d.kind === 'move') setRect(moveRect(d.rect0, p.x - d.start.x, p.y - d.start.y, bounds));
    else setRect(resizeRect(d.rect0, d.handle, p.x - d.start.x, p.y - d.start.y, bounds));
  }

  function onUp(e) {
    unbind();
    const d = drag.current;
    drag.current = null;
    if (!d) return;
    const r = rectRef.current;
    if (d.kind !== 'new') return;
    if (e.type === 'pointercancel' || !isSelection(r)) {            // a click, not a selection
      setRect(null);
      to('idle');
    } else {
      to('ready');                                                   // image and video alike: adjust it, then Take / Start
    }
  }
  useEffect(() => unbind, []);   // eslint-disable-line react-hooks/exhaustive-deps

  const onKeyDown = (e) => {
    if (e.key === 'Escape' || isImeKey(e)) return;         // the escape stack has Esc; a key of the IME is not ours
    e.stopPropagation();
    if (e.key === 'Enter') {
      e.preventDefault();
      confirm();
    } else if (e.key.startsWith('Arrow') && rectRef.current && phaseRef.current === 'ready') {
      e.preventDefault();
      const step = e.shiftKey ? 10 : 1;
      const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
      const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
      setRect(moveRect(rectRef.current, dx, dy, geomRef.current.visible));
    }
  };

  // Switching kind with a rectangle in hand keeps it, and its action bar stays for the new kind.
  const switchMode = (next) => {
    setAreaMode(next);
    if (rectRef.current && phaseRef.current === 'dragging') return;
    if (rectRef.current) to('ready');
  };

  const clip = { ...px(visible) };
  const inClip = (r) => ({ left: r.x - visible.x, top: r.y - visible.y, width: r.w, height: r.h });
  const ready = phase === 'ready';
  const showBox = Boolean(rect) && phase !== 'idle';
  const label = rect ? sizeLabel(region(rect)) : '';
  const chipAbove = rect ? rect.y - visible.y > 30 : true;

  return (
    <div role="group" aria-label={t('capture.secim_etiketi')} className="absolute inset-0">
      {/* The dim: the whole picture, or everything but the rectangle. */}
      <motion.div
        aria-hidden="true"
        className="pointer-events-none absolute overflow-hidden"
        style={clip}
        initial={reduce ? false : { opacity: 0 }}
        animate={{ opacity: 1 }}
        transition={{ duration: 0.16 }}
      >
        {!showBox && <div className="absolute inset-0" style={{ background: SCRIM }} />}
        {showBox && (
          <div
            className="absolute rounded-[2px] outline outline-[1.5px] outline-white"
            style={{ ...inClip(rect), boxShadow: `0 0 0 9999px ${SCRIM}, 0 0 0 1px rgba(0,0,0,0.5)` }}
          >
            {phase === 'flash' && !reduce && (
              <motion.span className="absolute inset-0 bg-white" initial={{ opacity: 0.55 }} animate={{ opacity: 0 }} transition={{ duration: FLASH_MS / 1000 }} />
            )}
          </div>
        )}
      </motion.div>

      {/* Where the pointer is caught: the visible picture. */}
      <div
        ref={pickerRef}
        tabIndex={-1}
        data-capture-picker=""
        className={cn('pointer-events-auto absolute touch-none outline-none', phase === 'counting' || phase === 'flash' ? 'cursor-default' : 'cursor-crosshair')}
        style={clip}
        onPointerDown={(e) => begin(e, 'new')}
        onKeyDown={onKeyDown}
        onContextMenu={(e) => e.preventDefault()}
      />

      {/* A chosen rectangle: size, a body to move it by and handles — while it can still be adjusted. */}
      {showBox && (
        <>
          <span
            aria-hidden="true"
            className="pointer-events-none absolute rounded-full bg-black/70 px-2 py-0.5 font-mono text-[10.5px] font-semibold tabular-nums text-white"
            style={{ left: rect.x, top: chipAbove ? rect.y - 26 : rect.y + 6 }}
          >
            {label}
          </span>
          {ready && (
            <div
              className="pointer-events-auto absolute cursor-move"
              style={px(rect)}
              onPointerDown={(e) => begin(e, 'move')}
            >
              {Object.entries(HANDLE_AT).map(([handle, [fx, fy]]) => (
                <span
                  key={handle}
                  data-handle={handle}
                  className="absolute size-3 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_0_1px_rgba(0,0,0,0.55)]"
                  style={{ left: `${fx * 100}%`, top: `${fy * 100}%`, cursor: HANDLE_CURSOR[handle] }}
                  onPointerDown={(e) => begin(e, 'resize', handle)}
                />
              ))}
            </div>
          )}
        </>
      )}

      {phase === 'counting' && rect && (
        <div aria-live="assertive" className="pointer-events-none absolute grid place-items-center" style={px(rect)}>
          <motion.span key={count} className="text-6xl font-semibold text-white drop-shadow-[0_2px_10px_rgba(0,0,0,0.6)]" initial={reduce ? false : { opacity: 0, scale: 1.3 }} animate={{ opacity: 1, scale: 1 }} transition={{ duration: 0.25 }}>
            {count || ''}
          </motion.span>
        </div>
      )}

      {/* The way to switch kind, to take the whole window, and to leave. */}
      {phase !== 'counting' && phase !== 'flash' && (
        <div className="pointer-events-none absolute flex justify-center" style={{ left: visible.x, top: visible.y + 10, width: visible.w }}>
          <div className="pointer-events-auto flex max-w-full items-center gap-1 rounded-full border border-border/70 bg-popover/95 p-1 text-popover-foreground shadow-window backdrop-blur-xl" onPointerDown={(e) => e.stopPropagation()}>
            <div className="w-[216px] shrink-0">
              <Segmented
                label={t('capture.tur')}
                ink
                value={mode}
                onChange={switchMode}
                options={[{ value: 'image', label: t('capture.goruntu'), icon: Camera }, { value: 'video', label: t('capture.video'), icon: Video }]}
              />
            </div>
            <Button variant="ghost" size="sm" className="h-8 shrink-0" onClick={wholeWindow}>{t('capture.tum_pencere')}</Button>
            <IconButton label={t('common.kapat')} size="sm" shape="full" onClick={closeArea}><X /></IconButton>
          </div>
        </div>
      )}

      {phase === 'idle' && (
        <div className="pointer-events-none absolute flex justify-center" style={{ left: visible.x, top: visible.y + 58, width: visible.w }}>
          <span className="rounded-full bg-black/60 px-3 py-1 text-[11px] font-medium text-white backdrop-blur-sm">{t('capture.surukle')}</span>
        </div>
      )}

      {/* After a rectangle, image or video: it can still be moved and resized; these are its two answers (Enter = the first). */}
      {ready && rect && (
        <div
          className="pointer-events-none absolute flex justify-center"
          style={{
            left: visible.x,
            width: visible.w,
            top: rect.y + rect.h + 56 < visible.y + visible.h ? rect.y + rect.h + 10 : Math.max(visible.y + 62, rect.y - 52),
          }}
        >
          <div className="pointer-events-auto flex items-center gap-1 rounded-full border border-border/70 bg-popover/95 p-1 shadow-window backdrop-blur-xl" onPointerDown={(e) => e.stopPropagation()}>
            <Button size="lg" onClick={confirm} startIcon={mode === 'image' ? <Camera className="size-4" /> : <Video className="size-4" />}>
              {mode === 'image' ? t('capture.cek') : t('capture.kaydi_baslat')}
            </Button>
            <Button size="lg" variant="ghost" onClick={() => { setRect(null); to('idle'); }}>{t('capture.vazgec')}</Button>
          </div>
        </div>
      )}
      <p className="sr-only" aria-live="polite">{rect && phase !== 'dragging' ? `${t('capture.secim')}: ${label}` : ''}</p>
    </div>
  );
}

// ─── While a part is being recorded ──────────────────────────────────────────────────────────────────────────────

function RecordingFrame({ area, winId, geom }) {
  const since = useRecordingStore((s) => s.since[winId]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return undefined;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);
  const { content, visible } = geom;
  const f = area.fraction;
  // The part, where it is in the picture now (the picture may have been resized since it was chosen).
  const frame = f ? { x: content.x + f.x * content.w, y: content.y + f.y * content.h, w: f.w * content.w, h: f.h * content.h } : null;
  return (
    <>
      {frame && (
        <div
          aria-hidden="true"
          className="pointer-events-none absolute rounded-[2px] border-[1.5px] border-dashed border-white"
          style={{ ...px(frame), boxShadow: '0 0 0 1px rgba(0,0,0,0.5)' }}
        />
      )}
      <div className="pointer-events-none absolute flex justify-end" style={{ left: visible.x, top: visible.y + 10, width: visible.w, paddingRight: 10 }}>
        <button
          type="button"
          onClick={() => stopRecording(winId)}
          onPointerDown={(e) => e.stopPropagation()}
          className="pointer-events-auto flex h-10 cursor-pointer items-center gap-2 rounded-full bg-destructive pl-3 pr-4 text-[12px] font-semibold text-destructive-foreground shadow-window outline-none focus-visible:ring-2 focus-visible:ring-ring active:scale-[0.97]"
        >
          <Square className="size-3.5 fill-current" aria-hidden="true" />
          <span className="font-mono tabular-nums">{since ? clock(now - since) : '0:00'}</span>
          <span>{t('record.durdur')}</span>
        </button>
      </div>
    </>
  );
}

// ─── What was just captured ──────────────────────────────────────────────────────────────────────────────────────

function Shelf({ item }) {
  const reduce = useReducedMotion();
  const [held, setHeld] = useState(false);
  useEffect(() => {
    if (held) return undefined;
    const timer = setTimeout(() => hideShelf(item.id), SHELF_MS);
    return () => clearTimeout(timer);
  }, [held, item.id]);
  const video = item.kind === 'video';
  const headline = video
    ? t(item.silent ? 'capture.video_sessiz' : 'capture.video_kaydedildi')
    : t(item.copied ? 'capture.panoya' : 'capture.kaydedildi');
  const second = [baseName(item.path), video && item.seconds ? clock(item.seconds * 1000) : null].filter(Boolean).join(' · ');
  const callback = useCallback(() => { revealCapture(item.path); }, [item.path]);
  return (
    <motion.div
      role="status"
      data-testid="capture-shelf"
      className="pointer-events-auto absolute bottom-3 right-3 flex w-[min(320px,calc(100%-24px))] items-center gap-2.5 rounded-2xl border border-border/70 bg-popover/95 p-2 pr-1.5 text-popover-foreground shadow-window backdrop-blur-xl"
      initial={reduce ? false : { opacity: 0, y: 12, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: 8, scale: 0.97 }}
      transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
      onPointerEnter={() => setHeld(true)}
      onPointerLeave={() => setHeld(false)}
      onPointerDown={(e) => e.stopPropagation()}
    >
      {video || !item.thumb ? (
        <span aria-hidden="true" className="grid size-12 shrink-0 place-items-center rounded-xl bg-primary text-primary-foreground">
          {video ? <Video className="size-5" strokeWidth={1.8} /> : <Crop className="size-5" strokeWidth={1.8} />}
        </span>
      ) : (
        <img src={item.thumb} alt="" className="size-12 shrink-0 rounded-xl border border-border/60 bg-muted object-cover" draggable={false} />
      )}
      <span className="min-w-0 flex-1">
        <span className="block truncate text-[12.5px] font-semibold tracking-[-0.01em]">{headline}</span>
        <span className="block truncate text-[10.5px] text-muted-foreground" title={item.path}>{second}</span>
      </span>
      {inTauri() && (
        <IconButton label={t('capture.klasorde_goster')} size="sm" shape="full" onClick={callback}><FolderOpen /></IconButton>
      )}
      <IconButton label={t('common.kapat')} size="sm" shape="full" onClick={() => hideShelf(item.id)}><X /></IconButton>
    </motion.div>
  );
}

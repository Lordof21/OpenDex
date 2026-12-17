
/** The dashed box at the size a resize is going to, with the resolution badge. */
export default function ResizeGhost({
  win, previewRef, previewLabelRef, previewText, showGhostPreview, isAwaitingFrame, pendingFrom, pendingTo,
}) {
  return (
    <div
      ref={previewRef}
      className={`pointer-events-none absolute left-0 top-0 z-30 rounded-window border-2 border-dashed border-primary/70 bg-primary/10 shadow-window will-change-[width,height,transform] transition-opacity duration-150 ${
        showGhostPreview ? 'opacity-100 visible' : 'opacity-0 invisible'
      }`}
      style={{
        width: isAwaitingFrame && pendingTo ? `${pendingTo.w}px` : `${win.w || 480}px`,
        height: isAwaitingFrame && pendingTo ? `${pendingTo.h}px` : `${win.h || 780}px`,
        transform:
          isAwaitingFrame && pendingTo
            ? `translate3d(${pendingTo.x - (pendingFrom?.x ?? win.x ?? 80)}px, ${pendingTo.y - (pendingFrom?.y ?? win.y ?? 60)}px, 0)`
            : 'translate3d(0, 0, 0)',
      }}
      aria-hidden={!showGhostPreview}
    >
      <div
        ref={previewLabelRef}
        className="absolute bottom-3 right-3 rounded-full bg-primary px-3 py-1.5 font-mono text-[11px] text-primary-foreground shadow-sm flex items-center gap-1.5"
      >
        {isAwaitingFrame && <span className="size-1.5 rounded-full bg-status-active animate-ping" />}
        <span className="preview-dim-text">
          {previewText(isAwaitingFrame && pendingTo ? pendingTo : { w: win.w || 480, h: win.h || 780 })}
        </span>
      </div>
    </div>
  );
}

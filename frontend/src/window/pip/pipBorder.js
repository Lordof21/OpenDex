// The frame line of a frameless PiP. A side that lies on the edge of the screen's work area draws none (a window snapped into a corner
// should end where the screen ends); a maximized or full-screen window draws none at all.
const SIDES = [['left', 'border-l-0'], ['top', 'border-t-0'], ['right', 'border-r-0'], ['bottom', 'border-b-0']];

/** @param os usePipOsWindow() — `maximized`, `fullscreen`, `edges` */
export function pipBorderClass(os) {
  if (os.maximized || os.fullscreen) return '';
  const off = SIDES.filter(([side]) => os.edges?.[side]).map(([, cls]) => cls);
  return ['border', 'border-frame-border', ...off].join(' ');
}

// Arrow-key movement through the Apps tab: tiles in rows of COLUMNS, a list as one column, and across the sections (Suggested → Pinned → All).
// Pure DOM helpers: every focusable app is `[data-nav]`, every run of them (a grid or a list) is `[data-nav-grid][data-nav-columns]`.

const itemsOf = (grid) => [...grid.querySelectorAll('[data-nav]')];

/**
 * The element an arrow key leads to from `el`, or null (nothing there: the caller decides — Up from the first row goes to the search box).
 * Left / Right walk the tiles one by one and cross into the neighbouring section; Up / Down move a row, and the short last row is reached
 * from the one above it.
 */
export function neighbourOf(el, key) {
  const grid = el?.closest?.('[data-nav-grid]');
  const root = el?.closest?.('[data-nav-root]');
  if (!grid || !root) return null;
  const grids = [...root.querySelectorAll('[data-nav-grid]')];
  const columns = Math.max(1, Number(grid.dataset.navColumns) || 1);
  const items = itemsOf(grid);
  const i = items.indexOf(el);
  if (i < 0) return null;
  const before = grids[grids.indexOf(grid) - 1] ? itemsOf(grids[grids.indexOf(grid) - 1]) : [];
  const after = grids[grids.indexOf(grid) + 1] ? itemsOf(grids[grids.indexOf(grid) + 1]) : [];
  const column = i % columns;
  const lastRow = Math.floor((items.length - 1) / columns);
  if (key === 'ArrowRight') {
    if (columns === 1) return null;
    return items[i + 1] ?? after[0] ?? null;
  }
  if (key === 'ArrowLeft') {
    if (columns === 1) return null;
    return items[i - 1] ?? before[before.length - 1] ?? null;
  }
  if (key === 'ArrowDown') {
    if (i + columns < items.length) return items[i + columns];
    if (Math.floor(i / columns) < lastRow) return items[items.length - 1];
    return after.length ? after[Math.min(column, after.length - 1)] : null;
  }
  if (key === 'ArrowUp') {
    if (i - columns >= 0) return items[i - columns];
    if (!before.length) return null;
    const lastStart = Math.floor((before.length - 1) / columns) * columns;     // the section above may have another width: same column, clamped
    return before[Math.min(lastStart + column, before.length - 1)];
  }
  return null;
}

/** Moves focus for an arrow key. Returns true when the key was an arrow of ours (the caller prevents the default). */
export function moveFocus(event, { onTop } = {}) {
  if (!['ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(event.key)) return false;
  const target = neighbourOf(event.currentTarget, event.key);
  if (target) {
    target.focus({ preventScroll: true });
    target.scrollIntoView?.({ block: 'nearest' });
  } else if (event.key === 'ArrowUp') {
    onTop?.();
  }
  return true;
}

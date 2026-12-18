import { useState, useRef, useCallback, useLayoutEffect } from 'react';

const EDGE = 8;

/**
 * `pos` moved so that a box of `w`×`h` stays inside a `rootW`×`rootH` area (EDGE px from each side). Measured, never guessed: the
 * menus grew over time and a fixed height let their last rows slide under the taskbar.
 */
export function keepInside(pos, w, h, rootW, rootH) {
  return {
    left: Math.max(EDGE, Math.min(pos.left, rootW - w - EDGE)),
    top: Math.max(EDGE, Math.min(pos.top, rootH - h - EDGE)),
  };
}

/** Where the desktop's context menu and its flyout submenu are open, kept inside the desktop's bounds. */
export function useDesktopMenu(rootRef) {
  const [menu, setMenu] = useState(null); // { x, y, cell, itemId }
  const [submenu, setSubmenu] = useState(null); // { type, top, left }
  const menuRef = useRef(null);
  const submenuRef = useRef(null);

  // Close context menu & submenus
  const closeMenu = useCallback(() => {
    setSubmenu(null);
    setMenu(null);
  }, []);

  // Open context menu with bounds safety
  const openMenu = (event, cell, itemId) => {
    event.preventDefault();
    event.stopPropagation();
    setSubmenu(null);

    // Opened at the pointer; the layout effect below moves it inside the desktop once its real size is known (before it is painted).
    const rect = rootRef.current?.getBoundingClientRect();
    setMenu({
      x: event.clientX - (rect?.left ?? 0),
      y: event.clientY - (rect?.top ?? 0),
      cell,
      itemId,
    });
  };

  // Menu and submenu are measured after they render and moved inside the desktop (above the taskbar) before the first paint.
  useLayoutEffect(() => {
    const el = menuRef.current;
    const root = rootRef.current?.getBoundingClientRect();
    if (!menu || !el || !root) return;
    const next = keepInside({ left: menu.x, top: menu.y }, el.offsetWidth, el.offsetHeight, root.width, root.height);
    if (next.left !== menu.x || next.top !== menu.y) setMenu((m) => (m ? { ...m, x: next.left, y: next.top } : m));
  }, [menu, rootRef]);

  useLayoutEffect(() => {
    const el = submenuRef.current;
    const root = rootRef.current?.getBoundingClientRect();
    if (!submenu || !el || !root) return;
    const next = keepInside({ left: submenu.left, top: submenu.top }, el.offsetWidth, el.offsetHeight, root.width, root.height);
    if (next.left !== submenu.left || next.top !== submenu.top) setSubmenu((m) => (m ? { ...m, ...next } : m));
  }, [submenu, rootRef]);

  // Submenu positioning with automatic edge flip
  const toggleSubmenu = (type) => (event) => {
    const row = event.currentTarget;
    const rowRect = row.getBoundingClientRect();
    const rootRect = rootRef.current?.getBoundingClientRect();
    if (!rootRect) return;

    const menuWidth = 256;
    const submenuWidth = 184;
    const gap = 6;
    const top = rowRect.top - rootRect.top;
    let left = (menu?.x ?? 0) + menuWidth + gap;

    if (left + submenuWidth > rootRect.width - 8) {
      left = (menu?.x ?? 0) - submenuWidth - gap;
    }

    setSubmenu((current) => (current?.type === type ? null : { type, top, left }));
  };

  return { menu, setMenu, submenu, menuRef, submenuRef, closeMenu, openMenu, toggleSubmenu };
}

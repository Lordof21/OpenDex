import React, { useState, useRef, useCallback } from 'react';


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

    const rect = rootRef.current?.getBoundingClientRect();
    const width = 256;
    const height = itemId && itemId.startsWith('custom-') ? 140 : itemId ? 220 : 340;
    const rawX = event.clientX - (rect?.left ?? 0);
    const rawY = event.clientY - (rect?.top ?? 0);
    const maxX = Math.max(8, (rect?.width ?? 0) - width - 8);
    const maxY = Math.max(8, (rect?.height ?? 0) - height - 8);

    setMenu({
      x: Math.min(rawX, maxX),
      y: Math.min(rawY, maxY),
      cell,
      itemId,
    });
  };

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

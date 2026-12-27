// An app as a phone's home screen draws it: every icon on the same white rounded square with a soft shadow, whatever its own shape is (a bare
// triangle, a circle, a full square). It stands on the panel itself, never on a card: a box in a box.
import React from 'react';
import AppIcon from '../ui/AppIcon.jsx';

export default function AppPlate({ pkg, name, size = 48, children }) {
  return (
    <span
      className="relative grid shrink-0 place-items-center bg-popover shadow-[0_1px_2px_rgb(0_0_0/0.08),0_3px_8px_-2px_rgb(0_0_0/0.12)] transition-transform duration-150 group-hover/app:-translate-y-0.5 group-active/app:scale-95"
      style={{ width: size, height: size, borderRadius: size * 0.3 }}
    >
      <AppIcon pkg={pkg} displayName={name} size={Math.round(size * 0.74)} />
      {children}
    </span>
  );
}

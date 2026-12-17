/**
 * OpenDeX window geometry & mathematics. Pure functions, no React, no store. Split by subject:
 *
 *   screen.js            taskbar height, device pixel ratio, monitor bounds
 *   density.js           DPI rules (ergonomic curves, auto density, Workspace task density)
 *   resolutionMode.js    fixed / custom / dynamic-fit / phone-scale modes
 *   fitBox.js            window box -> stream size + DPI, pixel-exact drawing
 *   transitions.js       resize buckets, awaiting-frame box, resize morph
 *   placement.js         saved app geometry, cascade, PiP boxes
 *   workspaceGeometry.js Workspace task stacking, hit test, occlusion
 *
 * Import from this index; the files are an implementation detail.
 */
export * from './screen.js';
export * from './density.js';
export * from './workspaceGeometry.js';
export * from './resolutionMode.js';
export * from './fitBox.js';
export * from './transitions.js';
export * from './placement.js';

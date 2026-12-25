// A button that was clicked keeps the focus. At the next key (the volume, an arrow for the phone's app) the browser takes the user
// for someone who moves by keyboard, and shows the button's ring and its tooltip, which then stay. So the focus of a click ends
// with the first key that is not meant for the button.

/** Keys that are about the focus itself, or press the button once more. */
const FOR_THE_BUTTON = new Set(['Tab', 'Enter', ' ', 'Shift', 'Control', 'Alt', 'Meta']);
/** In these the arrow keys go from one entry to the next, beginning at the one that was clicked. */
const MOVES_INSIDE = '[role="menu"], [role="menubar"], [role="listbox"], [role="tablist"], [role="radiogroup"], [role="toolbar"], [role="grid"], [role="tree"], [role="dialog"], [role="alertdialog"]';

export function installPointerFocus(doc = document) {
  let isPointed = false;
  const onPointer = () => { isPointed = true; };
  const onKey = (e) => {
    if (e.key === 'Tab') isPointed = false;
    if (!isPointed || FOR_THE_BUTTON.has(e.key)) return;
    const el = doc.activeElement;
    if (el?.matches('button:not([role]), a:not([role]), [role="button"]') && !el.closest(MOVES_INSIDE)) el.blur();
  };
  doc.addEventListener('pointerdown', onPointer, true);
  doc.addEventListener('keydown', onKey, true);
  return () => {
    doc.removeEventListener('pointerdown', onPointer, true);
    doc.removeEventListener('keydown', onKey, true);
  };
}

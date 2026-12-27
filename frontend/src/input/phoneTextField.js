// Text that no single key gives: Korean, Japanese and Chinese (an input method composes them), and what Windows itself inserts: the
// emoji panel (Win+.), voice typing (Win+H), Alt+0233. The system offers those to a text field only, and a canvas is none, so the
// phone's window holds an invisible one. Ordinary keys never end up in it: the window's keydown handler takes them first.
//
// The field stands in a shadow tree on purpose. A listener outside sees the plain <div> as the event's target, so everything that
// leaves text fields alone (shortcuts, key layouts, F5, media keys) goes on treating the phone's window as what it is.

const LOOK = 'position:fixed;left:50%;top:50%;width:1px;height:1em;opacity:0;pointer-events:none;z-index:-1';

/**
 * @param doc     the document the canvas lives in (a popped-out window has its own)
 * @param onText  finished text, never what is still being composed
 */
export function createPhoneTextField(doc, onText) {
  const holder = doc.createElement('div');
  holder.dataset.phoneTyping = '';
  holder.style.cssText = LOOK;
  const area = doc.createElement('textarea');
  area.tabIndex = -1;
  // Windows would call it a text box right under every click, and the phone app brings its keyboard for a click into one
  // (opendex_remote/caret.py). The canvas is no text box: whether the phone's own screen has one there, nobody here knows.
  area.setAttribute('role', 'group');
  area.spellcheck = false;
  area.autocomplete = 'off';
  area.setAttribute('autocorrect', 'off');
  area.setAttribute('autocapitalize', 'off');
  area.style.cssText = 'width:1px;height:1em;padding:0;border:0;resize:none;outline:0';
  holder.attachShadow({ mode: 'open' }).append(area);
  doc.body.append(holder);

  let isComposing = false;
  // Not at once: in Korean the next syllable begins with the very key that ended this one.
  const tidy = () => setTimeout(() => { if (!isComposing) area.value = ''; }, 0);
  const deliver = (text) => {
    if (text) onText(text);
    tidy();
  };
  area.addEventListener('compositionstart', () => { isComposing = true; });
  area.addEventListener('compositionend', (e) => {
    isComposing = false;
    deliver(e.data);
  });
  area.addEventListener('input', (e) => {
    // The composition's own steps are told by its end; "insertText" outside of one is a finished piece.
    if (!isComposing && !e.isComposing && e.inputType === 'insertText') deliver(e.data);
  });

  const isHeld = () => doc.activeElement === holder;
  return {
    isHeld,
    take() { if (!isHeld()) area.focus({ preventScroll: true }); },
    release() { if (isHeld()) area.blur(); },
    /** Where the list of candidates opens: at the last touch, which is most often the phone's own text box. */
    moveTo(x, y) {
      holder.style.left = `${Math.round(x)}px`;
      holder.style.top = `${Math.round(y)}px`;
    },
    remove() { holder.remove(); },
  };
}

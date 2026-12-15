// Runs BEFORE the first paint (a classic, render-blocking script: the Tauri CSP allows scripts from 'self' only, so it cannot be
// inline). It applies the saved theme to <html> so the page never shows the light palette first and fades to dark.
// The colour kit too (mono unless beige was chosen), so the first frame is already in the right colours.
// Keep in step with src/state/ThemeContext.jsx (same storage keys, same tests).
(function () {
  var root = document.documentElement;
  try {
    if (window.localStorage.getItem('theme') === 'dark') root.classList.add('dark');
    root.classList.add(window.localStorage.getItem('palette') === 'beige' ? 'palette-beige' : 'palette-mono');
  } catch (e) { root.classList.add('palette-mono'); /* storage blocked: light and mono, as ThemeContext does */ }
})();

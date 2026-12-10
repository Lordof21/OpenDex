import { useEffect, useRef } from 'react';

/**
 * The matching `up`/`keyup` never arrives when the OS window loses focus or the tab is hidden: Android would keep a finger on
 * the glass for ever (a game character that keeps walking). Every surface that sends touches lifts what it holds here.
 */
export function useReleaseWhenHidden(canvasRef, release) {
  const releaseRef = useRef(release);
  releaseRef.current = release;
  useEffect(() => {
    const view = canvasRef.current?.ownerDocument?.defaultView || window;   // a popped-out surface has its own window
    const doc = view.document;
    const onBlur = () => releaseRef.current();
    const onVisibility = () => {
      if (doc.hidden) releaseRef.current();
    };
    view.addEventListener('blur', onBlur);
    doc.addEventListener('visibilitychange', onVisibility);
    return () => {
      view.removeEventListener('blur', onBlur);
      doc.removeEventListener('visibilitychange', onVisibility);
    };
  }, [canvasRef]);
}

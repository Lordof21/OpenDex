// Oturum saati: telefonun gönderdiği konum yalnız bir ANLIK GÖRÜNTÜDÜR (bildirim/WS ile birkaç saniyede bir gelir). Konum her
// zaman mediaModel.livePositionOf ile hesaplanır (tek saat); bu kanca yalnız çalarken ekranı 250 ms'de bir yeniler. Her kart —
// birincil ya da değil — aynı yoldan okur.

import { useEffect, useMemo, useState } from 'react';
import { livePositionOf } from '../../state/mediaModel.js';

const TICK_MS = 250;

export function useSessionClock(session) {
  const positionMs = session?.positionMs || 0;
  const durationMs = session?.durationMs || 0;
  const playing = Boolean(session?.is_playing);
  const trackKey = session?.trackKey ?? session?.id ?? null;
  // A snapshot without its own time (a notification's) counts from when this card first saw it.
  const seenAt = useMemo(() => Date.now(), [positionMs, session?.positionAt, playing, trackKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const running = playing && durationMs > 0;
  const [, setTick] = useState(0);

  useEffect(() => {
    if (!running) return undefined;
    const id = setInterval(() => setTick((n) => n + 1), TICK_MS);
    return () => clearInterval(id);
  }, [running]);

  // Read off the wall clock, not counted in ticks: a hidden webview runs its timers rarely.
  const pos = livePositionOf(
    { position: positionMs, position_at: session?.positionAt || seenAt, is_playing: running, duration: durationMs, speed: session?.speed },
    Date.now(),
  );
  const percent = durationMs > 0 ? Math.min(100, Math.max(0, (pos / durationMs) * 100)) : (session?.progress ?? 0);
  return { positionMs: pos, durationMs, percent };
}

export default useSessionClock;

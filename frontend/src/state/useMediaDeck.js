// The phone's media sessions and what can be done with them — one place for the taskbar card, the media centre and the
// tray panel. Commands go straight to the store (notificationStore: sendMediaAction / seekMedia), which shows them at once and
// keeps an older echo from the phone from undoing them; the position is read through ui/media/useSessionClock.
import { useEffect, useState } from 'react';
import { useNotificationStore } from './notificationStore.js';
import { assembleMediaSessions, pickActiveSessionId } from './mediaSessions.js';

const store = () => useNotificationStore.getState();
const quiet = (promise) => promise?.catch?.(() => {});

export function useMediaDeck() {
  const mediaStatus = useNotificationStore((s) => s.mediaStatus);
  const mediaStatusByPkg = useNotificationStore((s) => s.mediaStatusByPkg);
  // Telefonun son tam oturum listesi: biliniyorsa kartlar YALNIZ ondaki uygulamalar içindir. Kapanmış bir uygulamanın
  // (YouTube) kartı bildirimden ya da eski bir kopyadan geri gelip canlı olanın (YouTube Music) yanında duramaz.
  const liveSessionPkgs = useNotificationStore((s) => s.liveSessionPkgs);
  const notifications = useNotificationStore((s) => s.notifications);

  // A fresh read when the primary package changes (and on mount).
  const primaryPkg = mediaStatus?.package;
  useEffect(() => { quiet(store().fetchMediaStatus(primaryPkg)); }, [primaryPkg]);

  const { sessions, hasLiveMedia } = assembleMediaSessions({ mediaStatus, mediaStatusByPkg, notifications, liveSessionPkgs });

  // Stable selection: pick once, keep it, and only ever re-pick when the CURRENTLY selected session genuinely
  // disappears from the list — never just because a poll reordered the sessions or the store's own "who's primary"
  // bookkeeping reassigned itself (a second app starting playback must not take the card over).
  const [selectedId, setSelectedId] = useState(null);
  const nextId = pickActiveSessionId(sessions, selectedId);
  useEffect(() => {
    if (nextId !== selectedId) setSelectedId(nextId);
  });
  // `nextId`, not the state: on a screen that has just mounted the state is still empty, and a frame without media made
  // the card pop in (and left the travelling cover nowhere to go).
  const active = sessions.find((s) => s.id === nextId) || null;
  const playing = active ? Boolean(active.is_playing) : (hasLiveMedia ? Boolean(mediaStatus.is_playing) : false);

  const sessionOf = (sessionOrPkg) => {
    const pkg = typeof sessionOrPkg === 'string' ? sessionOrPkg : (sessionOrPkg?.package || active?.package || mediaStatus?.package);
    return { pkg, session: sessions.find((s) => s.package === pkg) || null };
  };

  return {
    sessions,
    active,
    playing,
    // Promotes the shared primary too, so every surface that reads it switches with the picked session.
    select: (id) => {
      store().promoteMediaPrimary(id);
      setSelectedId(id);
    },
    toggle: (sessionOrPkg = null) => {
      const { pkg, session } = sessionOf(sessionOrPkg);
      if (!(hasLiveMedia || pkg)) return;
      const isPlaying = session ? session.is_playing : Boolean(mediaStatus?.is_playing);
      quiet(store().sendMediaAction(isPlaying ? 'pause' : 'play', pkg));
    },
    step: (delta, sessionOrPkg = null) => {
      const { pkg } = sessionOf(sessionOrPkg);
      if (hasLiveMedia || pkg) quiet(store().sendMediaAction(delta > 0 ? 'next' : 'prev', pkg));
    },
    // Konum yüzde olarak gelir; süresi bilinmeyen oturumda (canlı yayın) seek yoktur — uydurma bir süreye göre istek gitmez.
    seek: (id, percent) => {
      const session = sessions.find((s) => s.id === id) || active;
      if (session?.durationMs > 0) quiet(store().seekMedia(Math.round((percent / 100) * session.durationMs), session.package));
    },
    pauseAll: () => sessions
      .filter((s) => s.is_playing && s.package)
      .forEach((s) => quiet(store().sendMediaAction('pause', s.package))),
  };
}

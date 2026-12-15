// The phone's media sessions and what can be done with them — one place for the taskbar card, the media centre and the
// tray panel.
import { useEffect, useState } from 'react';
import { useNotificationStore } from './notificationStore.js';
import { useMediaPlaybackController } from './useMediaPlaybackController.js';
import { assembleMediaSessions, pickActiveSessionId } from './mediaSessions.js';

export function useMediaDeck() {
  const controller = useMediaPlaybackController();
  const mediaStatus = useNotificationStore((s) => s.mediaStatus);
  const mediaStatusByPkg = useNotificationStore((s) => s.mediaStatusByPkg);
  // Telefonun son tam oturum listesi: biliniyorsa kartlar YALNIZ ondaki uygulamalar içindir. Kapanmış bir uygulamanın
  // (YouTube) kartı bildirimden ya da eski bir kopyadan geri gelip canlı olanın (YouTube Music) yanında duramaz.
  const liveSessionPkgs = useNotificationStore((s) => s.liveSessionPkgs);
  const notifications = useNotificationStore((s) => s.notifications);

  const { sessions, hasLiveMedia } = assembleMediaSessions({
    mediaStatus, mediaStatusByPkg, notifications, liveSessionPkgs, controller,
  });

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

  const packageOf = (sessionOrPkg) => (typeof sessionOrPkg === 'string'
    ? sessionOrPkg
    : (sessionOrPkg?.package || active?.package || mediaStatus?.package));

  return {
    sessions,
    active,
    playing,
    // Promotes the shared primary too, so every surface that reads it switches with the picked session.
    select: (id) => {
      useNotificationStore.getState().promoteMediaPrimary(id);
      setSelectedId(id);
    },
    toggle: (sessionOrPkg = null) => {
      const pkg = packageOf(sessionOrPkg);
      if (hasLiveMedia || pkg) controller.togglePlay(null, pkg);
    },
    step: (delta, sessionOrPkg = null) => {
      const pkg = packageOf(sessionOrPkg);
      if (!(hasLiveMedia || pkg)) return;
      if (delta > 0) controller.nextTrack(null, pkg);
      else controller.prevTrack(null, pkg);
    },
    // Konum yüzde olarak gelir; süresi bilinmeyen oturumda (canlı yayın) seek yoktur — uydurma bir süreye göre istek gitmez.
    seek: (id, percent) => {
      const session = sessions.find((s) => s.id === id) || active;
      const durationMs = session?.durationMs > 0 ? session.durationMs : controller.durationMs;
      if (durationMs > 0) controller.handleScrubCommit(Math.round((percent / 100) * durationMs), session?.package || mediaStatus?.package);
    },
    pauseAll: () => sessions
      .filter((s) => s.is_playing && s.package)
      .forEach((s) => useNotificationStore.getState().sendMediaAction('pause', s.package).catch(() => {})),
  };
}

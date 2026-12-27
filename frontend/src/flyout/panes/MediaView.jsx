// The DeX media centre inside the panel, same component as the taskbar's: the cover runs to the very top, the round back
// button floats on it.
import React from 'react';
import { MediaCenter } from '../../taskbar/media-center/MediaCenter.jsx';
import { useMediaDeck } from '../../state/useMediaDeck.js';
import { t } from '../../i18n/index.js';
import { GlassBack } from '../../ui/GlassBack.jsx';
import { openFromPanel } from '../openFromPanel.js';

export default function MediaView({ onBack }) {
  const media = useMediaDeck();
  return (
    <section aria-label={t('taskbar.medya')} className="relative flex min-h-0 flex-1 flex-col">
      <GlassBack data-morph-fade onClick={onBack} className="absolute left-3 top-3 z-20" />
      <div className="relative min-h-0 flex-1 overflow-hidden">
        <MediaCenter
          sessions={media.sessions}
          activeId={media.active?.id}
          playing={media.playing}
          onSelect={media.select}
          onToggle={media.toggle}
          onStep={media.step}
          onSeek={media.seek}
          onOpenApp={(pkg) => pkg && openFromPanel({ package: pkg })}
          onPauseAll={media.pauseAll}
        />
      </div>
    </section>
  );
}

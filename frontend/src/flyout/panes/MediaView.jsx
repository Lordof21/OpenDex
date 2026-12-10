// The DeX media centre inside the panel, same component as the taskbar's.
import React from 'react';
import { ChevronLeft } from 'lucide-react';
import { MediaCenter } from '../../taskbar/media-center/MediaCenter.jsx';
import { useMediaDeck } from '../../state/useMediaDeck.js';
import { IconButton } from '../../ui/IconButton.jsx';
import { t } from '../../i18n/index.js';
import { openFromPanel } from '../openFromPanel.js';

export default function MediaView({ onBack }) {
  const media = useMediaDeck();
  return (
    <section className="relative min-h-0 flex-1 border-t border-border/70">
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
      <IconButton label={t('flyout.geri')} size="sm" tooltipPosition="bottom" tooltipAlign="start" onClick={onBack} className="absolute left-2 top-2 z-30 bg-popover/80">
        <ChevronLeft />
      </IconButton>
    </section>
  );
}

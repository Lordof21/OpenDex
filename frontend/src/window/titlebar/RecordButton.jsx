// The title bar's record button; while recording it is a red stop with the time, shown however narrow the window is.
import React, { useEffect, useState } from 'react';
import { Square, Video } from 'lucide-react';
import { toggleRecording, useRecordingStore } from '../recording.js';
import { t } from '../../i18n/index.js';

const clock = (ms) => {
  const seconds = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`;
};

export default function RecordButton({ winId, title, idle = true, as: Control }) {
  const since = useRecordingStore((s) => s.since[winId]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);

  if (!since && !idle) return null;
  return (
    <>
      <Control
        label={t(since ? 'record.stop' : 'record.start')}
        onClick={() => toggleRecording(winId, title)}
        className={since ? 'text-destructive hover:text-destructive' : undefined}
        aria-pressed={Boolean(since)}
      >
        {since ? <Square className="size-3.5 fill-current" /> : <Video className="size-4" />}
      </Control>
      {since && <span className="pr-1 font-mono text-[10px] tabular-nums text-destructive" aria-live="off">{clock(now - since)}</span>}
    </>
  );
}

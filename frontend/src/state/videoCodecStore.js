// Which video codecs the phone encodes (by its chip or in software), which ones this computer decodes, and what each choice in the
// settings comes to. The BACKEND works all of it out (windows/codec_report.py); this store holds its last report: read when a screen
// that shows codecs opens, pushed as `video_codecs_update` while it is open (another phone, a phone that has just answered).

import { useEffect } from 'react';
import { create } from 'zustand';
import { api } from '../lib/api.js';
import { logger } from '../lib/logger.js';

export const useVideoCodecStore = create((set) => ({
  /** null: not read yet. Otherwise { phone: 'none'|'asking'|'silent'|'known', encoders, decodable, used }. */
  report: null,
  onUpdate(payload) {
    if (payload?.used) set({ report: payload });
  },
  async load() {
    try {
      const report = await api.get('/api/system/codecs');
      if (report?.used) set({ report });
    } catch (err) {
      logger.debug('settings', 'codec_report_failed', { status: err?.status });
    }
  },
}));

/** The report for a screen that shows codecs; it is read afresh each time such a screen opens. */
export function useVideoCodecs() {
  useEffect(() => {
    useVideoCodecStore.getState().load();
  }, []);
  return useVideoCodecStore((s) => s.report);
}

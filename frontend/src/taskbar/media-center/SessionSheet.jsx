// "Diğer akışlar" — sahnedekinden başka oturumların satır listesi. Satırın kendisi ui/media/StreamRow.jsx'te: flyout'un mini oynatıcısıyla AYNI satır.
//   satır    56 px: kapak 44 (r10) · ad 13/600 · sanatçı · uygulama 11.5 · çevresinde parça ilerlemesi olan oynat düğmesi
//   seçim    satıra tıkla = oturumu sahneye taşı
//   üzerine  gelince (ya da klavye odağında / sürüklerken) ad yükselir, alt satır söner, yerine konum kaydırıcısı gelir:
//            o oturumda sahneye taşımadan ileri/geri sarılır. Dokunmatikte (hover yok) gösterilmez; seek sahnede.
//   oynat    yalnız O oturumu oynatır/duraklatır, oturumu SEÇMEZ
//   geçiş    imleç oynat düğmesine gelince (ya da klavye odağı o gruba girince) kaydırıcı çekilir, alt satır geri gelir ve oynat düğmesi
//            tek bir kapsüle açılır: ortada oynat, solunda önceki, sağında sonraki (yine yalnız O oturum için). Metnin ucu erir.
//   kaydırma liste en fazla 2,5 satır yüksekliğindedir: yarım görünen satır "aşağıda daha var" der; fazlası listenin
//            içinde kayar (kaydırma çubuğu gizli, kaydırma panele taşmaz). Panelin kendisi asla kaymaz.

import React from 'react';
import { Pause } from 'lucide-react';
import { StreamRow } from '../../ui/media/StreamRow.jsx';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';

// 2,5 satır: 2 × 56 + yarım satır 28 + iki aralık (4 px) = 148 px
export const ROW_PX = 56;
export const LIST_MAX_PX = ROW_PX * 2.5 + 4 * 2;

export function SessionSheet({ sessions, showPauseAll, onSelect, onToggle, onSeek, onStep, onPauseAll }) {
  if (sessions.length === 0) return null;
  return (
    <section aria-label={t('taskbar.diger_aktif_akislar')}>
      <div className="flex h-6 items-center justify-between">
        <h3 className="flex items-center gap-2 text-[11.5px] font-semibold text-muted-foreground">
          {t('taskbar.diger_akislar')}
          <span className="grid h-4 min-w-4 place-items-center rounded-full bg-foreground/[0.08] px-1 text-[10px] tracking-normal text-foreground/70">{sessions.length}</span>
        </h3>
        {showPauseAll && (
          <button
            type="button"
            onClick={onPauseAll}
            className="-mr-2 inline-flex h-7 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[11.5px] font-semibold text-foreground/70 outline-none transition-colors hover:bg-foreground/[0.07] hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            <Pause className="size-3 fill-current" />
            {t('taskbar.tumunu_duraklat')}
          </button>
        )}
      </div>
      <ul
        // Sağda 12 px iç boşluk (listenin kenarı o kadar dışarı alındı: satırlar yerinde kalır): önceki/sonraki kapsülü ve onunla uzayan satır
        // zemini satırın sağından taşar ve listenin kaydırma kutusu onları kırpmaz (kırpma, kutunun iç boşluk kenarında olur).
        className="no-scrollbar -ml-1.5 -mr-[18px] mt-2 flex flex-col gap-1 overflow-y-auto overscroll-contain pr-3"
        style={{ maxHeight: LIST_MAX_PX }}
        data-testid="media-session-list"
      >
        {sessions.map((session) => (
          <li key={session.id} className="shrink-0 list-none">
            <StreamRow session={session} onSelect={onSelect} onToggle={onToggle} onSeek={onSeek} onStep={onStep} />
          </li>
        ))}
      </ul>
    </section>
  );
}

export default SessionSheet;

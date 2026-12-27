// One input of a point on a page of its own: which one it is, what it is now, and one thing to do (press it, or pick it from the list). Either
// takes one back to the point. A press on the other device counts too: it fills the other input.
import React from 'react';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { padCap } from '../../gamepad/padModel.js';
import { keyFullName } from '../keycaps.js';
import { KeyPicker, PadPicker } from './KeyPicker.jsx';
import { PanelHead, Scroll, usePadBrand } from './parts.jsx';
import { useListen } from './useListen.js';

const NAME = { key: 'keymapper.klavye_fare', pad: 'pad.oyun_kolu', walk: 'keymapper.yavas_yuru' };

/** `side`: 'key' | 'pad' | 'walk' (the key for walking slowly: the keyboard only). */
export default function InputPage({ side, node, update, onBack }) {
  const brand = usePadBrand();
  const leave = () => {
    listen.stop();
    onBack();
  };
  const assign = (patch) => {
    update(patch);
    leave();
  };
  const walk = side === 'walk';
  const listen = useListen({
    autoStart: true,
    onKey: (key) => assign(walk ? { walkKey: key } : { key }),
    onPad: walk ? undefined : (pad) => assign({ pad }),
    onCancel: onBack,
  });
  const value = walk ? node.walkKey : node[side];
  const shown = value ? (side === 'pad' ? padCap(value, brand) : keyFullName(value)) : t('keymapper.atanmamis');
  return (
    <div data-testid="input-page" className="space-y-2">
      <PanelHead onBack={leave}>
        <h2 className="min-w-0 flex-1 truncate px-1 text-[13px] font-semibold tracking-[-0.01em]">{t(NAME[side])}</h2>
        <span data-testid="input-now" className={cn('flex h-8 min-w-10 max-w-[50%] items-center justify-center rounded-full px-3 text-[12px] font-semibold', value ? 'bg-primary text-primary-foreground' : 'bg-muted text-muted-foreground')}>
          <span className="truncate">{shown}</span>
        </span>
      </PanelHead>
      <Scroll above={74} className="space-y-3">
        <p role="status" className={cn('px-1 text-[12px] leading-snug', listen.refused ? 'text-destructive' : 'text-muted-foreground')}>
          {t(listen.refused ? 'keymapper.bu_tus_atanamaz_baska_bir_tusa_bas' : side === 'pad' ? 'keymapper.kola_bas_ya_da_sec' : 'keymapper.tusa_bas_ya_da_sec')}
        </p>
        {side === 'pad'
          ? <PadPicker value={value} brand={brand} onPick={(pad) => assign({ pad })} />
          : <KeyPicker value={value} allowPointer={!walk} onPick={(key) => assign(walk ? { walkKey: key } : { key: key ?? '' })} />}
      </Scroll>
    </div>
  );
}

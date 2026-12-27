// The question of radioGuardStore.js. Staying connected is first and focused.
import React from 'react';
import { RadioTower, Wifi, WifiOff } from 'lucide-react';
import { Dialog } from '../ui/Dialog.jsx';
import { DialogHead, OptionRow, DIALOG_CARD } from '../ui/DialogKit.jsx';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import { useRadioGuard } from './radioGuardStore.js';

export default function RadioGuardDialog() {
  const question = useRadioGuard((s) => s.question);
  const answer = useRadioGuard((s) => s.answer);
  const hotspot = question?.kind === 'hotspot';
  const title = t(hotspot ? 'guard.hotspot_title' : 'guard.wifi_title');
  return (
    <Dialog open={Boolean(question)} onClose={() => answer(false)} label={title} overlayClassName="p-3 sm:p-4" className={cn('flex max-h-full max-w-[380px] flex-col', DIALOG_CARD)}>
      {question && (
        <>
          <DialogHead icon={RadioTower} title={title} subtitle={t(hotspot ? 'guard.hotspot_body' : 'guard.wifi_body')} onClose={() => answer(false)} />
          <div className="flex flex-col gap-2 px-3 pb-4">
            <OptionRow ink autoFocus icon={hotspot ? WifiOff : Wifi} title={t('guard.stay')} hint={t('guard.stay_hint')} onClick={() => answer(false)} />
            <OptionRow icon={hotspot ? Wifi : WifiOff} title={t(hotspot ? 'guard.turn_on' : 'guard.turn_off')} hint={t('guard.go_hint')} onClick={() => answer(true)} />
          </div>
        </>
      )}
    </Dialog>
  );
}

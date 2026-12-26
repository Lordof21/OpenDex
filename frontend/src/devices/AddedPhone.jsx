// What follows the four digits: the added phone comes here by itself. This says how far that is and, where the user has to do something,
// only that one thing: allow this PC on the phone, open the app, or plug the cable in once. The connect window closes when the phone is here.
import React, { useCallback, useEffect, useRef, useState } from 'react';
import { motion } from 'framer-motion';
import { Cable, CheckCircle2, Smartphone } from 'lucide-react';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';
import Button from '../ui/Button.jsx';
import { Kick } from '../ui/Kick.jsx';
import { appLineText, useDeviceHubStore } from './deviceHubStore.js';
import { usbState } from './deviceModel.js';
import { useDevices } from './useDevices.js';

/** [what it says, what to do about it] */
const CABLE = {
  none: () => [t('pair.added_cable'), t('pair.added_cable_help')],
  unauthorized: () => [t('pair.usb_allow'), t('pair.usb_allow_help')],
  'no-permission': () => [t('pair.usb_no_permission'), t('devices.hint_no_permission')],
  offline: () => [t('pair.usb_offline'), t('pair.usb_offline_help')],
  ready: () => [t('common.baglaniyor'), t('pair.added_cable_goes_on')],
};

/** `phone`: { phone: the app's number, model, known }. `onOther`: a code for another one. */
export default function AddedPhone({ phone, onOther }) {
  const { all, active } = useDevices();
  const [now, setNow] = useState('connecting');      // 'connecting' | 'here' | the code of what is in the way
  const alive = useRef(true);
  useEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  const connect = useCallback(async () => {
    setNow('connecting');
    const problem = await useDeviceHubStore.getState().connectAdded(phone.phone);
    if (alive.current) setNow(problem ?? 'here');
  }, [phone.phone]);
  const asked = useRef(false);
  useEffect(() => {
    if (asked.current) return;                         // React's development mode runs effects twice
    asked.current = true;
    connect();
  }, [connect]);

  // The phone asks its user while the request still waits: adb lists it as "unauthorized" meanwhile.
  const asks = now === 'connecting' && all.some((group) => group.links.some((link) => link.transport === 'wifi' && link.state === 'unauthorized'));
  const cable = now === 'needs_cable';
  const usb = usbState(all);
  const isHere = now === 'here' || (cable && Boolean(active));
  const works = now === 'connecting' || (cable && usb === 'ready' && !isHere);
  const [title, help] = isHere ? [t('common.bagli')]
    : cable ? CABLE[usb]()
    : now === 'connecting' ? (asks ? [t('pair.added_allow'), t('pair.added_allow_help')] : [t('common.baglaniyor'), t('pair.added_ask')])
    : now === 'allow_on_phone' ? [t('pair.added_denied'), t('pair.added_allow_help')]
    : [appLineText(now)];
  const attention = !isHere && !works || asks;
  const Icon = isHere ? CheckCircle2 : cable ? Cable : Smartphone;

  return (
    <section aria-label={phone.model} className="flex min-h-[176px] flex-col items-center justify-center gap-4 px-4 py-6 text-center">
      <span className={cn('relative grid size-16 place-items-center rounded-full', isHere ? 'bg-primary text-primary-foreground' : attention ? 'bg-warning/12 text-warning' : 'bg-muted text-foreground')}>
        {works && <span className="device-await absolute inset-0 rounded-full" aria-hidden="true" />}
        <Kick on={isHere || cable}><Icon className="relative size-7" strokeWidth={1.7} /></Kick>
      </span>
      <motion.div key={title} role="status" initial={{ opacity: 0, y: 4 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.18 }} className="flex max-w-[300px] flex-col gap-1">
        <p className="flex items-center justify-center gap-1.5 text-[11.5px] leading-[16px] text-muted-foreground">
          <CheckCircle2 className="size-3.5 shrink-0 text-status-active" aria-hidden="true" />
          <span className="truncate">{phone.model}</span><span aria-hidden="true">·</span><span className="shrink-0">{t(phone.known ? 'pair.again_done' : 'pair.app_added')}</span>
        </p>
        <p className="text-[15px] font-semibold leading-5 text-foreground">{title}</p>
        {help && <p className="text-[11.5px] leading-[16px] text-muted-foreground">{help}</p>}
      </motion.div>
      {!works && !isHere && (
        <div className="flex flex-wrap justify-center gap-2">
          <Button size="sm" variant={cable ? 'outline' : undefined} onClick={connect}>{t('companion.again')}</Button>
          <Button size="sm" variant="ghost" onClick={onOther}>{t('pair.added_another')}</Button>
        </div>
      )}
    </section>
  );
}

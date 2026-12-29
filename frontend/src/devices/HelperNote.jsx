// The phone's helper is missing: windows go on, notifications and media do not. Said where they are missed, and nowhere else.
import { useEffect, useState } from 'react';
import { Unplug } from 'lucide-react';
import { useSystemStore } from '../state/systemStore.js';
import { cn } from '../lib/utils.js';
import Button from '../ui/Button.jsx';
import { t } from '../i18n/index.js';
import { repair } from './linkTrouble.js';

const TRIES_MS = 20000;

export default function HelperNote({ className }) {
  const helper = useSystemStore((s) => s.deviceSession?.helper);
  const [step, setStep] = useState('idle');       // idle → busy → tried
  const isGone = helper === 'repairing' || helper === 'down';

  useEffect(() => {
    if (!isGone) setStep('idle');
  }, [isGone]);
  useEffect(() => {
    if (step !== 'busy') return undefined;
    const timer = setTimeout(() => setStep('tried'), TRIES_MS);
    return () => clearTimeout(timer);
  }, [step]);

  if (!isGone) return null;
  const text = helper === 'repairing' || step === 'busy' ? 'link.helper_repairing' : step === 'tried' ? 'link.helper_cable' : 'link.helper_down';
  return (
    <div role="status" data-testid="helper-note" className={cn('flex min-h-11 items-center gap-2.5 rounded-xl bg-warning/10 px-3 py-2', className)}>
      <Unplug className="size-4 shrink-0 text-warning" strokeWidth={1.9} aria-hidden="true" />
      <p className="min-w-0 flex-1 text-[12px] leading-snug text-foreground">{t(text)}</p>
      {helper === 'down' && (
        <Button size="xs" variant="outline" loading={step === 'busy'} onClick={() => { setStep('busy'); repair(); }}>{t('link.repair')}</Button>
      )}
    </div>
  );
}

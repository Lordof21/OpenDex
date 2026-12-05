// Bağlı değilken panelin TEK görevi bağlanmak: sekmeler gizli. Bağlanıyor → adım listesi; koptu → sakin yeniden deneme.
import { AnimatePresence, motion } from 'framer-motion';
import { Cable, Check, Loader2, Plus, RotateCw, Smartphone, Wifi, X } from 'lucide-react';
import { cn } from '../../lib/cn.js';
import { appByPkg } from '../../mock/apps.js';
import { CONNECT_STEPS, SAVED_PHONES } from '../../mock/device.js';
import { PENDING_LIMIT } from '../model.js';
import { useFly } from '../store.js';
import { AppGlyph } from '../ui/AppGlyph.jsx';
import { SectionLabel } from '../ui/controls.jsx';

const fade = {
  initial: { opacity: 0, y: 6 },
  animate: { opacity: 1, y: 0, transition: { duration: 0.2, ease: [0, 0, 0, 1] } },
  exit: { opacity: 0, transition: { duration: 0.1 } },
};

export function ConnectPane() {
  const conn = useFly((s) => s.conn);
  return (
    <AnimatePresence mode="wait" initial={false}>
      {conn === 'connecting' && <Connecting key="connecting" />}
      {conn === 'lost' && <Lost key="lost" />}
      {conn === 'disconnected' && <Disconnected key="disconnected" />}
    </AnimatePresence>
  );
}

function Disconnected() {
  const api = useFly.getState();
  return (
    <motion.div {...fade} className="px-4 pb-5 pt-5">
      <div className="flex flex-col items-center text-center">
        <PhoneIllustration />
        <p className="mt-4 text-[13.5px] font-semibold">Telefonunu USB ile tak</p>
        <p className="mt-0.5 text-[11.5px] text-muted-foreground">ya da kayıtlı bir telefona bağlan</p>
      </div>

      <section aria-labelledby="fly-saved" className="mt-6">
        <SectionLabel id="fly-saved">Kayıtlı telefonlar</SectionLabel>
        <div className="space-y-1.5">
          {SAVED_PHONES.map((phone) => (
            <div key={phone.id} className="flex items-center gap-3 rounded-[8px] border border-border/60 bg-flyout-card px-3 py-2.5">
              <span className="flex size-8 items-center justify-center rounded-[8px] bg-flyout text-muted-foreground ring-1 ring-border/60">
                {phone.via === 'USB' ? <Cable className="size-4" strokeWidth={1.9} /> : <Wifi className="size-4" strokeWidth={1.9} />}
              </span>
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[12.5px] font-semibold">{phone.name}</span>
                <span className="block truncate text-[10.5px] text-muted-foreground">
                  {phone.via} · son: {phone.lastSeen}
                </span>
              </span>
              <button
                type="button"
                onClick={() => api.connect(phone.id)}
                className="fly-focus h-8 shrink-0 rounded-[6px] bg-primary px-3 text-[11.5px] font-semibold text-primary-foreground transition-[opacity,transform] hover:opacity-90 active:scale-[0.97]"
              >
                Bağlan
              </button>
            </div>
          ))}
        </div>
        <button
          type="button"
          onClick={() => api.showToast('Eşleştirme sihirbazı açılır')}
          className="fly-focus mt-2 flex h-9 w-full items-center justify-center gap-1.5 rounded-[7px] text-[11.5px] font-semibold text-muted-foreground transition-colors hover:bg-accent/40 hover:text-foreground"
        >
          <Plus className="size-4" strokeWidth={2} />
          Yeni telefon ekle
        </button>
      </section>

      <PendingList />
    </motion.div>
  );
}

function PendingList() {
  const pending = useFly((s) => s.pending);
  const api = useFly.getState();
  if (!pending.length) return null;
  return (
    <section aria-labelledby="fly-pending" className="mt-5">
      <SectionLabel
        id="fly-pending"
        right={
          <span className="text-[10px] font-semibold tabular-nums text-muted-foreground">
            {pending.length} / {PENDING_LIMIT}
          </span>
        }
      >
        Bağlanınca açılacak
      </SectionLabel>
      <motion.ul layout className="flex flex-wrap gap-1.5">
        <AnimatePresence initial={false}>
          {pending.map((pkg) => (
            <motion.li
              layout
              key={pkg}
              initial={{ opacity: 0, scale: 0.9 }}
              animate={{ opacity: 1, scale: 1 }}
              exit={{ opacity: 0, scale: 0.9, transition: { duration: 0.1 } }}
              className="flex h-8 items-center gap-1.5 rounded-full border border-border/70 bg-flyout-card pl-1 pr-0.5"
            >
              <AppGlyph pkg={pkg} size={22} />
              <span className="text-[11.5px] font-semibold">{appByPkg(pkg).name}</span>
              <button
                type="button"
                aria-label={`${appByPkg(pkg).name} bekleyenlerden çıkar`}
                onClick={() => api.removePending(pkg)}
                className="fly-focus flex size-6 items-center justify-center rounded-full text-muted-foreground hover:bg-accent/60 hover:text-foreground"
              >
                <X className="size-3" strokeWidth={2.4} />
              </button>
            </motion.li>
          ))}
        </AnimatePresence>
      </motion.ul>
    </section>
  );
}

function Connecting() {
  const step = useFly((s) => s.connectStep);
  const pending = useFly((s) => s.pending);
  const api = useFly.getState();
  return (
    <motion.div {...fade} className="flex h-full flex-col px-4 pb-5 pt-6">
      <div className="flex flex-col items-center text-center">
        <PhoneIllustration busy />
        <p className="mt-4 text-[13.5px] font-semibold">Bağlanıyor…</p>
      </div>
      <ol className="mx-auto mt-6 w-full max-w-[260px] space-y-2.5" aria-live="polite">
        {CONNECT_STEPS.map((label, i) => {
          const done = i < step;
          const current = i === step;
          const text = i === 3 && pending.length ? `${label} (${pending.length})` : label;
          return (
            <li
              key={label}
              className={cn('flex items-center gap-2.5 text-[12px] transition-colors', done || current ? 'text-foreground' : 'text-muted-foreground/70')}
            >
              <span
                className={cn(
                  'flex size-5 shrink-0 items-center justify-center rounded-full',
                  done ? 'bg-primary text-primary-foreground' : current ? 'text-foreground' : 'border border-border',
                )}
              >
                {done && <Check className="size-3" strokeWidth={3} />}
                {current && <Loader2 className="size-4 animate-spin" strokeWidth={2.2} />}
              </span>
              <span className={cn(current && 'font-semibold')}>
                {text}
                {current && '…'}
              </span>
            </li>
          );
        })}
      </ol>
      <div className="mt-auto flex justify-center pt-6">
        <button
          type="button"
          onClick={api.cancelConnect}
          className="fly-focus h-8 rounded-[6px] px-3 text-[11.5px] font-semibold text-muted-foreground hover:bg-accent/45 hover:text-foreground"
        >
          Vazgeç
        </button>
      </div>
    </motion.div>
  );
}

function Lost() {
  const retry = useFly((s) => s.retry);
  return (
    <motion.div {...fade} className="px-4 pb-5 pt-3">
      <div role="status" className="flex items-center gap-2.5 rounded-[8px] bg-warning/15 px-3 py-2.5 text-warning-text">
        <RotateCw className="size-4 shrink-0 animate-spin [animation-duration:1.6s]" strokeWidth={2.2} />
        <span className="text-[12px] font-semibold">Bağlantı koptu — yeniden deneniyor ({retry})</span>
      </div>
      <div className="mt-8 flex flex-col items-center text-center">
        <PhoneIllustration busy />
        <p className="mt-4 max-w-[260px] text-[12px] leading-[18px] text-muted-foreground">
          Bir şey yapman gerekmiyor. Bağlantı gelince pencerelerin kaldıkları yerde açılır.
        </p>
      </div>
    </motion.div>
  );
}

function PhoneIllustration({ busy }) {
  return (
    <span className="relative flex size-[72px] items-center justify-center rounded-full bg-flyout-card ring-1 ring-border/60">
      {busy && (
        <motion.span
          className="absolute inset-0 rounded-full ring-2 ring-primary/30"
          animate={{ scale: [1, 1.18], opacity: [0.8, 0] }}
          transition={{ repeat: Infinity, duration: 1.6, ease: 'easeOut' }}
          aria-hidden="true"
        />
      )}
      <Smartphone className="size-8 text-muted-foreground" strokeWidth={1.3} />
    </span>
  );
}

// "Prototip denetimleri" — ÜRÜNDE YOK. Panelin her hâlini tek tıkla göstermek için (bağlantı, uyarılar, tema, hareket…).
import { ChevronDown, FlaskConical, RotateCcw } from 'lucide-react';
import { cn } from '../lib/cn.js';
import { useFly } from '../flyout/store.js';

export function ProtoControls() {
  const s = useFly();
  const open = s.controlsOpen;
  return (
    <aside
      data-keeps-flyout
      aria-label="Prototip denetimleri"
      className="fixed left-[104px] top-4 z-[45] w-[292px] overflow-hidden rounded-[10px] border border-black/10 bg-white/85 font-sans text-[#282019] shadow-[0_12px_40px_rgb(0_0_0/0.18)] backdrop-blur-xl dark:border-white/10 dark:bg-[#211d19]/90 dark:text-[#ebe7e2]"
    >
      <button
        type="button"
        onClick={() => s.setControlsOpen(!open)}
        aria-expanded={open}
        className="flex w-full items-center gap-2 px-3 py-2.5 text-left outline-none focus-visible:bg-black/5"
      >
        <FlaskConical className="size-4 opacity-70" strokeWidth={1.9} />
        <span className="flex-1">
          <span className="block text-[12px] font-bold">Prototip denetimleri</span>
          <span className="block text-[10.5px] opacity-60">Üründe yok · hâlleri göstermek için</span>
        </span>
        <ChevronDown className={cn('size-4 opacity-60 transition-transform', open && 'rotate-180')} />
      </button>
      {open && (
        <div className="space-y-3 border-t border-black/10 px-3 pb-3 pt-3 dark:border-white/10">
          <Row label="Bağlantı">
            <Seg
              value={s.quit ? null : s.conn}
              onChange={(v) => {
                if (s.quit) s.relaunch();
                s.setConn(v);
              }}
              options={[
                ['connected', 'Bağlı'],
                ['connecting', 'Bağlanıyor'],
                ['disconnected', 'Değil'],
                ['lost', 'Koptu'],
              ]}
            />
          </Row>
          <Row label="Tema">
            <Seg
              value={s.theme}
              onChange={s.setTheme}
              options={[
                ['light', 'Açık'],
                ['dark', 'Koyu'],
              ]}
            />
          </Row>
          <Row label="Hareket">
            <Seg
              value={s.reducedMotion ? 'reduced' : 'full'}
              onChange={(v) => s.setReducedMotion(v === 'reduced')}
              options={[
                ['full', 'Normal'],
                ['reduced', 'Azaltılmış'],
              ]}
            />
          </Row>
          <Row label="Medya oturumu">
            <Seg
              value={String(s.media.sessions.length)}
              onChange={(v) => s.setMediaCount(Number(v))}
              options={[
                ['0', 'Yok'],
                ['1', '1'],
                ['3', '3'],
              ]}
            />
          </Row>
          <Row label={`Pil %${s.device.battery}`}>
            <input
              type="range"
              min={3}
              max={100}
              value={s.device.battery}
              onChange={(e) => s.setBattery(Number(e.target.value))}
              className="w-full accent-[#282019] dark:accent-[#ebe7e2]"
              aria-label="Pil düzeyi"
            />
          </Row>
          <div className="grid grid-cols-2 gap-x-3 gap-y-1.5">
            <Check label="Şarj oluyor" checked={s.device.charging} onChange={s.setCharging} />
            <Check label="Telefon sıcak" checked={s.device.tempC >= 42} onChange={s.setHot} />
            <Check label="5555 açık" checked={s.insecure5555} onChange={s.set5555} />
            <Check label="Panel açık kalsın" checked={s.keepOpen} onChange={s.setKeepOpen} />
            <Check label="APK izni yok" checked={s.apkOutcome === 'denied'} onChange={(v) => s.setApkOutcome(v ? 'denied' : 'install')} />
          </div>
          <div className="flex gap-1.5">
            <Btn onClick={s.clearWindows}>Uygulamaları kapat</Btn>
            <Btn onClick={s.restoreSample}>Örnekleri aç</Btn>
            <Btn onClick={s.reset} title="Her şeyi başa al">
              <RotateCcw className="size-3.5" />
            </Btn>
          </div>
          <div className="rounded-[7px] bg-black/[0.04] px-2.5 py-2 text-[10.5px] leading-[15px] opacity-80 dark:bg-white/5">
            <b>Dene:</b> saatin yanındaki OpenDeX simgesi · <Kbd>Ctrl</Kbd>+<Kbd>Alt</Kbd>+<Kbd>O</Kbd> (kısayolla aç) · panelde yazmaya başla · <Kbd>Ctrl</Kbd>
            +<Kbd>1/2/3</Kbd> · sağ tık · görev çubuğundaki telefon uygulamaları (bağlı değilken bekleyene girer) · panele bir dosya ya da .apk sürükle.
          </div>
        </div>
      )}
    </aside>
  );
}

function Row({ label, children }) {
  return (
    <div>
      <div className="mb-1 text-[10px] font-bold uppercase tracking-[0.06em] opacity-60">{label}</div>
      {children}
    </div>
  );
}

function Seg({ value, onChange, options }) {
  return (
    <div className="grid gap-0.5 rounded-[7px] bg-black/[0.06] p-0.5 dark:bg-white/10" style={{ gridTemplateColumns: `repeat(${options.length}, 1fr)` }}>
      {options.map(([v, label]) => (
        <button
          key={v}
          type="button"
          onClick={() => onChange(v)}
          aria-pressed={value === v}
          className={cn(
            'h-7 rounded-[5px] text-[11px] font-semibold outline-none transition-colors focus-visible:ring-2 focus-visible:ring-[#8a6d4f]',
            value === v ? 'bg-white shadow-sm dark:bg-[#3a332d]' : 'opacity-70 hover:opacity-100',
          )}
        >
          {label}
        </button>
      ))}
    </div>
  );
}

function Check({ label, checked, onChange }) {
  return (
    <label className="flex cursor-pointer items-center gap-2 text-[11.5px]">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="size-3.5 accent-[#282019] dark:accent-[#ebe7e2]" />
      {label}
    </label>
  );
}

function Btn({ children, ...rest }) {
  return (
    <button
      type="button"
      className="flex h-7 flex-1 items-center justify-center rounded-[6px] border border-black/10 px-2 text-[11px] font-semibold outline-none hover:bg-black/5 focus-visible:ring-2 focus-visible:ring-[#8a6d4f] dark:border-white/15 dark:hover:bg-white/10"
      {...rest}
    >
      {children}
    </button>
  );
}

function Kbd({ children }) {
  return (
    <kbd className="rounded-[3px] border border-black/15 bg-white/70 px-1 font-sans text-[10px] font-semibold dark:border-white/20 dark:bg-white/10">
      {children}
    </kbd>
  );
}

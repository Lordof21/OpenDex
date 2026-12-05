// Pencere › Kontrol: konum (Bilgisayarda/Telefonda), ses (yön + düzey), üstte tut, yoğunluk/görüntü özeti, eylemler.
import { AudioLines, Camera, ChevronRight, Monitor, Smartphone, Volume2, VolumeX, X } from 'lucide-react';
import { cn } from '../../../lib/cn.js';
import { PhoneSoundIcon } from '../../icons.jsx';
import { effectiveDpi, resolutionModeOf, smallestWidthDp } from '../../model.js';
import { useFly } from '../../store.js';
import { QuietButton, Segmented, SectionLabel, Slider, Switch } from '../../ui/controls.jsx';
import { DENSITY_MODE_LABEL, resolutionLabel } from '../../windowSettings.js';
import { appName as nameOf } from '../../../mock/apps.js';

export function ControlSection({ target }) {
  const movingTo = useFly((s) => s.moving[target.id]);
  const settings = useFly((s) => s.settings);
  const api = useFly.getState();
  const onPhone = target.location === 'phone';
  const name = nameOf(target.pkg);
  const policy = target.dpiPolicy;

  return (
    <div className="space-y-4 pt-1">
      {!target.mirror && (
        <section aria-labelledby="fly-where">
          <SectionLabel id="fly-where">Konum</SectionLabel>
          <Segmented
            ariaLabel={`${name} nerede çalışsın`}
            layoutId="fly-where-pill"
            value={movingTo ?? target.location}
            busy={Boolean(movingTo)}
            onChange={(v) => api.moveWindow(target.id, v)}
            options={[
              { value: 'pc', label: 'Bilgisayarda', icon: Monitor },
              { value: 'phone', label: 'Telefonda', icon: Smartphone },
            ]}
          />
          <p className="mt-1.5 h-4 text-[10.5px] leading-4 text-muted-foreground" aria-live="polite">
            {movingTo === 'phone' && 'Telefona aktarılıyor… kaldığın yerden devam eder.'}
            {movingTo === 'pc' && 'Bilgisayara alınıyor…'}
            {!movingTo && (onPhone ? 'Telefonda açık; pencere yok.' : 'Kendi Windows penceresinde açık.')}
          </p>
        </section>
      )}

      <section aria-labelledby="fly-audio">
        <SectionLabel id="fly-audio">Ses</SectionLabel>
        <Segmented
          ariaLabel={`${name} sesi nereden çalsın`}
          layoutId="fly-audio-pill"
          value={target.audio}
          onChange={(v) => api.setAudio(target.id, v)}
          options={[
            { value: 'pc', label: 'PC', icon: Monitor },
            { value: 'phone', label: 'Telefon', icon: PhoneSoundIcon },
            { value: 'both', label: 'İkisi', icon: AudioLines },
          ]}
        />
        <div className={cn('mt-3 flex h-5 items-center gap-2.5 transition-opacity', !target.playing && 'opacity-60')}>
          {target.volume === 0 ? (
            <VolumeX className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.9} />
          ) : (
            <Volume2 className="size-4 shrink-0 text-muted-foreground" strokeWidth={1.9} />
          )}
          <Slider value={target.volume} label={`${name} ses düzeyi`} onChange={(v) => api.setWindowVolume(target.id, v)} />
          <span className="w-9 shrink-0 text-right text-[11px] font-semibold tabular-nums">%{target.volume}</span>
        </div>
        {!target.playing && <p className="mt-1 h-4 pl-[26px] text-[10.5px] leading-4 text-muted-foreground">Uygulama şu an ses çalmıyor.</p>}
      </section>

      <section aria-labelledby="fly-win">
        <SectionLabel id="fly-win">Pencere</SectionLabel>
        <div className="divide-y divide-border/60 rounded-[8px] border border-border/60 bg-flyout-card">
          <div className="flex min-h-11 items-center gap-3 px-3 py-2">
            <div className="min-w-0 flex-1">
              <p className="text-[12px] font-semibold">Üstte tut</p>
              <p className="text-[10.5px] text-muted-foreground" id="fly-ontop-hint">
                {onPhone ? 'Telefondayken kullanılamaz' : 'Diğer pencerelerin üstünde kalır'}
              </p>
            </div>
            <Switch checked={target.onTop && !onPhone} disabled={onPhone} label="Üstte tut" describedBy="fly-ontop-hint" onChange={(v) => api.setOnTop(target.id, v)} />
          </div>
          <SummaryRow
            title="Yoğunluk"
            value={`${DENSITY_MODE_LABEL[policy.mode] ?? 'Oto'} · ${effectiveDpi(target, settings)} DPI · ${smallestWidthDp(target, settings)} dp`}
            onClick={() => api.setWindowSection('density')}
          />
          <SummaryRow
            title="Görüntü"
            value={
              target.mirror
                ? 'Telefon ekranı'
                : `${target.overrides.resolution_mode ? '' : 'Genele uy · '}${resolutionLabel(resolutionModeOf(target, settings))}`
            }
            onClick={() => api.setWindowSection('display')}
            last
          />
        </div>
      </section>

      <div className="grid grid-cols-2 gap-2">
        <QuietButton icon={Camera} disabled={onPhone || Boolean(movingTo)} onClick={() => api.screenshot(target.id)}>
          Ekran görüntüsü
        </QuietButton>
        {onPhone ? (
          <QuietButton icon={X} onClick={() => api.removeApp(target.id)}>
            Uygulamayı kapat
          </QuietButton>
        ) : (
          <QuietButton icon={X} disabled={Boolean(movingTo)} onClick={() => api.closeWindow(target.id)}>
            Pencereyi kapat
          </QuietButton>
        )}
      </div>
    </div>
  );
}

function SummaryRow({ title, value, onClick, last }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn('fly-focus-inset flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left transition-colors hover:bg-accent/30', last && 'rounded-b-[8px]')}
    >
      <span className="min-w-0 flex-1">
        <span className="block text-[12px] font-semibold">{title}</span>
        <span className="block truncate text-[10.5px] text-muted-foreground">{value}</span>
      </span>
      <ChevronRight className="size-4 shrink-0 text-muted-foreground" strokeWidth={2} />
    </button>
  );
}

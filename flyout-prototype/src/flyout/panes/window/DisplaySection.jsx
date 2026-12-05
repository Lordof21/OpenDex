// Pencere › Görüntü — Hızlı DeX "Bu pencere · Pencere" sekmesinin tamamı: Çözünürlük stratejisi (+ Özel boyut),
// Görüntü sığdırma, Başlık çubuğu, Telefona aktarırken ön-iniş. Her birinde "Genele uy" genel ayarı izler.
import { GripHorizontal, Maximize2, Monitor, PlaneLanding, Plus, X } from 'lucide-react';
import { useState } from 'react';
import { cn } from '../../../lib/cn.js';
import { customSizeOf, resolutionModeOf, streamSize } from '../../model.js';
import { useFly } from '../../store.js';
import { ChoiceGrid, Note, SettingsGroup } from '../../ui/settings.jsx';
import {
  CUSTOM_MAX, CUSTOM_MIN, FIT_MODES, FOLLOW, HEADER_MODES, PRELANDING, RESOLUTION_OPTIONS, resolutionLabel, WINDOW_FIT,
} from '../../windowSettings.js';

export function DisplaySection({ target }) {
  const settings = useFly((s) => s.settings);
  const api = useFly.getState();
  const own = target.overrides.resolution_mode;
  const size = streamSize(target, settings);

  return (
    <div className="space-y-2 pt-1">
      <SettingsGroup
        icon={Monitor}
        title="Çözünürlük Stratejisi"
        value={target.mirror ? 'Telefon ekranı' : own ? `${resolutionLabel(own)} · ${size.w}×${size.h}` : `Genele uy · ${resolutionLabel(settings.resolution)}`}
        id="fly-res"
      >
        {target.mirror ? (
          <Note>Bu pencere telefonun kendi ekranını gösterir; çözünürlüğü telefon belirler.</Note>
        ) : (
          <>
            <ChoiceGrid
              label="Çözünürlük stratejisi"
              columns={3}
              value={own ?? FOLLOW}
              onChange={(v) => api.setOverride(target.id, 'resolution_mode', v === FOLLOW ? null : v)}
              options={[
                { value: FOLLOW, label: 'Genele uy', hint: `Genel: ${resolutionLabel(settings.resolution)}` },
                ...RESOLUTION_OPTIONS.map((o) => ({ value: o.value, label: o.label, hint: /×/.test(o.tag) ? o.tag : undefined })),
              ]}
            />
            <CustomSizes target={target} active={resolutionModeOf(target, settings)} />
          </>
        )}
      </SettingsGroup>

      <SettingsGroup
        icon={Maximize2}
        title="Görüntü Sığdırma"
        value={target.fitMode === 'auto' ? `Genele uy · ${FIT_MODES[settings.canvasFit]}` : FIT_MODES[target.fitMode]}
        id="fly-fit"
      >
        <ChoiceGrid
          label="Görüntü sığdırma"
          columns={3}
          value={target.fitMode}
          onChange={(v) => api.patchWindow(target.id, { fitMode: v })}
          options={[{ value: 'auto', label: 'Genele uy', hint: `Genel: ${FIT_MODES[settings.canvasFit]}` }, ...WINDOW_FIT.map((v) => ({ value: v, label: FIT_MODES[v] }))]}
        />
      </SettingsGroup>

      <SettingsGroup icon={GripHorizontal} title="Başlık Çubuğu" value={target.mirror ? 'Gizli' : HEADER_MODES[target.headerMode]} id="fly-header">
        {target.mirror ? (
          <Note>Telefon ekranı yansıtılırken başlık her zaman gizlidir.</Note>
        ) : (
          <ChoiceGrid
            label="Başlık çubuğu"
            columns={3}
            value={target.headerMode}
            onChange={(v) => api.patchWindow(target.id, { headerMode: v })}
            options={Object.entries(HEADER_MODES).map(([value, label]) => ({
              value,
              label,
              hint: value === 'follow' ? `Genel: ${settings.dragTitle ? 'Hover' : 'Sabit'}` : value === 'hover' ? 'Üstüne gelince' : 'Hep görünür',
            }))}
          />
        )}
      </SettingsGroup>

      {!target.mirror && (
        <SettingsGroup
          icon={PlaneLanding}
          title="Telefona Aktarırken Ön-İniş"
          value={target.prelanding === FOLLOW ? `Genele uy · ${PRELANDING[settings.prelanding]}` : PRELANDING[target.prelanding]}
          id="fly-pre"
        >
          <ChoiceGrid
            label="Telefona aktarırken ön-iniş"
            columns={4}
            value={target.prelanding}
            onChange={(v) => api.patchWindow(target.id, { prelanding: v })}
            options={[
              { value: FOLLOW, label: 'Genele uy', hint: `Genel: ${PRELANDING[settings.prelanding]}` },
              { value: 'auto', label: 'Otomatik' },
              { value: 'on', label: 'Açık' },
              { value: 'off', label: 'Kapalı' },
            ]}
          />
          <Note className="mt-2">Yalnız bu uygulamanın penceresi için; «Genele uy» Genel bölümündeki ayarı izler.</Note>
        </SettingsGroup>
      )}
    </div>
  );
}

// "Özel boyut": kullanıcı bir akış boyutunu (genişlik × yükseklik) bir kez adlandırır, düğmeye dönüşür; basınca pencereye uygulanır.
function CustomSizes({ target, active }) {
  const presets = useFly((s) => s.customResolutions);
  const api = useFly.getState();
  const [w, setW] = useState('');
  const [h, setH] = useState('');
  const wn = Number(w);
  const hn = Number(h);
  const filled = w !== '' && h !== '';
  const inRange = wn >= CUSTOM_MIN && wn <= CUSTOM_MAX && hn >= CUSTOM_MIN && hn <= CUSTOM_MAX;
  const even = (n) => Math.round(n / 2) * 2;
  const mode = filled && inRange ? `custom_${even(wn)}x${even(hn)}` : null;
  const overLimit = mode && wn * hn > 2560 * 1600;

  const submit = (e) => {
    e.preventDefault();
    if (!mode) return;
    api.addCustomResolution(mode);
    api.setOverride(target.id, 'resolution_mode', mode);
    setW('');
    setH('');
  };
  const input =
    'h-8 w-[64px] rounded-[6px] border border-border/70 bg-flyout px-1.5 text-center text-[11px] font-semibold tabular-nums outline-none focus-visible:ring-2 focus-visible:ring-ring/40 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none';

  return (
    <div className="mt-2.5 border-t border-border/60 pt-2.5">
      <p className="mb-1.5 text-[9.5px] font-bold uppercase tracking-[0.05em] text-muted-foreground">Özel boyut</p>
      {presets.length > 0 && (
        <div className="mb-2 grid grid-cols-3 gap-1">
          {presets.map((preset) => {
            const s = customSizeOf(preset);
            const label = `${s.w}×${s.h}`;
            const on = active === preset;
            return (
              <div key={preset} className="group relative">
                <button
                  type="button"
                  aria-pressed={on}
                  onClick={() => api.setOverride(target.id, 'resolution_mode', preset)}
                  className={cn(
                    'fly-focus flex h-8 w-full items-center justify-center rounded-[6px] text-[11px] tabular-nums transition-colors',
                    on
                      ? 'bg-flyout font-bold shadow-[inset_0_0_0_1.5px_var(--primary)]'
                      : 'bg-flyout/60 font-semibold shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--border)_80%,transparent)] hover:bg-flyout',
                  )}
                >
                  {label}
                </button>
                <button
                  type="button"
                  aria-label={`${label} özel boyutunu kaldır`}
                  onClick={() => api.removeCustomResolution(preset)}
                  className="absolute -right-1 -top-1 grid size-4 place-items-center rounded-full bg-flyout text-muted-foreground opacity-0 ring-1 ring-border transition-opacity hover:text-foreground focus-visible:opacity-100 group-hover:opacity-100"
                >
                  <X className="size-2.5" strokeWidth={2.6} />
                </button>
              </div>
            );
          })}
        </div>
      )}
      <form onSubmit={submit} className="flex items-center gap-1.5">
        <input type="number" inputMode="numeric" min={CUSTOM_MIN} max={CUSTOM_MAX} step={2} value={w} onChange={(e) => setW(e.target.value)} placeholder="1200" aria-label="Genişlik (px)" className={input} />
        <span className="text-[11px] text-muted-foreground" aria-hidden="true">
          ×
        </span>
        <input type="number" inputMode="numeric" min={CUSTOM_MIN} max={CUSTOM_MAX} step={2} value={h} onChange={(e) => setH(e.target.value)} placeholder="800" aria-label="Yükseklik (px)" className={input} />
        <button
          type="submit"
          disabled={!mode}
          className="fly-focus ml-auto flex h-8 items-center gap-1 rounded-[6px] border border-border/70 bg-flyout px-2.5 text-[11px] font-semibold transition-colors hover:bg-accent/45 disabled:opacity-45"
        >
          <Plus className="size-3.5" strokeWidth={2.2} />
          Ekle ve uygula
        </button>
      </form>
      {filled && !inRange && (
        <p role="alert" className="mt-1.5 text-[10px] text-destructive">
          Genişlik ve yükseklik {CUSTOM_MIN}–{CUSTOM_MAX} px arasında olmalı.
        </p>
      )}
      {overLimit && (
        <p role="status" className="mt-1.5 text-[10px] text-warning-text">
          Telefonun sınırı ~4.1 MP; {even(wn)}×{even(hn)} akışta küçültülerek uygulanır.
        </p>
      )}
    </div>
  );
}

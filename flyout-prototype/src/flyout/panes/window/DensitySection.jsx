// Pencere › Yoğunluk — Hızlı DeX "Bu pencere · Yoğunluk" sekmesinin tamamı: canlı gösterge, Özel DPI (hazır değerler +
// Oto'lu hassas kaydırıcı; Oto'ya sağ tık → Yakın / Orta / Geniş), Target DP, Telefon ölçeği, Flex DP kilidi.
// Özel DPI ve Target DP tek bir politikadır: birini seçmek diğerini otomatik bırakır.
import { Gauge, Lock, Ruler, Smartphone } from 'lucide-react';
import { useFlyoutContext } from '../../FlyoutContext.js';
import { DP_MAX, DP_MIN, DPI_MAX, DPI_MIN, effectiveDpi, smallestWidthDp } from '../../model.js';
import { useFly } from '../../store.js';
import { ChoiceGrid, Note, PrecisionSlider, Readout, SettingsGroup, SwitchRow } from '../../ui/settings.jsx';
import {
  AUTO_DENSITY, AUTO_DENSITY_NOTE, DENSITY_MODE_LABEL, DP_TICKS, DPI_PRESETS, DPI_TICKS, FOLLOW, TARGET_DP,
} from '../../windowSettings.js';
import { appName as nameOf } from '../../../mock/apps.js';

export function DensitySection({ target }) {
  const settings = useFly((s) => s.settings);
  const api = useFly.getState();
  const { openContextMenu } = useFlyoutContext();
  const name = nameOf(target.pkg);
  const policy = target.dpiPolicy;
  const density = policy.mode === 'auto' ? policy.density ?? 'medium' : 'medium';
  const dpiAuto = policy.mode !== 'custom';
  const dpAuto = policy.mode !== 'target';
  const dpi = effectiveDpi(target, settings);
  const sw = smallestWidthDp(target, settings);
  const off = !settings.smartResize;
  const set = (next) => api.setDpiPolicy(target.id, next);

  const densityName = AUTO_DENSITY[density].label.replace(' (varsayılan)', '');
  const modeLabel = policy.mode === 'auto' && density !== 'medium' ? `Oto · ${densityName}` : DENSITY_MODE_LABEL[policy.mode];
  const dpiLabel = dpiAuto ? `Oto (${dpi} DPI)` : `${policy.dpi} DPI`;
  const dpLabel = dpAuto ? `Otomatik (${sw} dp)` : `${policy.dp} dp`;
  const swFor = (level) => smallestWidthDp(target, settings, { mode: 'auto', density: level });

  const openAutoMenu = (event) =>
    openContextMenu(
      event,
      [
        { heading: 'Oto yoğunluk' },
        ...Object.entries(AUTO_DENSITY).map(([level, item]) => ({
          id: level,
          label: item.label,
          sub: item.detail(swFor(level)),
          checked: policy.mode === 'auto' && density === level,
          onSelect: () => set({ mode: 'auto', density: level }),
        })),
        { note: AUTO_DENSITY_NOTE },
      ],
      'Oto yoğunluk',
    );

  const lockValue = 'dp_lock_enabled' in target.overrides ? target.overrides.dp_lock_enabled : FOLLOW;

  return (
    <div className="space-y-2 pt-1">
      {off && (
        <Note tone="dashed">
          «Gerçek Çözünürlük» kapalı: DPI ve Target DP bu pencereye uygulanmaz.{' '}
          <button type="button" className="font-semibold text-foreground underline underline-offset-2" onClick={() => api.setWindowSection('general')}>
            Genel bölümünden aç
          </button>
          .
        </Note>
      )}
      {target.location === 'phone' && <Note tone="dashed">{name} şu an telefonda. Ayarlar kaydedilir, uygulama bilgisayara gelince uygulanır.</Note>}

      <Readout
        items={[
          { label: 'Etkin DPI', value: dpi, unit: 'DPI' },
          { label: 'En küçük genişlik', value: sw, unit: 'dp' },
          { label: 'Yoğunluk kipi', value: modeLabel },
        ]}
      />

      <SettingsGroup icon={Gauge} title="Özel DPI Yoğunluğu" value={dpiLabel} disabled={off} id="fly-dpi">
        <ChoiceGrid
          label="Hazır DPI değerleri"
          columns={5}
          options={DPI_PRESETS}
          isActive={(o) => !dpiAuto && policy.dpi === o.value}
          onChange={(v) => set({ mode: 'custom', dpi: v })}
          disabled={off}
        />
        <div className="mt-3">
          <PrecisionSlider
            value={dpi}
            min={DPI_MIN}
            max={DPI_MAX}
            step={2}
            auto={dpiAuto}
            unit="DPI"
            label="Özel DPI yoğunluğu"
            ticks={DPI_TICKS}
            disabled={off}
            onCommit={(v) => set({ mode: 'custom', dpi: v })}
            onAuto={() => set({ mode: 'auto', density })}
            onAutoContextMenu={openAutoMenu}
            autoSuffix={dpiAuto && policy.mode === 'auto' && density !== 'medium' ? densityName : undefined}
            autoHint={dpiAuto ? `Oto · ${densityName}: pencereye göre ayarlanır · Sağ tık: Yakın / Orta / Geniş` : 'Pencereye göre otomatik · Sağ tık: Yakın / Orta / Geniş'}
          />
        </div>
      </SettingsGroup>

      <SettingsGroup icon={Ruler} title="Mantıksal Alan (Target DP)" value={dpLabel} disabled={off} id="fly-dp">
        <ChoiceGrid
          label="Hazır Target DP değerleri"
          columns={4}
          options={TARGET_DP}
          isActive={(o) => !dpAuto && policy.dp === o.value}
          onChange={(v) => set({ mode: 'target', dp: v })}
          disabled={off}
        />
        <div className="mt-3">
          <PrecisionSlider
            value={dpAuto ? Math.max(DP_MIN, Math.min(DP_MAX, Math.round(sw / 10) * 10)) : policy.dp}
            min={DP_MIN}
            max={DP_MAX}
            step={10}
            auto={dpAuto}
            unit="dp"
            label="Mantıksal alan (Target DP)"
            ticks={DP_TICKS}
            disabled={off}
            onCommit={(v) => set({ mode: 'target', dp: v })}
            // Target'tan Oto'ya: o an üretilen DPI özel DPI olarak korunur — yoğunluk sıçramaz.
            onAuto={() => policy.mode === 'target' && set({ mode: 'custom', dpi })}
            autoHint="Target DP'yi bırak: şu anki DPI korunur"
          />
        </div>
      </SettingsGroup>

      <div className="overflow-hidden rounded-[8px] border border-border/60 bg-flyout-card">
        <SwitchRow
          icon={Smartphone}
          title="Telefon Ölçeği (Zoom)"
          description={policy.mode === 'phone' ? `Açık · ${dpi} DPI — telefondaki düzenle` : "Telefondaki düzenle açılır · DPI/Target DP'yi kapatır"}
          checked={policy.mode === 'phone'}
          disabled={off}
          onChange={(on) => set(on ? { mode: 'phone' } : { mode: 'auto', density })}
        />
      </div>

      {!target.mirror && (
        <SettingsGroup icon={Lock} title="Flex DP Kilidi" value={lockValue === FOLLOW ? `Genele uy · ${settings.flexLock ? 'Kilitli' : 'Serbest'}` : lockValue ? 'Kilitli' : 'Serbest'} id="fly-lock">
          <ChoiceGrid
            label="Flex DP kilidi"
            columns={3}
            value={lockValue}
            onChange={(v) => api.setOverride(target.id, 'dp_lock_enabled', v === FOLLOW ? null : v)}
            options={[
              { value: FOLLOW, label: 'Genele uy', hint: `Genel: ${settings.flexLock ? 'Kilitli' : 'Serbest'}` },
              { value: true, label: 'Kilitli', hint: 'Sıfır donma' },
              { value: false, label: 'Serbest', hint: 'DPI uyar' },
            ]}
          />
        </SettingsGroup>
      )}
    </div>
  );
}

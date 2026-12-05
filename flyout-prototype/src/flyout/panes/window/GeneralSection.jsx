// Pencere › Genel — Hızlı DeX "Tüm pencereler" sekmelerinin (Genel · Akış · Sistem) tamamı. Kapsam: yeni açılan
// pencereler, oturumun geneli ve «Genele uy» diyen pencereler.
import { Activity, AudioLines, ChevronRight, ExternalLink, Film, GripHorizontal, Layers, Lock, Maximize2, Monitor, MonitorOff, Palette, PlaneLanding, ScanSearch, Smartphone, Sparkles, Zap } from 'lucide-react';
import { useRef } from 'react';
import { cn } from '../../../lib/cn.js';
import { useFly } from '../../store.js';
import { QuietButton, Segmented } from '../../ui/controls.jsx';
import { railAnchor, ScrollRail } from '../../ui/ScrollRail.jsx';
import { ChoiceGrid, Note, Readout, SettingsGroup, SwitchRow } from '../../ui/settings.jsx';
import {
  APP_CLOSED, BITRATE_OPTIONS, CODEC_LONG, CODEC_SHORT, CODECS, FIT_MODES, FPS_OPTIONS, GLOBAL_FIT, HANDOFF_WINDOWING, PRELANDING,
  PRELANDING_CHOICES, RESOLUTION_OPTIONS, WINDOW_MODES,
} from '../../windowSettings.js';

const MODE_ICON = { eco: Zap, independent: Monitor, hybrid: Sparkles };

export function GeneralSection() {
  const s = useFly((st) => st.settings);
  const theme = useFly((st) => st.theme);
  const screenOff = useFly((st) => st.toggles.screenOff);
  const api = useFly.getState();
  const set = api.setSetting;
  const contentRef = useRef(null);
  const resLabel = RESOLUTION_OPTIONS.find((o) => o.value === s.resolution)?.label;
  const prelabel = PRELANDING_CHOICES.find((o) => o.value === s.prelanding)?.label;

  return (
    <div ref={contentRef}>
      <ScrollRail contentRef={contentRef} label="Genel bölümünde git" />
      <div className="space-y-2 pt-1">
        <Group title="Genel" first />
        <div
          className="divide-y divide-border/60 overflow-hidden rounded-[8px] border border-border/60 bg-flyout-card"
          {...railAnchor('Tema ve temel ayarlar', 'Genel', `${theme === 'dark' ? 'Koyu' : 'Açık'} tema · Gerçek Çözünürlük ${s.smartResize ? 'açık' : 'kapalı'}`)}
        >
          <div className="flex min-h-11 items-center gap-2.5 px-2.5 py-2">
            <Palette className="size-[15px] shrink-0 text-muted-foreground" strokeWidth={1.9} />
            <span className="flex-1 text-[11.5px] font-semibold">Görünüm teması</span>
            <div className="w-[132px]">
              <Segmented
                ariaLabel="Görünüm teması"
                layoutId="fly-theme-pill"
                value={theme}
                onChange={api.setTheme}
                options={[
                  { value: 'dark', label: 'Koyu' },
                  { value: 'light', label: 'Açık' },
                ]}
              />
            </div>
          </div>
          <SwitchRow icon={ScanSearch} title="Gerçek Çözünürlük" description="Akıllı ekran yeniden boyutlama" checked={s.smartResize} onChange={(v) => set('smartResize', v)} />
          <SwitchRow
            icon={GripHorizontal}
            title="Sürükleyici Başlık (varsayılan)"
            description="«Genele uy» pencerelerde başlık hover ile açılır"
            checked={s.dragTitle}
            onChange={(v) => set('dragTitle', v)}
          />
          <SwitchRow icon={MonitorOff} title="Telefon Ekranını Kapat" description="DeX çalışırken telefon uyur" checked={screenOff} onChange={() => api.toggle('screenOff')} />
          <SwitchRow
            icon={Lock}
            title="Varsayılan Flex DP Kilidi"
            description={s.flexLock ? 'Boyutlandırmada DPI sabit (Sıfır Donma)' : 'Boyutlandırmada DPI serbest'}
            checked={s.flexLock}
            onChange={(v) => set('flexLock', v)}
          />
        </div>

        <SettingsGroup icon={Monitor} title="Varsayılan Çözünürlük Stratejisi" value={RESOLUTION_OPTIONS.find((o) => o.value === s.resolution)?.tag} id="fly-g-res" {...railAnchor('Varsayılan çözünürlük', 'Genel', resLabel)}>
          <ChoiceGrid
            label="Varsayılan çözünürlük stratejisi"
            columns={3}
            value={s.resolution}
            onChange={(v) => set('resolution', v)}
            options={RESOLUTION_OPTIONS.map((o) => ({ value: o.value, label: o.label, hint: /×/.test(o.tag) ? o.tag : undefined }))}
          />
        </SettingsGroup>
        <SettingsGroup icon={Maximize2} title="Varsayılan Görüntü Sığdırma" value={FIT_MODES[s.canvasFit]} id="fly-g-fit" {...railAnchor('Varsayılan görüntü sığdırma', 'Genel', FIT_MODES[s.canvasFit])}>
          <ChoiceGrid label="Varsayılan görüntü sığdırma" columns={3} value={s.canvasFit} onChange={(v) => set('canvasFit', v)} options={GLOBAL_FIT.map((v) => ({ value: v, label: FIT_MODES[v] }))} />
        </SettingsGroup>

        <Group title="Akış" />
        <div {...railAnchor('Akış özeti', 'Akış', `${CODEC_SHORT[s.codec]} · ${s.bitrate} Mbps · ${s.fps} FPS`)}>
        <Readout
          items={[
            { label: 'Kodek', value: CODEC_SHORT[s.codec] },
            { label: 'Bit hızı', value: s.bitrate, unit: 'Mbps' },
            { label: 'Kare hızı', value: s.fps, unit: 'FPS' },
          ]}
        />
        </div>
        <SettingsGroup icon={AudioLines} title="Video Bit Hızı" value={`${s.bitrate} Mbps`} id="fly-g-bit" {...railAnchor('Video bit hızı', 'Akış', `${s.bitrate} Mbps`)}>
          <ChoiceGrid label="Video bit hızı" columns={5} value={s.bitrate} onChange={(v) => set('bitrate', v)} options={BITRATE_OPTIONS} />
        </SettingsGroup>
        <SettingsGroup icon={Activity} title="Maksimum FPS" value={`${s.fps} FPS`} id="fly-g-fps" {...railAnchor('Maksimum FPS', 'Akış', `${s.fps} FPS`)}>
          <ChoiceGrid label="Maksimum FPS" columns={3} value={s.fps} onChange={(v) => set('fps', v)} options={FPS_OPTIONS} />
        </SettingsGroup>
        <SettingsGroup icon={Film} title="Video Kodek (DeX Kalitesi)" value={CODEC_LONG[s.codec]} id="fly-g-codec" {...railAnchor('Video kodek', 'Akış', CODEC_LONG[s.codec])}>
          <ChoiceGrid label="Video kodek" columns={4} value={s.codec} onChange={(v) => set('codec', v)} options={CODECS} />
        </SettingsGroup>

        <Group title="Sistem" />
        <button
          type="button"
          {...railAnchor('Telefon ayarları', 'Sistem', '4 ayar değişti')}
          onClick={() => api.showToast('Telefon ayarları açılır: OpenDeX’in değiştirdiği 4 ayar ve geri alma')}
          className="fly-focus flex w-full items-center gap-2.5 rounded-[8px] border border-border/60 bg-flyout-card px-2.5 py-2.5 text-left transition-colors hover:bg-accent/30"
        >
          <Smartphone className="size-[15px] shrink-0 text-muted-foreground" strokeWidth={1.9} />
          <span className="min-w-0 flex-1">
            <span className="block text-[11.5px] font-semibold">Telefon ayarları</span>
            <span className="block truncate text-[10px] text-muted-foreground">OpenDeX'in telefonda değiştirdiği 4 ayar · bağlantı kesilince geri alınır</span>
          </span>
          <ChevronRight className="size-4 shrink-0 text-muted-foreground" strokeWidth={2} />
        </button>
        <SettingsGroup icon={Smartphone} title="Telefona Aktarma Kipi" id="fly-g-handoff" {...railAnchor('Telefona aktarma kipi', 'Sistem', HANDOFF_WINDOWING.find((o) => o.value === s.handoffWindowing)?.label)}>
          <ChoiceGrid label="Telefona aktarma kipi" columns={2} value={s.handoffWindowing} onChange={(v) => set('handoffWindowing', v)} options={HANDOFF_WINDOWING} />
          <Note className="mt-2">
            Yalnız «Telefona aktar» düğmesinin varsayılanı. Telefonda kendin açtığın uygulamalar her zaman tam ekran açılır. Serbest pencere HyperOS'un kendi küçük penceresidir.
          </Note>
        </SettingsGroup>
        <SettingsGroup icon={PlaneLanding} title="Telefona Aktarırken Ön-İniş" value={PRELANDING[s.prelanding]} id="fly-g-pre" {...railAnchor('Ön-iniş (genel)', 'Sistem', prelabel)}>
          <ChoiceGrid label="Telefona aktarırken ön-iniş" columns={3} value={s.prelanding} onChange={(v) => set('prelanding', v)} options={PRELANDING_CHOICES} />
          <Note className="mt-2">Bir uygulama kendi seçimini Pencere › Görüntü bölümünde yapabilir.</Note>
        </SettingsGroup>
        <SettingsGroup icon={Smartphone} title="Uygulama Telefonda Kapatılınca" id="fly-g-closed" {...railAnchor('Uygulama telefonda kapatılınca', 'Sistem', APP_CLOSED.find((o) => o.value === s.appClosed)?.label)}>
          <ChoiceGrid label="Uygulama telefonda kapatılınca" columns={2} value={s.appClosed} onChange={(v) => set('appClosed', v)} options={APP_CLOSED} />
          <Note className="mt-2">Son Kullanılanlar'dan kapatılan uygulamanın penceresi kapanır ya da «Yeniden aç» kartı gösterir.</Note>
        </SettingsGroup>
        <SettingsGroup icon={Layers} title="Varsayılan Pencereleme Davranışı" value={WINDOW_MODES.find((m) => m.value === s.windowMode)?.label} id="fly-g-mode" {...railAnchor('Pencereleme davranışı', 'Sistem', WINDOW_MODES.find((m) => m.value === s.windowMode)?.label)}>
          <div role="radiogroup" aria-label="Varsayılan pencereleme davranışı" className="grid grid-cols-3 gap-1">
            {WINDOW_MODES.map((m) => {
              const Icon = MODE_ICON[m.value];
              const on = s.windowMode === m.value;
              return (
                <button
                  key={m.value}
                  type="button"
                  role="radio"
                  aria-checked={on}
                  onClick={() => set('windowMode', m.value)}
                  className={cn(
                    'fly-focus flex min-h-[64px] flex-col items-center justify-center gap-1 rounded-[6px] px-1 py-1.5 text-center transition-colors',
                    on ? 'bg-flyout shadow-[inset_0_0_0_1.5px_var(--primary)]' : 'bg-flyout/60 shadow-[inset_0_0_0_1px_color-mix(in_oklab,var(--border)_80%,transparent)] hover:bg-flyout',
                  )}
                >
                  <Icon className="size-4 text-muted-foreground" strokeWidth={1.9} />
                  <span className={cn('text-[10.5px] leading-[13px]', on ? 'font-bold' : 'font-semibold')}>{m.label}</span>
                  <span className="text-[9px] leading-[11px] text-muted-foreground">{m.hint}</span>
                </button>
              );
            })}
          </div>
          <Note className="mt-2">
            Bu cihaz <b className="font-semibold text-foreground">~16</b> bağımsız pencere destekliyor.
          </Note>
        </SettingsGroup>
        <SettingsGroup icon={Layers} title="Çoklu uygulama sesi" value="Açık" id="fly-g-focus" {...railAnchor('Çoklu uygulama sesi', 'Sistem', 'Açık')}>
          <Note>İki uygulama aynı anda ses çalabiliyor (ör. müzik + video).</Note>
          <QuietButton className="mt-2 w-full" onClick={() => api.showToast('Ayarlar › Ses › Çoklu uygulama sesi açılır')}>
            Ses ayarlarında yönet
          </QuietButton>
        </SettingsGroup>
        <div {...railAnchor('Tüm OpenDeX ayarları', 'Sistem', 'Ayarlar penceresinde')}>
          <QuietButton icon={ExternalLink} className="w-full" onClick={() => api.showToast('Tüm OpenDeX ayarları açılır')}>
            Tüm OpenDeX Ayarlarını Aç
          </QuietButton>
        </div>
      </div>
    </div>
  );
}

function Group({ title, first }) {
  return <h4 className={cn('section-label', !first && 'pt-3')}>{title}</h4>;
}

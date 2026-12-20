// Pencere Hub'ı — başlıktaki ⚙ düğmesinin açtığı panel (DeX penceresi, akış PiP'i, Workspace PiP'i aynı paneli kullanır).
//
//   bant       uygulama ikonu · ad · akışın boyutu ve yoğunluğu
//   Görüntü    Ölçek (Oto | Sığdır | Uzat | Kırp | 1.25× | 1.5×) · Dinamik DP (Genele uy | Açık | Kapalı) · Tuş düzeni (satır + anahtar)
//   Pencere    Tam ekran · Ayrı PiP · Üstte tut · Ekran kilidi (tek sıra küçük karo) · Başlık (Genele uy | Sabit | Hover)
//   Telefona   Ön-iniş (Genele uy | Otomatik | Açık | Kapalı)
//   eylemler   Workspace'e gönder · Sayfayı yenile · Uygulamayı yeniden başlat (küçük karo)
//
// Birden çok değerli her ayar seçenekleriyle birlikte görünür (tek tıkla seçilir; eskiden "Döndür" ile sırayla dolaşılıyordu). "Genele uy"
// seçiliyken yanında o an geçerli olan yazar. Ayrıntı metinleri ipucundadır: panel ~750 px'ten ~470 px'e indi.

import React, { createContext, forwardRef, useCallback, useContext, useEffect, useLayoutEffect, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Camera,
  Check,
  Crop,
  ExternalLink,
  Globe,
  Keyboard,
  LockKeyhole,
  Maximize,
  PictureInPicture2,
  Pin,
  RotateCw,
  Send,
  Square,
  Video,
} from 'lucide-react';
import AppIcon from '../../ui/AppIcon.jsx';
import { Kick } from '../../ui/Kick.jsx';
import { SegmentedControl } from '../../ui/SegmentedControl.jsx';
import { Switch } from '../../ui/Switch.jsx';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { FIT_MODES } from '../fitModes.js';
import { HEADER_MODE_LABELS, PRELANDING_LABELS } from '../windowModel.js';
import { useRecordingStore, recordingClock as clock } from '../recording.js';
import { hubLayout, narrowColumns } from './hubLayout.js';

/** True inside a Hub too narrow for a name and its choices on one line. */
const HubNarrow = createContext(false);

/** The inner size of the window the node sits in, following its resizes. null until measured. */
function useWindowBox(node) {
  const [box, setBox] = useState(null);
  useLayoutEffect(() => {
    const host = node?.offsetParent || node?.parentElement;
    if (!host) return undefined;
    const read = () => {
      const next = { width: host.clientWidth, height: host.clientHeight };
      setBox((was) => (was && was.width === next.width && was.height === next.height ? was : next));
    };
    read();
    if (typeof ResizeObserver === 'undefined') return undefined;
    const observer = new ResizeObserver(read);
    observer.observe(host);
    return () => observer.disconnect();
  }, [node]);
  return box;
}

/** Hub's width (the Workspace task hub uses the same). */
export const HUB_PANEL_WIDTH_PX = 320;

const FIT_SHORT = {
  auto: () => t('window.oto'),
  fit: () => t('common.sigdir'),
  fill: () => t('window.uzat'),
  cover: () => t('window.kirp'),
  zoom125: () => '1.25×',
  zoom150: () => '1.5×',
};
const FIT_ORDER = ['auto', 'fit', 'fill', 'cover', 'zoom125', 'zoom150'];

/** The short name of a fit mode ("Sığdır"), for the segments and the "→ …" hint. */
export const fitShortLabel = (key) => (FIT_SHORT[key] || FIT_SHORT.fit)();

const arrow = (text) => `→ ${text}`;

export const HubPanel = forwardRef(function HubPanel(
  {
    panelRef,
    // Bant: pencerenin kimliği ve akışı ("1280×800 · 320 DPI"). Verilmezse panelin adı yazar.
    title,
    iconPkg,
    metrics,
    // Başlığın yüksekliği (DeX ve PiP'te 32 px): panel hemen altında açılır.
    headerHeight = 32,
    // Görüntü ölçeği: pencerenin KENDİ seçimi ('auto' = genel ayar) ve "Oto"nun o an çözüldüğü mod.
    fitMode = 'auto',
    fitAuto = 'fit',
    onFitMode,
    absoluteFullscreen = false,
    onFullscreen,
    pipOpen = false,
    onPip,
    alwaysOnTop = false,
    onAlwaysOnTop,
    // "Ekran kilidi": akışın px + DPI'ı sabit; pencere serbest. Verilmezse (ayna / Dosyalar / kırpma / Workspace: akışı
    // pencereye bağlı olmayan pencereler) karo hiç gösterilmez.
    displayLocked = false,
    onDisplayLock,
    // "Uygulamayı yeniden başlat": takılan / siyah kalan uygulamayı aynı pencerede yeniler. Verilmezse (akışı olmayan
    // pencereler) karo hiç gösterilmez. `restartingApp`: işlem sürüyor.
    onRestartApp,
    restartingApp = false,
    // "Sayfayı yenile": Chromium tabanlı bir tarayıcı penceresinde açık sekmeyi yeniden yükler. Verilmezse (web sayfası yok) yok.
    onReloadPage,
    reloadingPage = false,
    // "PC'de aç": penceredeki uygulama bir web sayfası gösterdiğini bildiriyorsa o sayfa bilgisayarın tarayıcısında açılır. Verilmezse (sayfa yok) karo yok.
    // `pageLinkLabel`: karonun ipucundaki site (ve oynatıcıysa saniye).
    onOpenOnPc,
    pageLinkLabel = '',
    // "Dinamik DP": `dynamicDpMode` = pencerenin kendi seçimi ('follow' | 'on' | 'off'), `dynamicDp` = şu an geçerli olan.
    // `dynamicDpOffAvailable`: "Kapalı" mevcut yoğunluğa sabitler — yoğunluk bilinmiyorsa seçilemez.
    dynamicDp = true,
    dynamicDpMode = 'on',
    dynamicDpLocked = false,
    dynamicResolutionOff = false,
    dynamicDpOffAvailable = true,
    onDynamicDp,
    // "Tuş düzeni": satır düzenleyiciyi açar, yanındaki anahtar düzeni geçici aç/kapar (düzen silinmez). Verilmezse (Dosyalar, Workspace,
    // kırpma penceresi: canvas'ında editör yok) satır yok.
    onKeymap,
    keymapCount = 0,
    keymapEnabled = true,
    onToggleKeymap,
    // "Ön-iniş" (telefona aktarırken): pencerenin kendi seçimi ve bu pencerede geçerli olan. Verilmezse (telefona aktarılamayan pencere) yok.
    prelandingMode = 'follow',
    prelandingEffective = 'auto',
    onPrelanding,
    // Başlık kipi: pencerenin kendi seçimi ('follow' | 'pinned' | 'hover') ve "Genele uy"un o an çözüldüğü kip.
    headerMode = 'follow',
    headerEffective = 'pinned',
    onHeaderMode,
    workspaceSent = false,
    onSend,
    // 'video' (varsayılan) | 'workspace-crop': DeX-içi kırpma penceresinde akış eylemleri (görüntü ölçeği, dinamik DP, tuş düzeni,
    // ayrı PiP, Workspace'e gönder, ön-iniş) anlamsızdır — gizlenir.
    variant = 'video',
    // "Yakala": ekran görüntüsü · alan seç · video kaydı. `{ winId, onShot, onArea, onRecord }`; verilmezse (görüntüsü olmayan pencere) kart yok.
    capture,
  },
  ref
) {
  const outerRef = panelRef || ref;
  const [node, setNode] = useState(null);
  const effectiveRef = useCallback((element) => {
    setNode(element);
    if (typeof outerRef === 'function') outerRef(element);
    else if (outerRef) outerRef.current = element;
  }, [outerRef]);
  const isCrop = variant === 'workspace-crop';
  const layout = hubLayout(useWindowBox(node), { canSplit: !isCrop });
  const onOff = (on) => (on ? t('common.acik_2') : t('common.kapali_2'));

  // Dinamik DP: seçim segmentlerde görünür; ipucu ya neden etkisiz olduğunu ya da "Genele uy"un o anki sonucunu söyler.
  const dynamicDpHint = dynamicResolutionOff
    ? t('settings.gercek_cozunurluk_kapali')
    : dynamicDpLocked
      ? t('taskbar.kilitli')
      : dynamicDpMode === 'follow' ? arrow(onOff(dynamicDp)) : null;

  const keymapDetail = keymapCount === 0
    ? t('window.klavye_tuslarini_dokunmaya_esle')
    : keymapEnabled
      ? t('window.keymapcount_tus_tanimli', { keymapCount })
      : t('window.tus_duzeni_kapali_keymapcount_tus', { keymapCount });

  const windowTiles = [
    <HubTile key="fs" size="mini" icon={<Maximize className="size-4" />} label={t('common.tam_ekran')} active={absoluteFullscreen} onClick={onFullscreen} />,
    !isCrop && onPip && (
      <HubTile key="pip" size="mini" icon={<PictureInPicture2 className="size-4" />} label={t('window.ayri_pip')} active={pipOpen} onClick={onPip} />
    ),
    <HubTile key="top" size="mini" icon={<Pin className="size-4" />} label={t('window.ustte_tut')} active={alwaysOnTop} onClick={onAlwaysOnTop} />,
    onDisplayLock && (
      <HubTile
        key="lock"
        size="mini"
        icon={<LockKeyhole className="size-4" />}
        label={displayLocked ? t('window.ekran_kilitli') : t('window.ekran_serbest')}
        hint={displayLocked ? t('window.goruntu_boyutu_px_ve_dpi_sabit') : undefined}
        active={displayLocked}
        onClick={onDisplayLock}
      />
    ),
  ].filter(Boolean);

  const actionTiles = [
    !isCrop && onSend && (
      <HubTile
        key="send"
        size="mini"
        toggle={false}
        testId="hub-send"
        icon={workspaceSent ? <Check className="size-4 text-status-active" /> : <Send className="size-4" />}
        label={workspaceSent ? t('window.workspace_e_gonderildi') : t('window.workspace_e_gonder')}
        hint={t('window.mevcut_durumu_paylas')}
        onClick={onSend}
      />
    ),
    onOpenOnPc && (
      <HubTile
        key="open-pc"
        size="mini"
        toggle={false}
        testId="hub-open-pc"
        icon={<ExternalLink className="size-4" />}
        label={t('links.pc_de_ac')}
        hint={pageLinkLabel ? `${t('links.pc_de_ac_ipucu')} (${pageLinkLabel})` : t('links.pc_de_ac_ipucu')}
        onClick={onOpenOnPc}
      />
    ),
    onReloadPage && (
      <HubTile
        key="reload"
        size="mini"
        toggle={false}
        testId="hub-reload"
        disabled={reloadingPage}
        icon={<Globe className={cn('size-4', reloadingPage && 'animate-pulse')} />}
        label={reloadingPage ? t('window.sayfa_yenileniyor') : t('common.sayfayi_yenile')}
        hint={t('window.acik_web_sayfasini_yeniden_yukle')}
        onClick={onReloadPage}
      />
    ),
    onRestartApp && (
      <HubTile
        key="restart"
        size="mini"
        toggle={false}
        testId="hub-restart"
        disabled={restartingApp}
        icon={<RotateCw className={cn('size-4', restartingApp && 'animate-spin')} />}
        label={restartingApp ? t('window.yeniden_baslatiliyor') : t('common.uygulamayi_yeniden_baslat')}
        hint={restartingApp ? t('window.bu_birkac_saniye_surebilir') : t('window.takilan_ya_da_siyah_kalan_uygulamayi')}
        onClick={onRestartApp}
      />
    ),
  ].filter(Boolean);

  return (
    <motion.div
      ref={effectiveRef}
      initial={{ opacity: 0, y: -7, scale: 0.985 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, y: -7, scale: 0.985 }}
      transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
      style={{ top: headerHeight + 4, maxHeight: `calc(100% - ${headerHeight + 12}px)`, ...(layout.width ? { width: layout.width } : null) }}
      className="absolute right-2 z-[120] flex w-[min(320px,calc(100%-16px))] origin-top-right isolate flex-col overflow-hidden rounded-[22px] border border-border/70 bg-popover/95 text-popover-foreground shadow-window select-none liquid-edge"
      role="dialog"
      aria-label={t('window.pencere_hub_i')}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <HubNarrow.Provider value={layout.narrow}>
      {/* The window's name and stream, then its settings as cards on the ground (the panels' language). */}
      {!layout.tiny && <HubBand iconPkg={iconPkg} title={title} metrics={metrics} />}

      <div className="dex-scroll min-h-0 overflow-y-auto overscroll-contain px-2.5 pb-2 [scrollbar-gutter:stable]">
        {layout.tiny && <HubBand iconPkg={iconPkg} title={title} metrics={metrics} inline />}
        <div data-testid="hub-columns" className={layout.columns === 2 ? 'grid grid-cols-2 items-start gap-x-2.5' : undefined}>
        <div className="min-w-0">
        {capture && !isCrop && <HubCapture capture={capture} />}
        {!isCrop && (
          <>
            <HubSection>{t('common.goruntu')}</HubSection>
            <HubCard>
            {onFitMode && (
              <HubChoice
                testId="hub-fit"
                label={t('window.olcek')}
                hint={fitMode === 'auto' ? arrow(fitShortLabel(fitAuto)) : null}
                stack
                value={fitMode}
                onChange={onFitMode}
                options={FIT_ORDER.map((key) => ({ value: key, label: fitShortLabel(key), title: FIT_MODES[key].label }))}
              />
            )}
            {onDynamicDp && (
              <HubChoice
                testId="hub-dynamic-dp"
                label={t('window.dinamik_dp')}
                hint={dynamicDpHint}
                value={dynamicDpMode}
                onChange={onDynamicDp}
                options={[
                  { value: 'follow', label: t('window.genele_uy') },
                  { value: 'on', label: t('common.acik_2') },
                  { value: 'off', label: t('common.kapali_2'), disabled: !dynamicDpOffAvailable },
                ]}
              />
            )}
            {onKeymap && (
              // Satırın kendisi düzenleyiciyi açar; düzen varken sağdaki anahtar onu geçici aç/kapar (sohbet yazarken gibi — düzen silinmez).
              <div className="flex items-center gap-1">
                <div className="min-w-0 flex-1">
                  <HubAction
                    dense
                    testId="hub-keymap"
                    icon={<Keyboard className="size-4" />}
                    label={t('window.tus_duzeni')}
                    detail={keymapDetail}
                    onClick={onKeymap}
                  />
                </div>
                {keymapCount > 0 && onToggleKeymap && (
                  <span data-testid="hub-keymap-toggle" className="shrink-0 pr-2" onPointerDown={(e) => e.stopPropagation()}>
                    <Switch
                      checked={keymapEnabled}
                      label={t('window.tus_duzeni')}
                      size="md"
                      onChange={(event) => { event?.stopPropagation?.(); onToggleKeymap(); }}
                    />
                  </span>
                )}
              </div>
            )}
            </HubCard>
          </>
        )}
        </div>

        <div className="min-w-0">
        <HubSection>{t('common.pencere')}</HubSection>
        <HubCard>
        <div className={cn('grid gap-1', windowTiles.length >= 4 ? 'grid-cols-4' : windowTiles.length === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
          {windowTiles}
        </div>
        {onHeaderMode && (
          <HubChoice
            testId="hub-header"
            label={t('window.baslik')}
            hint={headerMode === 'follow' ? arrow(HEADER_MODE_LABELS[headerEffective] ?? HEADER_MODE_LABELS.pinned) : null}
            value={headerMode}
            onChange={onHeaderMode}
            options={['follow', 'pinned', 'hover'].map((mode) => ({ value: mode, label: HEADER_MODE_LABELS[mode] }))}
          />
        )}
        </HubCard>

        {onPrelanding && !isCrop && (
          <>
            <HubSection>{t('window.telefona_aktarim')}</HubSection>
            <HubCard>
            <HubChoice
              testId="hub-prelanding"
              label={t('common.on_inis')}
              hint={prelandingMode === 'follow' ? arrow(PRELANDING_LABELS[prelandingEffective] ?? PRELANDING_LABELS.auto) : null}
              value={prelandingMode}
              onChange={onPrelanding}
              options={['follow', 'auto', 'on', 'off'].map((mode) => ({ value: mode, label: PRELANDING_LABELS[mode] }))}
            />
            </HubCard>
          </>
        )}

        {actionTiles.length > 0 && (
          <div className={cn('mt-1.5 grid gap-1', actionTiles.length === 3 ? 'grid-cols-3' : 'grid-cols-2')}>
            {actionTiles.length === 3 ? actionTiles : actionTiles.map((tile) => React.cloneElement(tile, { size: 'wide' }))}
          </div>
        )}
        </div>
        </div>
      </div>
      </HubNarrow.Provider>
    </motion.div>
  );
});

// ───────────────────────────────────────── ortak parçalar (WorkspaceTaskHub da kullanır)

/** Icon, name and stream size. `inline`: inside the scrolling part, in a window too short to keep it pinned. */
function HubBand({ iconPkg, title, metrics, inline = false }) {
  return (
    <div data-testid="hub-band" className={cn('flex shrink-0 items-center gap-2.5', inline ? 'px-1 pt-2' : 'px-3.5 pb-1 pt-2.5')}>
      {(iconPkg || title) && <AppIcon pkg={iconPkg} displayName={title} size={28} />}
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12.5px] font-semibold tracking-[-0.01em]">{title || t('window.pencere_hub_i')}</p>
        {metrics && <p className="truncate font-mono text-[10.5px] text-muted-foreground" data-testid="hub-metrics">{metrics}</p>}
      </div>
    </div>
  );
}


/** "Yakala": a screenshot, a part of the window, a recording. While one runs the recording tile is a red stop with its time. */
function HubCapture({ capture }) {
  const since = useRecordingStore((s) => s.since[capture.winId]);
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);
  return (
    <>
      <HubSection>{t('capture.baslik')}</HubSection>
      <HubCard>
        <div className="grid grid-cols-3 gap-1">
          <HubTile key="shot" size="mini" toggle={false} testId="hub-shot" icon={<Camera className="size-4" />} label={t('capture.ekran_goruntusu')} hint={t('capture.goruntu_ipucu')} onClick={capture.onShot} />
          <HubTile key="area" size="mini" toggle={false} testId="hub-area" icon={<Crop className="size-4" />} label={t('capture.alan')} hint={t('capture.alan_ipucu')} onClick={capture.onArea} />
          <HubTile
            key="record"
            size="mini"
            toggle={false}
            testId="hub-record"
            icon={since ? <Square className="size-3.5 fill-current" /> : <Video className="size-4" />}
            label={since ? `${t('record.durdur')} ${clock(now - since)}` : t('capture.kayit')}
            hint={t(since ? 'record.stop' : 'record.start')}
            className={since ? 'bg-destructive text-destructive-foreground hover:bg-destructive/90 hover:text-destructive-foreground' : undefined}
            onClick={capture.onRecord}
          />
        </div>
      </HubCard>
    </>
  );
}

/** A group's name over its card: sentence case, like every panel's. */
export function HubSection({ children }) {
  return <p className="px-2 pb-0.5 pt-1.5 text-[11.5px] font-semibold leading-4 text-muted-foreground">{children}</p>;
}

/** A group of settings on a card (16 px corners, the parts inside 12 px). */
export function HubCard({ children }) {
  return <div className="flex flex-col gap-0.5 rounded-2xl border border-border/70 bg-card p-1 shadow-xs">{children}</div>;
}

/** Groups are cards now; between two of them a little air is enough. */
export function HubDivider() {
  return <div className="h-1.5" aria-hidden="true" />;
}

/**
 * A setting with a few named values, all visible (one click picks one). `stack`: the segments take a line of their own (many values);
 * otherwise they sit to the right of the name and wrap below it when the panel is narrow. `hint`: what applies now (shown under the name).
 */
export function HubChoice({ label, hint, options, value, onChange, stack: stackAsked = false, testId }) {
  // More than three values do not fit beside the name in a 300 px Hub ('Ö…', '→…'), and in a narrower Hub not even three do:
  // the name takes a line of its own, and choices that do not fit on one line go into a grid.
  const narrow = useContext(HubNarrow);
  const stack = stackAsked || narrow || options.length > 3;
  const columns = narrow && options.length > 3 ? narrowColumns(options.length) : undefined;
  return (
    <div data-testid={testId} className={cn('flex flex-wrap items-center gap-x-2 gap-y-1 rounded-xl px-2 py-1', stack && 'flex-col items-stretch')}>
      <div className={cn('min-w-0', stack ? 'flex items-baseline justify-between gap-2' : 'flex-1')}>
        <span className="block truncate text-[12px] font-semibold leading-4">{label}</span>
        {hint && <span className="block truncate text-[10.5px] leading-[14px] text-muted-foreground">{hint}</span>}
      </div>
      <SegmentedControl
        label={label}
        options={options}
        value={value}
        onChange={onChange}
        stopPropagation
        stretch={stack}
        columns={columns}
        className={cn('bg-muted', stack ? 'w-full' : 'ml-auto')}
      />
    </div>
  );
}

// Satır: `choice` = seçmeli (aria-pressed; `checked` = seçili, tik gösterir). `destructive`: geri alınamaz eylem.
// `compact`: tek satır, açıklama yalnız ipucunda. `dense`: açıklama görünür ama satır alçak (küçük simge kutusu).
export function HubAction({ icon, label, detail, onClick, trailing, emphasized = false, disabled = false, destructive = false, choice = false, checked = false, compact = false, dense = false, testId }) {
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={disabled}
      aria-busy={disabled || undefined}
      aria-pressed={choice ? checked : undefined}
      title={compact ? detail : undefined}
      className={cn(
        'group/action flex h-auto w-full items-center justify-start gap-2.5 rounded-xl px-2 text-left transition-colors hover:bg-accent cursor-pointer disabled:cursor-progress disabled:opacity-70 disabled:hover:bg-transparent',
        compact ? 'py-1.5' : dense ? 'py-1' : 'py-2.5',
        (emphasized || checked) && 'bg-secondary',
        destructive && 'hover:bg-destructive/10'
      )}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onClick?.(e);
      }}
    >
      <span className={cn('grid shrink-0 place-items-center rounded-full bg-muted text-muted-foreground transition-transform duration-200 group-hover/action:-rotate-6 group-hover/action:scale-105', dense || compact ? 'size-8' : 'size-9', destructive && 'bg-destructive/10 text-destructive')}>
        {icon}
      </span>
      <span className="min-w-0 flex-1">
        <span className={cn('block text-[12px] font-semibold', destructive && 'text-destructive')}>{label}</span>
        {detail && !compact && <span className="block truncate text-[10.5px] font-normal text-muted-foreground">{detail}</span>}
      </span>
      {checked && (
        <span className="grid size-4 shrink-0 place-items-center rounded-full bg-primary text-primary-foreground" aria-hidden="true">
          <Check className="size-2.5" strokeWidth={3.5} />
        </span>
      )}
      {trailing && <span className="text-muted-foreground">{trailing}</span>}
    </button>
  );
}

/**
 * Karo. `size`: 'tile' (büyük, simge üstte), 'mini' (küçük, simge üstte, tek sırada dörde kadar), 'wide' (alçak, simge solda, ad iki satıra kadar), 'row' (tek satır). `toggle`: açık/kapalı
 * bir ayar (aria-pressed, açıkken nokta); false → tek seferlik eylem. `hint` yalnız ipucunda (mini) ya da altta (tile) görünür.
 */
export function HubTile({ icon, label, hint, active = false, onClick, className, badge, testId, compact = false, size, toggle = true, disabled = false }) {
  const kind = size || (compact ? 'row' : 'tile');
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={disabled}
      aria-busy={disabled || undefined}
      title={kind === 'mini' || kind === 'wide' ? (hint ? `${label} — ${hint}` : label) : undefined}
      className={cn(
        'relative flex min-w-0 overflow-hidden rounded-xl text-center transition-[background-color,color,transform] duration-150 cursor-pointer active:scale-[0.97] disabled:cursor-progress disabled:opacity-70',
        kind === 'row' && 'min-h-10 flex-row items-center justify-center gap-2 px-2 py-2',
        kind === 'tile' && 'min-h-[74px] flex-col items-center justify-center gap-1.5 px-2 py-2',
        kind === 'mini' && 'min-h-[52px] flex-col items-center justify-center gap-0.5 px-1 py-1',
        kind === 'wide' && 'min-h-10 flex-row items-center justify-center gap-1.5 px-2 py-1',
        toggle && active
          ? 'bg-primary text-primary-foreground shadow-sm hover:bg-primary/90 hover:text-primary-foreground'
          : 'bg-muted text-muted-foreground hover:bg-accent hover:text-accent-foreground',
        className
      )}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => {
        e.stopPropagation();
        onClick?.(e);
      }}
      aria-pressed={toggle ? active : undefined}
      aria-label={toggle ? `${label}: ${active ? t('common.acik') : t('common.kapali')}` : label}
    >
      {/* A switch that turns on gives its icon a turn (the panels' moving icons). */}
      <span className={cn('grid shrink-0 place-items-center rounded-full bg-background/20', kind === 'tile' ? 'size-7' : 'size-6')}>
        {toggle ? <Kick on={active}>{icon}</Kick> : icon}
      </span>
      <span className={cn(
        'whitespace-normal font-semibold',
        kind === 'row' ? 'min-w-0 truncate text-[10.5px] leading-[14px]'
          : kind === 'wide' ? 'line-clamp-2 min-w-0 text-left text-[10.5px] leading-[13px]'
            : 'line-clamp-2 w-full text-[10.5px] leading-[13px]',
      )}
      >
        {label}
      </span>
      {hint && kind === 'tile' && <span className="-mt-1 line-clamp-2 w-full whitespace-normal text-[10.5px] leading-[13px] opacity-80">{hint}</span>}
      {badge != null && (
        <span className="absolute left-1.5 top-1.5 min-w-4 rounded-full bg-background/30 px-1 text-center font-mono text-[10px] font-bold leading-4" aria-hidden="true">
          {badge}
        </span>
      )}
      {toggle && active && (
        <span
          className="absolute right-1.5 top-1.5 size-1.5 rounded-full bg-status-active ring-2 ring-primary-foreground/70"
          aria-hidden="true"
        />
      )}
    </button>
  );
}

export default HubPanel;

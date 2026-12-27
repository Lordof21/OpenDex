// Pencere Hub'ı — başlıktaki ⚙ düğmesinin açtığı ada (DeX penceresi, akış PiP'i, Workspace PiP'i aynı adayı kullanır).
//
//   bant               uygulama simgesi · ad · akışın boyutu ve yoğunluğu; bir ayar açıkken o ayarın adı ve geçerli sonucu
//   Oyun ve tuşlar     Tuş düzeni: tek tıkla düzenleyici, yanında aç/kapa (oyunda en çok kullanılan; hep en üstte ve kendi satırında)
//   Yakala             Ekran görüntüsü · Alan · Video                       ┐ tek tıkla yapılanlar
//   Pencere            Tam ekran · PiP · Üstte tut · Kilitle                ┘
//   Görüntü            Ölçek · Dinamik DP · Başlık                          ┐ her biri O ANKİ değeriyle
//   Telefona aktarım   Ön-iniş                                              ┘
//   Uygulama           (PC'de aç) · Workspace'e gönder · (Sayfayı yenile) · Yeniden başlat
//
// Bir ayara basınca o ayar yerinde açılıp seçeneklerine dönüşür; ne işe yaradığı satırında (yan yana düzende başlığın yerinde) yazar. Eski Hub her ayarın bütün seçeneklerini alt alta diziyordu (~590 px); burada Görüntü ayarları tek satırı paylaşır. Alçak ama geniş
// pencerede gruplar yan yana gelir ve adlar kısalır; daha alçakta başlıklar kalkar, iki satır kalır ve sığmayanlar "Diğer"in arkasına geçer
// (hubLayout.js).

import React, { forwardRef, useCallback, useEffect, useLayoutEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import {
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Crop,
  Ellipsis,
  ExternalLink,
  Gamepad2,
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
import { EASE } from '../../ui/motion.js';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { HEADER_MODE_LABELS, PRELANDING_LABELS } from '../windowModel.js';
import { useRecordingStore, recordingClock as clock } from '../recording.js';
import { hubLayout, pagesOf } from './hubLayout.js';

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

const FIT_SHORT = {
  auto: () => t('window.oto'),
  fit: () => t('common.sigdir'),
  fill: () => t('window.uzat'),
  cover: () => t('window.kirp'),
};
const FIT_ORDER = ['auto', 'fit', 'fill', 'cover'];

/** The short name of a fit mode ("Sığdır"). */
export const fitShortLabel = (key) => (FIT_SHORT[key] || FIT_SHORT.fit)();

const arrow = (text) => `→ ${text}`;
const onOff = (on) => (on ? t('common.acik_2') : t('common.kapali_2'));

// The island opens out of the corner under the ⚙ button. At rest there is no clip at all: any would cut the shadow off.
const CLOSED = 'inset(0% 0% 92% 82% round 22px)';
const OPEN = 'inset(-30% -20% -60% -20% round 22px)';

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
    // pencereye bağlı olmayan pencereler) hiç gösterilmez.
    displayLocked = false,
    onDisplayLock,
    // "Uygulamayı yeniden başlat": takılan / siyah kalan uygulamayı aynı pencerede yeniler. Verilmezse (akışı olmayan
    // pencereler) hiç gösterilmez. `restartingApp`: işlem sürüyor.
    onRestartApp,
    restartingApp = false,
    // "Sayfayı yenile": Chromium tabanlı bir tarayıcı penceresinde açık sekmeyi yeniden yükler. Verilmezse (web sayfası yok) yok.
    onReloadPage,
    reloadingPage = false,
    // "PC'de aç": penceredeki uygulama bir web sayfası gösterdiğini bildiriyorsa o sayfa bilgisayarın tarayıcısında açılır. Verilmezse
    // (sayfa yok) yok; varken ilk sıradadır. `pageLinkLabel`: ipucundaki site (ve oynatıcıysa saniye).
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
    // "Tuş düzeni": düzen yokken düzenleyiciyi açar; varken açılır: düzenle, ya da geçici aç/kapa (düzen silinmez). Verilmezse
    // (Dosyalar, Workspace, kırpma penceresi: canvas'ında editör yok) yok.
    onKeymap,
    keymapCount = 0,
    keymapEnabled = true,
    onToggleKeymap,
    // Oyun kolu: `{ choice, options, now, hint, virtual, onChoice, onVirtual }` (gamepad/padChoice.js). Verilmezse (girişi olmayan pencere) yok.
    pad,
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
    // Yakalama: ekran görüntüsü · alan seç · video kaydı. `{ winId, onShot, onArea, onRecord }`; verilmezse (görüntüsü olmayan pencere) yok.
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
  const reduce = useReducedMotion();
  const layout = hubLayout(useWindowBox(node), headerHeight);
  const isCrop = variant === 'workspace-crop';
  const [openKey, setOpenKey] = useState(null);     // the setting that is unfolded over its row
  const recording = useRecordingTime(!isCrop && capture ? capture.winId : null);

  const actions = [
    onOpenOnPc && {
      group: 'app', key: 'open-pc', testId: 'hub-open-pc', icon: <ExternalLink />, short: t('hub.pcde'), label: t('links.pc_de_ac'),
      hint: pageLinkLabel ? `${t('links.pc_de_ac_ipucu')} (${pageLinkLabel})` : t('links.pc_de_ac_ipucu'), onClick: onOpenOnPc,
    },
    !isCrop && capture && { group: 'capture', key: 'shot', testId: 'hub-shot', icon: <Camera />, short: t('hub.ekran_al'), label: t('capture.ekran_goruntusu'), hint: t('capture.goruntu_ipucu'), onClick: capture.onShot },
    !isCrop && capture && { group: 'capture', key: 'area', testId: 'hub-area', icon: <Crop />, short: t('hub.alan'), label: t('capture.alan'), hint: t('capture.alan_ipucu'), onClick: capture.onArea },
    !isCrop && capture && {
      group: 'capture', key: 'record', testId: 'hub-record', icon: recording ? <Square className="fill-current" /> : <Video />, short: recording || t('hub.video'),
      label: recording ? `${t('record.durdur')} ${recording}` : t('capture.kayit'), hint: t(recording ? 'record.stop' : 'record.start'), danger: Boolean(recording), onClick: capture.onRecord,
    },
    { group: 'window', key: 'fs', testId: 'hub-fullscreen', icon: <Maximize />, short: t('common.tam_ekran'), label: t('common.tam_ekran'), on: absoluteFullscreen, onClick: onFullscreen },
    !isCrop && onPip && { group: 'window', key: 'pip', testId: 'hub-pip', icon: <PictureInPicture2 />, short: 'PiP', label: t('window.ayri_pip'), hint: t('hub.ne_pip'), on: pipOpen, onClick: onPip },
    { group: 'window', key: 'top', testId: 'hub-top', icon: <Pin />, short: t('hub.ustte'), label: t('window.ustte_tut'), hint: t('hub.ne_ustte'), on: alwaysOnTop, onClick: onAlwaysOnTop },
    onReloadPage && {
      group: 'app', key: 'reload', testId: 'hub-reload', icon: <Globe className={reloadingPage ? 'animate-pulse' : undefined} />, short: t('hub.yenile'), busy: reloadingPage,
      label: reloadingPage ? t('window.sayfa_yenileniyor') : t('common.sayfayi_yenile'), hint: t('window.acik_web_sayfasini_yeniden_yukle'), onClick: onReloadPage,
    },
    onDisplayLock && {
      group: 'window', key: 'lock', testId: 'hub-lock', icon: <LockKeyhole />, short: t('hub.kilitle'), label: displayLocked ? t('window.ekran_kilitli') : t('window.ekran_serbest'), name: t('hub.ekrani_kilitle'),
      hint: displayLocked ? t('window.goruntu_boyutu_px_ve_dpi_sabit') : t('hub.ne_kilit'), on: displayLocked, onClick: onDisplayLock,
    },
    !isCrop && onSend && {
      group: 'app', key: 'send', testId: 'hub-send', icon: workspaceSent ? <Check className="text-status-active" /> : <Send />, short: t('hub.gonder'),
      label: workspaceSent ? t('window.workspace_e_gonderildi') : t('window.workspace_e_gonder'), hint: t('window.mevcut_durumu_paylas'), onClick: onSend,
    },
    onRestartApp && {
      group: 'app', key: 'restart', testId: 'hub-restart', icon: <RotateCw className={restartingApp ? 'animate-spin' : undefined} />, short: t('hub.yeniden'), busy: restartingApp,
      label: restartingApp ? t('window.yeniden_baslatiliyor') : t('common.uygulamayi_yeniden_baslat'),
      hint: restartingApp ? t('window.bu_birkac_saniye_surebilir') : t('window.takilan_ya_da_siyah_kalan_uygulamayi'), onClick: onRestartApp,
    },
  ].filter(Boolean);

  // Each shows what applies NOW; `hint` says, once it is open, what "Genele uy" / "Oto" comes to or why the choice has no effect.
  const settings = [
    !isCrop && onKeymap && {
      group: 'game', about: t('window.klavye_tuslarini_dokunmaya_esle'), key: 'keymap', testId: 'hub-keymap', name: t('window.tus_duzeni'), now: keymapCount === 0 ? t('hub.ekle') : onOff(keymapEnabled),
      hint: keymapCount === 0 ? null
        : keymapEnabled ? t('window.keymapcount_tus_tanimli', { keymapCount }) : t('window.tus_duzeni_kapali_keymapcount_tus', { keymapCount }),
      onPress: keymapCount === 0 || !onToggleKeymap ? onKeymap : undefined,
      value: keymapEnabled ? 'on' : 'off', onChange: () => onToggleKeymap?.(),
      options: [{ value: 'on', label: t('common.acik_2') }, { value: 'off', label: t('common.kapali_2') }],
      edit: onKeymap,
      onToggle: keymapCount > 0 ? onToggleKeymap : undefined,
      extra: { testId: 'hub-keymap-edit', icon: <Keyboard />, label: t('hub.duzenle'), onClick: onKeymap },
    },
    !isCrop && pad && {
      group: 'game', about: pad.hint || t('pad.ne'), key: 'pad', testId: 'hub-pad', name: t('pad.oyun_kolu'), now: pad.now, hint: pad.hint,
      value: pad.choice, onChange: pad.onChoice, options: pad.options,
      extra: { testId: 'hub-virtual-pad', icon: <Gamepad2 />, label: t('pad.sanal_kol'), on: pad.virtual, onClick: pad.onVirtual },
    },
    !isCrop && onFitMode && {
      group: 'picture', about: t('hub.ne_olcek'), key: 'fit', testId: 'hub-fit', name: t('window.olcek'), now: fitShortLabel(fitMode === 'auto' ? fitAuto : fitMode),
      hint: fitMode === 'auto' ? arrow(fitShortLabel(fitAuto)) : null, value: fitMode, onChange: onFitMode,
      options: FIT_ORDER.map((key) => ({ value: key, label: fitShortLabel(key) })),
    },
    !isCrop && onDynamicDp && {
      group: 'picture', about: t('hub.ne_dp'), key: 'dp', testId: 'hub-dynamic-dp', name: t('window.dinamik_dp'), now: dynamicDpLocked && !dynamicResolutionOff ? t('taskbar.kilitli') : onOff(dynamicDp && !dynamicResolutionOff),
      hint: dynamicResolutionOff ? t('settings.gercek_cozunurluk_kapali') : dynamicDpLocked ? t('taskbar.kilitli') : dynamicDpMode === 'follow' ? arrow(onOff(dynamicDp)) : null,
      value: dynamicDpMode, onChange: onDynamicDp,
      options: [
        { value: 'follow', label: t('window.genele_uy') },
        { value: 'on', label: t('common.acik_2') },
        { value: 'off', label: t('common.kapali_2'), disabled: !dynamicDpOffAvailable },
      ],
    },
    onHeaderMode && {
      group: 'picture', about: t('hub.ne_baslik'), key: 'header', testId: 'hub-header', name: t('window.baslik'), now: HEADER_MODE_LABELS[headerMode === 'follow' ? headerEffective : headerMode] ?? HEADER_MODE_LABELS.pinned,
      hint: headerMode === 'follow' ? arrow(HEADER_MODE_LABELS[headerEffective] ?? HEADER_MODE_LABELS.pinned) : null, value: headerMode, onChange: onHeaderMode,
      options: ['follow', 'pinned', 'hover'].map((mode) => ({ value: mode, label: HEADER_MODE_LABELS[mode] })),
    },
    !isCrop && onPrelanding && {
      group: 'phone', about: t('hub.ne_on_inis'), key: 'prelanding', testId: 'hub-prelanding', name: t('common.on_inis'), now: PRELANDING_LABELS[prelandingMode === 'follow' ? prelandingEffective : prelandingMode] ?? PRELANDING_LABELS.auto,
      hint: prelandingMode === 'follow' ? arrow(PRELANDING_LABELS[prelandingEffective] ?? PRELANDING_LABELS.auto) : null, value: prelandingMode, onChange: onPrelanding,
      options: ['follow', 'auto', 'on', 'off'].map((mode) => ({ value: mode, label: PRELANDING_LABELS[mode] })),
    },
  ].filter(Boolean);
  const open = settings.find((s) => s.key === openKey) || null;

  return (
    <motion.div
      ref={effectiveRef}
      initial={reduce ? { opacity: 0 } : { opacity: 0, y: -6, clipPath: CLOSED }}
      animate={reduce ? { opacity: 1 } : { opacity: 1, y: 0, clipPath: OPEN, transitionEnd: { clipPath: 'none' } }}
      exit={reduce ? { opacity: 0 } : { opacity: 0, y: -6, clipPath: [OPEN, CLOSED], transition: { duration: 0.16, ease: EASE.exit } }}
      transition={{ duration: 0.34, ease: EASE.enter, opacity: { duration: 0.12 } }}
      style={{ top: headerHeight + 4, maxHeight: `calc(100% - ${headerHeight + 8}px)`, width: layout.width }}
      className={cn('absolute right-2 z-[120] isolate flex max-w-[calc(100%-16px)] select-none flex-col overflow-y-auto overflow-x-hidden rounded-[22px] border border-border/70 text-popover-foreground shadow-window frost [scrollbar-width:none]', layout.tight ? 'p-1.5' : 'p-2.5')}
      role="dialog"
      aria-label={t('window.pencere_hub_i')}
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      {layout.band && <Band iconPkg={iconPkg} title={title} metrics={layout.width >= 240 ? metrics : null} open={open} />}
      {layout.mode !== 'compact' ? (
        React.createElement(layout.mode === 'list' ? Listed : Paired, { actions, settings, choiceSlots: layout.choiceSlots, settingSlots: layout.settingSlots, open, setOpen: setOpenKey, reduce })
      ) : (
      <div data-testid="hub-rows" className={cn(layout.side ? 'grid grid-cols-2 items-center' : 'flex flex-col', layout.tight ? 'gap-1' : 'gap-2')}>
        <Actions items={actions} slots={layout.actionSlots} names={layout.names} reduce={reduce} />
        {settings.length > 0 && <Settings items={settings} slots={layout.settingSlots} choiceSlots={layout.choiceSlots} open={open} setOpen={setOpenKey} reduce={reduce} />}
      </div>
      )}
    </motion.div>
  );
});

/** "1:05" while this window is being recorded, ticking; null otherwise. */
function useRecordingTime(winId) {
  const since = useRecordingStore((s) => (winId ? s.since[winId] : undefined));
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (!since) return undefined;
    setNow(Date.now());
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [since]);
  return since ? clock(now - since) : null;
}

/** Who this is: the window — or, while a setting is open, that setting and what it comes to. */
function Band({ iconPkg, title, metrics, open }) {
  return (
    <div data-testid="hub-band" className="mb-2 flex h-6 shrink-0 items-center gap-2 px-1">
      {(iconPkg || title) && <AppIcon pkg={iconPkg} displayName={title} size={22} />}
      <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold tracking-[-0.01em]">{open ? open.name : title || t('window.pencere_hub_i')}</span>
      {open
        ? open.hint && <span data-testid="hub-hint" className="min-w-0 shrink truncate text-[11px] text-muted-foreground">{open.hint}</span>
        : metrics && <span data-testid="hub-metrics" className="shrink-0 font-mono text-[11px] text-muted-foreground">{metrics}</span>}
    </div>
  );
}

const GROUP_NAMES = {
  capture: () => t('capture.baslik'),
  window: () => t('common.pencere'),
  picture: () => t('common.goruntu'),
  phone: () => t('window.telefona_aktarim'),
  game: () => t('hub.oyun'),
  app: () => t('common.uygulama'),
};

const HEADING = 'block truncate px-1.5 pb-1 text-[11px] font-semibold leading-[14px] text-muted-foreground';

const inGroup = (list, group) => list.filter((item) => item.group === group);
/** The groups of `names` that have anything in them. */
const filledGroups = (list, names) => names.map((group) => ({ group, items: inGroup(list, group) })).filter((g) => g.items.length);

/**
 * The form of a window with room: one thing after the other. An action says its whole name; as many as fit share a line, none is broken
 * over two. The picture settings share one line, name over value (what one is for: its tooltip, and the heading while it is open); a
 * setting that is alone in its group has the line to itself, with what it is for written on it.
 */
function Listed({ actions, settings, choiceSlots, settingSlots, open, setOpen, reduce }) {
  return (
    <div data-testid="hub-groups" data-form="list" className="flex flex-col gap-2.5">
      <GameGroup items={inGroup(settings, 'game')} open={open} setOpen={setOpen} choiceSlots={choiceSlots} reduce={reduce} />
      {filledGroups(actions, ['capture', 'window']).map((g) => <PillGroup key={g.group} {...g} />)}
      {filledGroups(settings, ['picture', 'phone']).map(({ group, items }) => {
        const mine = items.includes(open) ? open : null;
        const shared = items.length > 1;
        return (
          <section key={group} aria-label={GROUP_NAMES[group]()}>
            {shared && mine
              ? <span data-testid="hub-about" title={mine.about} className={cn(HEADING, 'text-foreground')}>{mine.about}</span>
              : <span className={HEADING}>{GROUP_NAMES[group]()}</span>}
            {shared
              ? <Settings items={items} slots={settingSlots} choiceSlots={choiceSlots} open={mine} setOpen={setOpen} reduce={reduce} />
              : (
                <div className="overflow-hidden rounded-2xl bg-muted p-0.5">
                  <SettingLine item={items[0]} open={Boolean(mine)} setOpen={setOpen} choiceSlots={choiceSlots} reduce={reduce} />
                </div>
              )}
          </section>
        );
      })}
      {filledGroups(actions, ['app']).map((g) => <PillGroup key={g.group} {...g} />)}
    </div>
  );
}

/** The key layout, on its own line at the top: a press opens the editor, the switch beside it turns the layout off without deleting it. The controller below. */
function GameGroup({ items, bare = false, open, setOpen, choiceSlots, reduce }) {
  const item = items.find((one) => one.key === 'keymap');
  const pad = items.find((one) => one.key === 'pad');
  if (!item) return null;
  return (
    <section aria-label={GROUP_NAMES.game()}>
      {!bare && <span className={HEADING}>{GROUP_NAMES.game()}</span>}
      <div className="flex h-10 items-center rounded-2xl bg-muted p-0.5">
        <button
          type="button"
          data-testid={item.testId}
          title={`${item.name} — ${item.about}`}
          className="flex h-9 min-w-0 flex-1 cursor-pointer items-center gap-2 rounded-[14px] pl-2.5 pr-2 text-left transition-colors hover:bg-accent"
          onPointerDown={stop}
          onClick={(e) => { stop(e); item.edit(); }}
        >
          <Gamepad2 className="size-4 shrink-0" />
          <span className="shrink-0 text-[12px] font-semibold">{item.name}</span>
          <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">{item.hint || item.about}</span>
          <span className="shrink-0 text-[11.5px] font-semibold">{item.onToggle ? t('hub.duzenle') : item.now}</span>
          <ChevronRight className="size-3.5 shrink-0 text-muted-foreground" />
        </button>
        {item.onToggle && (
          <span data-testid="hub-keymap-toggle" className="shrink-0 px-2" onPointerDown={stop}>
            <Switch checked={item.value === 'on'} label={item.name} size="md" onChange={(e) => { e?.stopPropagation?.(); item.onToggle(); }} />
          </span>
        )}
      </div>
      {pad && (
        <div className="mt-1 overflow-hidden rounded-2xl bg-muted p-0.5">
          <SettingLine item={pad} open={open === pad} setOpen={setOpen} choiceSlots={choiceSlots} reduce={reduce} />
        </div>
      )}
    </section>
  );
}

function PillGroup({ group, items, short = false }) {
  return (
    <section aria-label={GROUP_NAMES[group]()}>
      <span className={HEADING}>{GROUP_NAMES[group]()}</span>
      <div role="group" className="flex flex-wrap gap-1">
        {items.map(({ key, ...item }) => <Pill key={key} {...item} useShort={short} />)}
      </div>
    </section>
  );
}

/** Two groups on a line, each as wide as it has things in it: the form of a wide window that is not tall. */
function Paired({ actions, settings, choiceSlots, open, setOpen, reduce }) {
  const top = filledGroups(actions, ['capture', 'window']);
  const mid = filledGroups(settings, ['picture', 'phone']);
  const items = mid.flatMap((g) => g.items);
  const mine = items.includes(open) ? open : null;       // the controller's choices unfold on their own line
  const split = (line) => ({ gridTemplateColumns: line.map((g) => `minmax(0, ${g.items.length}fr)`).join(' ') });
  return (
    <div data-testid="hub-groups" data-form="wide" className="flex flex-col gap-2.5">
      <GameGroup items={inGroup(settings, 'game')} bare open={open} setOpen={setOpen} choiceSlots={choiceSlots} reduce={reduce} />
      <div className="grid gap-2" style={split(top)}>
        {top.map((g) => (
          <section key={g.group} aria-label={GROUP_NAMES[g.group]()} className="min-w-0">
            <span className={HEADING}>{GROUP_NAMES[g.group]()}</span>
            <div className="rounded-2xl border border-border/60 bg-card/60 py-1.5"><Actions items={g.items} slots={g.items.length} names reduce={reduce} /></div>
          </section>
        ))}
      </div>
      {items.length > 0 && (
        <section aria-label={mid.map((g) => GROUP_NAMES[g.group]()).join(', ')}>
          {/* The names of the groups; while a setting is open, what it is for. */}
          {mine
            ? <span data-testid="hub-about" title={mine.about} className={cn(HEADING, 'text-foreground')}>{mine.about}</span>
            : <div className="grid" style={split(mid)}>{mid.map((g) => <span key={g.group} className={HEADING.replace('truncate', 'whitespace-nowrap')}>{GROUP_NAMES[g.group]()}</span>)}</div>}
          <Settings items={items} slots={items.length} choiceSlots={choiceSlots} open={mine} setOpen={setOpen} reduce={reduce} divider={mid.length > 1 ? mid[0].items.length : 0} />
        </section>
      )}
      {filledGroups(actions, ['app']).map((g) => <PillGroup key={g.group} {...g} short={g.items.length > 2} />)}
    </div>
  );
}

/** An action that says its name. It takes the width its name needs (and a share of what is left), so the name is never broken or cut. */
function Pill({ testId, icon, short, name, label, hint, on, busy = false, danger = false, useShort = false, onClick }) {
  const toggle = on !== undefined;
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={busy}
      aria-busy={busy || undefined}
      aria-pressed={toggle ? on : undefined}
      aria-label={toggle ? `${label}: ${on ? t('common.acik') : t('common.kapali')}` : label}
      title={hint ? `${label} — ${hint}` : label}
      className={cn(
        'flex h-9 max-w-full grow cursor-pointer items-center justify-center gap-1.5 whitespace-nowrap rounded-full px-2.5 text-[11.5px] font-semibold transition-[background-color,color,transform] duration-150 active:scale-[0.98] disabled:cursor-progress disabled:opacity-60 [&_svg]:size-3.5 [&_svg]:shrink-0',
        danger ? 'bg-destructive text-destructive-foreground' : on ? 'bg-primary text-primary-foreground' : 'bg-muted hover:bg-accent hover:text-accent-foreground',
      )}
      onPointerDown={stop}
      onClick={(e) => { stop(e); onClick?.(e); }}
    >
      {toggle ? <Kick on={on}>{icon}</Kick> : icon}
      <span className="truncate tabular-nums">{useShort ? short : name || label}</span>
    </button>
  );
}

/** One setting on a line. Pressed, its value unfolds leftwards into the choices; the name stays, and pressing it folds them again. */
function SettingLine({ item, open, setOpen, choiceSlots, reduce }) {
  const press = () => {
    if (item.onPress) item.onPress();
    else setOpen(open ? null : item.key);
  };
  const cramped = item.options.length + 2 + (item.extra ? 3 : 0) > choiceSlots;      // no room beside the name: the choices go under it
  const folded = 'inset(0% 0% 0% 78% round 16px)';
  return (
    <div className={cn('flex min-h-9 items-center rounded-[14px] transition-colors', open ? 'flex-wrap bg-background/40' : 'hover:bg-accent')}>
      <button
        type="button"
        data-testid={item.testId}
        aria-label={`${item.name}: ${item.now}`}
        aria-expanded={item.onPress ? undefined : open}
        title={`${item.name} — ${item.about}`}
        className={cn('flex h-9 min-w-0 cursor-pointer items-center gap-2 pl-2.5 text-left', open ? 'shrink-0 pr-1.5' : 'flex-1 pr-2')}
        onPointerDown={stop}
        onClick={(e) => { stop(e); press(); }}
      >
        <span className="shrink-0 text-[12px] font-semibold">{item.name}</span>
        {!open && <span className="min-w-0 flex-1 truncate text-[11px] text-muted-foreground">{item.about}</span>}
        {!open && <span className="shrink-0 text-[11.5px] font-semibold">{item.now}</span>}
        <ChevronRight className={cn('size-3.5 shrink-0 text-muted-foreground transition-transform duration-200', open && 'rotate-180')} />
      </button>
      {open && (
        <motion.div
          data-testid={`${item.testId}-choices`}
          initial={reduce ? false : { opacity: 0.4, clipPath: folded }}
          animate={{ opacity: 1, clipPath: 'inset(0% 0% 0% 0% round 16px)' }}
          transition={{ duration: 0.3, ease: EASE.enter }}
          className={cn('flex min-w-0 items-center gap-1 pr-1', cramped ? 'w-full pb-1 pl-1' : 'flex-1')}
        >
          <Choices item={item} columns={cramped && item.options.length > 4 ? 3 : undefined} size={cramped ? 'md' : 'sm'} />
        </motion.div>
      )}
    </div>
  );
}

/** The values of an open setting, and what else can be done with it. */
function Choices({ item, columns, size }) {
  return (
    <>
      <SegmentedControl label={item.name} options={item.options} value={item.value} onChange={item.onChange} stopPropagation stretch size={size} columns={columns} className="min-w-0 flex-1 bg-transparent p-0" />
      {item.extra && (
        <button
          type="button"
          data-testid={item.extra.testId}
          aria-pressed={item.extra.on}
          className={cn('flex h-7 shrink-0 cursor-pointer items-center gap-1.5 rounded-full px-3 text-[11px] font-semibold transition-colors [&_svg]:size-3.5', item.extra.on ? 'bg-primary text-primary-foreground' : 'bg-background hover:bg-accent')}
          onPointerDown={stop}
          onClick={(e) => { stop(e); item.extra.onClick?.(e); }}
        >
          {item.extra.icon}{item.extra.label}
        </button>
      )}
    </>
  );
}

const stop = (e) => e.stopPropagation();
const wave = (index, reduce) => (reduce ? {} : {
  initial: { opacity: 0, y: 8, scale: 0.8 },
  animate: { opacity: 1, y: 0, scale: 1 },
  transition: { type: 'spring', stiffness: 520, damping: 30, delay: 0.05 + index * 0.022 },
});

/** One-click actions. More than fit: the last slot turns the row to the rest of them, in place. */
function Actions({ items, slots, names, reduce }) {
  const pages = pagesOf(items, slots);
  const [turned, setTurned] = useState(0);
  const page = turned % pages.length;
  const last = page === pages.length - 1;
  const shown = pages[page];
  const columns = pages.length > 1 ? slots : shown.length;
  return (
    <div role="group" data-testid="hub-actions" className="grid shrink-0" style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}>
      {shown.map(({ key, ...item }, index) => (
        <motion.div key={`${page}-${key}`} className="min-w-0" {...wave(index, reduce)}><Action {...item} names={names} /></motion.div>
      ))}
      {pages.length > 1 && (
        <motion.div key={`more-${page}`} className="min-w-0" style={{ gridColumn: slots }} {...wave(shown.length, reduce)}>
          <Action
            testId="hub-more"
            icon={last ? <ChevronLeft /> : <Ellipsis />}
            short={last ? t('window.geri') : t('common.diger')}
            label={last ? t('window.geri') : t('common.diger')}
            names={names}
            onClick={() => setTurned(page + 1)}
          />
        </motion.div>
      )}
    </div>
  );
}

/** `on` given: a switch (aria-pressed); not given: does its thing once. The name under the disc is short, the tooltip has it in full. */
function Action({ testId, icon, short, label, hint, on, busy = false, danger = false, names, onClick }) {
  const toggle = on !== undefined;
  return (
    <button
      type="button"
      data-testid={testId}
      disabled={busy}
      aria-busy={busy || undefined}
      aria-pressed={toggle ? on : undefined}
      aria-label={toggle ? `${label}: ${on ? t('common.acik') : t('common.kapali')}` : label}
      title={hint ? `${label} — ${hint}` : label}
      className="group flex w-full cursor-pointer flex-col items-center gap-0.5 transition-transform duration-150 active:scale-95 disabled:cursor-progress disabled:opacity-60"
      onPointerDown={stop}
      onClick={(e) => { stop(e); onClick?.(e); }}
    >
      <span
        className={cn(
          'grid size-9 place-items-center rounded-full transition-colors duration-150 [&_svg]:size-4',
          danger ? 'bg-destructive text-destructive-foreground'
            : on ? 'bg-primary text-primary-foreground'
              : 'bg-muted text-foreground/80 group-hover:bg-accent group-hover:text-accent-foreground',
        )}
      >
        {toggle ? <Kick on={on}>{icon}</Kick> : icon}
      </span>
      {names && <span className="w-full truncate text-center text-[11px] font-medium leading-[14px] text-muted-foreground tabular-nums">{short}</span>}
    </button>
  );
}

/**
 * The settings, each with its value of the moment. Pressing one unfolds it from where it stands over the whole row: its choices are
 * then in reach of the next click, and the row is no taller than it was (only a very narrow Hub puts many choices on two lines).
 */
function Settings({ items, slots, choiceSlots, open, setOpen, reduce, divider = 0 }) {
  const pages = pagesOf(items, slots);
  const [turned, setTurned] = useState(0);
  const page = turned % pages.length;
  const shown = pages[page];
  const columns = pages.length > 1 ? slots : shown.length;
  const [from, setFrom] = useState(0);                 // the column that was pressed: the choices open out of it and fold back into it
  const folded = `inset(0% ${100 - ((from + 1) / columns) * 100}% 0% ${(from / columns) * 100}% round 20px)`;
  const choiceColumns = open && open.options.length > choiceSlots ? Math.max(2, Math.ceil(open.options.length / 2)) : undefined;
  return (
    <div data-testid="hub-settings" className="relative shrink-0">
      <div
        role="group"
        inert={open ? '' : undefined}
        aria-hidden={open ? true : undefined}
        className={cn('grid h-10 rounded-[20px] bg-muted p-0.5 transition-opacity duration-150', open && 'opacity-0')}
        style={{ gridTemplateColumns: `repeat(${columns}, minmax(0, 1fr))` }}
      >
        {shown.map((item, index) => (
          <button
            key={item.key}
            type="button"
            data-testid={item.testId}
            aria-label={`${item.name}: ${item.now}`}
            aria-expanded={item.onPress ? undefined : open?.key === item.key}
            title={`${item.name} — ${item.about}`}
            className={cn(index > 0 && index === divider && 'before:absolute before:-left-px before:h-5 before:w-px before:bg-border', 'relative flex min-w-0 cursor-pointer flex-col items-center justify-center rounded-[18px] px-1 transition-colors hover:bg-accent')}
            onPointerDown={stop}
            onClick={(e) => {
              stop(e);
              if (item.onPress) { item.onPress(); return; }
              setFrom(index);
              setOpen(item.key);
            }}
          >
            <span className="w-full truncate text-center text-[11px] leading-3 text-muted-foreground">{item.name}</span>
            <span className="w-full truncate text-center text-[11px] font-semibold leading-[15px]">{item.now}</span>
          </button>
        ))}
        {pages.length > 1 && (
          <button
            type="button"
            data-testid="hub-settings-more"
            aria-label={t('common.diger')}
            className="grid cursor-pointer place-items-center rounded-[18px] text-muted-foreground transition-colors hover:bg-accent [&_svg]:size-4"
            style={{ gridColumn: slots }}
            onPointerDown={stop}
            onClick={(e) => { stop(e); setTurned(page + 1); }}
          >
            {page === pages.length - 1 ? <ChevronLeft /> : <Ellipsis />}
          </button>
        )}
      </div>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            key={open.key}
            data-testid={`${open.testId}-choices`}
            initial={reduce ? { opacity: 0 } : { opacity: 0.4, clipPath: folded }}
            animate={reduce ? { opacity: 1 } : { opacity: 1, clipPath: 'inset(0% 0% 0% 0% round 20px)' }}
            exit={reduce ? { opacity: 0 } : { opacity: 0, clipPath: folded, transition: { duration: 0.16, ease: EASE.exit } }}
            transition={{ duration: 0.3, ease: EASE.enter }}
            className={cn('flex min-h-10 items-center gap-1 rounded-[20px] bg-muted p-1', choiceColumns ? 'relative -mt-10' : 'absolute inset-0')}
          >
            <button
              type="button"
              data-testid="hub-fold"
              aria-label={t('window.geri')}
              className="grid size-7 shrink-0 cursor-pointer place-items-center rounded-full text-muted-foreground transition-colors hover:bg-accent hover:text-foreground [&_svg]:size-4"
              onPointerDown={stop}
              onClick={(e) => { stop(e); setOpen(null); }}
            >
              <ChevronLeft />
            </button>
            <Choices item={open} columns={choiceColumns} size={choiceSlots < 6 ? 'sm' : 'md'} />
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

export default HubPanel;

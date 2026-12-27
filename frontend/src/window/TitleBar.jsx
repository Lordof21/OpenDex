import { useShallow } from 'zustand/react/shallow';
import React, { useEffect, useState, useRef } from 'react';
import { AnimatePresence } from 'framer-motion';
import {
  ChevronLeft,
  Copy,
  Minus,
  Settings2,
  Smartphone,
  Square,
  X,
} from 'lucide-react';
import { useWindowStore } from './windowStore.js';
import { useSystemStore } from '../state/systemStore.js';
import { api } from '../lib/api.js';
import { useOsWindowController } from './titlebar/useOsWindowController.js';
import SnapLayoutMenu from './titlebar/SnapLayoutMenu.jsx';
import AudioButton from './titlebar/AudioButton.jsx';
import ReloadPageButton from './titlebar/ReloadPageButton.jsx';
import RecordButton from './titlebar/RecordButton.jsx';
import CopiedLinkButton from './titlebar/CopiedLinkButton.jsx';
import { isFrontendOnlyWindow } from './frontendOnly.js';
import { isMirrorPackage } from './mirrorPackage.js';
import HandoffMenu from './titlebar/HandoffMenu.jsx';
import { useLongPress } from '../ui/useLongPress.js';
import { WindowControl } from '../ui/IconButton.jsx';
import { WM_ACTIONS, withShortcut } from './wmShortcuts.js';
import { isFilesWindow } from './filesWindow.js';
import { isUpdatesWindow } from './updatesWindow.js';
import { iconPackageOf } from './workspacePackage.js';
import AppIcon from '../ui/AppIcon.jsx';
import { PcReturnIcon } from '../ui/icons/WindowIcons.jsx';
import { cn } from '../lib/utils.js';
import { t } from '../i18n/index.js';

// How much of the header fits (measured bar width, px). The buttons need ~32 px each (24 in a PiP's slim header) and the title wants room:
//   full     everything
//   medium   no "Reload page" (it is in the Hub too)
//   narrow   no audio either; "Send to phone" goes as well outside a PiP (a right-click on the header still offers it)
// Unmeasured (0) counts as full.
const HEADER_FULL_PX = { dex: 320, pip: 310 };
const HEADER_MEDIUM_PX = { dex: 260, pip: 250 };
export function headerDensity(width, isPip = false) {
  const kind = isPip ? 'pip' : 'dex';
  if (!(width > 0) || width >= HEADER_FULL_PX[kind]) return 'full';
  return width >= HEADER_MEDIUM_PX[kind] ? 'medium' : 'narrow';
}

export default function TitleBar({
  win,
  onDragStart,
  frameRef,
  pipWindow,
  setPipWindow,
  isPip = false,
  hubOpen = false,
  onToggleHub,
  hubButtonRef,
  // PiP only: lays the OS window out on a zone of the screen (windowModel.OS_SNAP_ZONES, or 'max'). Given → hovering "maximize" opens the
  // layout menu (both PiPs); absent → no menu.
  onSnap,
  // PiP only: told true while something hangs BELOW the header (the layout menu, the audio panel) — a floating header stays down then.
  onHoldChange,
}) {
  const {
    toggleMaximize,
    applySnapZone,
  } = useWindowStore(useShallow((s) => ({ toggleMaximize: s.toggleMaximize, applySnapZone: s.applySnapZone })));

  const {
    handleMinimize,
    handleMaximize,
    handleClose,
    handleHandoffToPhone,
  } = useOsWindowController({ win, pipWindow, setPipWindow });

  const barRef = useRef(null);
  const [barWidth, setBarWidth] = useState(0);
  useEffect(() => {
    const el = barRef.current;
    const RO = el?.ownerDocument?.defaultView?.ResizeObserver || (typeof ResizeObserver !== 'undefined' ? ResizeObserver : undefined);
    if (!el || !RO) return undefined;
    const observer = new RO(([entry]) => setBarWidth(Math.round(entry?.contentRect?.width || 0)));
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const density = headerDensity(barWidth, isPip);
  const [snapMenuOpen, setSnapMenuOpen] = useState(false);
  const [audioOpen, setAudioOpen] = useState(false);
  // A PiP whose header floats over the picture closes it when the cursor leaves the header strip; the layout menu and the audio panel
  // hang BELOW the strip, so the owner is told while either is open (it then keeps the header down). Told "no" again when this unmounts:
  // a header that was open when the window went full screen must not stay held by a menu that is no longer there.
  const hold = snapMenuOpen || audioOpen;
  useEffect(() => {
    onHoldChange?.(hold);
    return () => onHoldChange?.(false);
  }, [hold]);   // eslint-disable-line react-hooks/exhaustive-deps
  const snapMenuTimeoutRef = useRef(null);
  // "Telefona nasıl aktarılsın" menüsü: başlığa sağ tık → imlecin yanında; "Telefona aktar" düğmesine basılı tut → düğmenin altında.
  const [handoffMenuAnchor, setHandoffMenuAnchor] = useState(null);
  const closeHandoffMenu = React.useCallback(() => setHandoffMenuAnchor(null), []);

  const handleAndroidBack = async () => {
    try {
      const res = await api.post('/api/input/key', {
        // DeX-içi kırpma penceresinde Geri, kaynak Workspace görevine gider
        window_id: win.sourceTaskId || win.id,
        kind: 'keycode',
        key: 'back',
      });
      if (res?.at_root || res?.status === 'at_root') {
        useSystemStore
          .getState()
          .pushToast?.(
            t('window.baslangic_noktasindasiniz_kapatmak_2')
          );
      }
    } catch (err) {
      console.error('[TitleBar] Back injection failed:', err);
    }
  };

  const handleSnapPick = (zone) => {
    setSnapMenuOpen(false);
    if (onSnap) onSnap(zone);
    else applySnapZone(win.id, zone);
  };

  const handoffPress = useLongPress({
    onClick: () => handleHandoffToPhone(),
    onLongPress: (element) => setHandoffMenuAnchor(element),
  });

  const isMaximized = Boolean(win.maximized);
  // Uygulama telefondayken ("telefonda — geri al" kaplaması açık) aynı düğme GERİ ALIR: kendi ikonu, kendi adı; tıklama yeniden
  // aktarmaz (eskiden telefon ikonu değişmiyor ve ikinci tıklama aktarım komutunu bir daha gönderiyordu).
  const onPhone = Boolean(win.handoffToPhone);
  // Dosyalar penceresi bir telefon uygulaması değildir: Android Geri, pencere sesi ve "telefona aktar" anlamsızdır.
  const isFiles = isFilesWindow(win) || isUpdatesWindow(win);   // OpenDeX'in kendi araçları: telefon uygulaması değil
  // A real Android app + its own stream (not the Workspace container, Files/crop windows or the phone mirror): the only windows
  // that can have a web page to reload.
  // Nor is the phone's own screen something to hand over to the phone.
  const canMove = !isFiles && !isMirrorPackage(win.package);
  const hasAppSession = !win.isEcoWorkspace && !isFrontendOnlyWindow(win) && !isMirrorPackage(win.package);

  return (
    <>
    <div
      ref={barRef}
      style={{ touchAction: 'none', userSelect: 'none' }}
      // Başlığın görünür/gizli olduğuna WindowFrame karar verir (isHeaderHidden — tek karar fonksiyonu); gizliyse bu
      // çubuk zaten üst-şerit hover kabuğunun İÇİNDE render edilir. Burada ayrıca opacity oynatmak "başlık görünmez
      // ama 44 px yer kaplıyor" hatasını doğuruyordu.
      // Başlık DeX'te ve PiP'te aynı (36 px, 28 px düğmeler; Windows 11 32, Android masaüstü penceresi 40): görüntüye daha çok yer kalır. Boyutlar CSS'ten gelir; küçültme yalnız
      // başlığın kendi düğmelerinedir — içinde açılan menü ve ses penceresi (role=menuitem / role=dialog) kendi boyutunda kalır.
      className={cn(
        'relative z-30 flex shrink-0 items-center justify-between border-b border-frame-border bg-frame pl-3 pr-1.5 select-none cursor-default',
        'h-9 [&_button:not([role=menuitem]):not([role=dialog]_*)]:size-7 [&_svg:not([role=dialog]_*)]:size-4',
      )}
      // Kaplanmış / snap'li pencere de başlıktan taşınır (eski boyuta döner); mutlak tam ekran taşınmaz.
      // PiP'te (çerçevesiz işletim sistemi penceresi) sürüklemeyi PipApp'in onDragStart'ı işletim sistemine devreder.
      onPointerDown={win.fullscreen && !isPip ? undefined : onDragStart}
      onDoubleClick={isPip ? undefined : () => toggleMaximize(win.id)}
      onContextMenu={(event) => {
        if (event.defaultPrevented) return;   // düğmenin kendi sağ tık menüsü zaten açıldı
        event.preventDefault();
        if (isPip || !canMove) return;         // Dosyalar, telefonun kendi ekranı ve PiP telefona aktarılmaz; yine de tarayıcı menüsü çıkmasın
        setHandoffMenuAnchor({ x: event.clientX, y: event.clientY });
      }}
    >
      {/* LEFT: App Icon & Title */}
      <div className="flex min-w-0 items-center gap-2.5 pointer-events-none">
        {/* Pencerenin kendi uygulama ikonu (baş harf değil): VD → uygulamanın ikonu, Dosyalar/Telefon/Çalışma Alanı → özel ikon; ikon alınamazsa
            AppIcon kendi harf yedeğine düşer. */}
        <AppIcon pkg={iconPackageOf(win)} displayName={win.title} size={16} />
        <span className="truncate text-[11.5px] font-semibold tracking-[-0.01em] text-foreground/80" title={win.title || win.package}>
          {win.title || win.package || t('common.uygulama')}
        </span>
      </div>

      {/* RIGHT: Window Controls Bar */}
      <div className="flex items-center" aria-label={t('window.pencere_kontrolleri')}>
        {/* Back Button */}
        {!isFiles && (
          <WindowControl label={t('window.geri')} onClick={handleAndroidBack}>
            <ChevronLeft className="size-4" />
          </WindowControl>
        )}

        {/* Hub Settings Button */}
        <button
          ref={hubButtonRef}
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          className={cn(
            'grid size-8 place-items-center rounded-full text-frame-muted transition-colors duration-200 hover:bg-accent hover:text-accent-foreground cursor-pointer [&_svg]:transition-transform [&_svg]:duration-300',
            // Open: the gear is in ink and has turned (the panels' language: the chosen thing carries the ink).
            hubOpen && 'bg-primary text-primary-foreground hover:bg-primary hover:text-primary-foreground [&_svg]:rotate-90'
          )}
          onClick={(e) => {
            e.stopPropagation();
            onToggleHub?.();
          }}
          aria-label={t('window.pencere_hub_ayarlari')}
          aria-expanded={hubOpen}
          data-tooltip={t('window.pencere_hub_i')}
          data-tooltip-position="bottom"
        >
          <Settings2 className="size-4" />
        </button>

        {/* This window's own audio channel (Android 13+; hidden otherwise). A DeX crop window carries its source
            Workspace task's audio. */}
        {!isFiles && density !== 'narrow' && <AudioButton windowId={win.sourceTaskId || win.id} onOpenChange={setAudioOpen} />}

        {/* Chromium-based app: reload the foreground tab (appears only when the window really has a page; the Hub has it too). */}
        {density === 'full' && <ReloadPageButton windowId={win.id} enabled={hasAppSession} />}

        {/* A link copied on the phone in this window's app: "PC'de aç" for 30 seconds (the Hub's first tile carries it too). */}
        {!isFiles && <CopiedLinkButton windowId={win.id} density={density} enabled={hasAppSession} />}

        {/* Screenshot, area and video start from the Hub (Capture card) and the shortcuts; the header shows only a running
            recording — a red stop with the time — so it can always be ended without opening the Hub. */}
        {!isFiles && <RecordButton winId={win.id} title={win.title} idle={false} as={WindowControl} />}

        {/* Transfer to Phone (a narrow DeX header drops it: a right-click on the header still offers it). A quiet dot on
            the icon, once the prediction is known (handoff_manager.HandoffManager.predict_seamless_handoff): green =
            this window's app handles both bits a move can never pre-settle and will not restart; amber = it may. The
            tooltip carries the same information in words — the dot alone is never the only cue. */}
        {canMove && (density !== 'narrow' || isPip) && onPhone && (
          <WindowControl
            label={t('window.pc_ye_geri_al')}
            className="text-warning hover:text-warning"
            data-testid="titlebar-take-back"
            disabled={Boolean(win.movingToPhone)}
            onClick={() => useWindowStore.getState().reclaimWindow(win.sourceTaskId || win.id)}
          >
            <PcReturnIcon className="size-4" />
          </WindowControl>
        )}
        {canMove && (density !== 'narrow' || isPip) && !onPhone && (
          <WindowControl
            label={
              win.seamlessHandoff === true
                ? t('window.telefona_kesintisiz_gecer')
                : win.seamlessHandoff === false
                  ? t('window.telefona_yeniden_acilabilir')
                  : t('common.telefona_aktar')
            }
            aria-haspopup="menu"
            aria-expanded={Boolean(handoffMenuAnchor)}
            {...handoffPress}
          >
            <Smartphone className="size-4" />
            {win.seamlessHandoff != null && (
              <span
                className={cn(
                  'absolute right-0.5 top-0.5 size-1.5 rounded-full ring-1 ring-frame',
                  win.seamlessHandoff ? 'bg-status-active' : 'bg-warning',
                )}
                aria-hidden="true"
              />
            )}
          </WindowControl>
        )}

        {/* Separator */}
        <span className="mx-1 h-4 w-px bg-frame-border" aria-hidden="true" />

        {/* Minimize */}
        <WindowControl label={t('common.simge_durumuna_kucult')} tooltip={withShortcut(t('common.simge_durumuna_kucult'), WM_ACTIONS.minimizeWindow)} onClick={handleMinimize}>
          <Minus className="size-4" />
        </WindowControl>

        {/* Maximize with Snap Menu Flyout */}
        <div
          className="relative z-40"
          onPointerDown={(e) => e.stopPropagation()}
          onMouseEnter={() => {
            if (isPip && !onSnap) return; // PiP işletim sistemi penceresidir: uygulama içi yapıştırma anlamsız (onSnap: ekranın bölgelerine yerleştirir)
            if (snapMenuTimeoutRef.current) clearTimeout(snapMenuTimeoutRef.current);
            setSnapMenuOpen(true);
          }}
          onMouseLeave={() => {
            snapMenuTimeoutRef.current = setTimeout(() => setSnapMenuOpen(false), 250);
          }}
        >
          {/* The layout menu opens at once under this button: its own tooltip would sit on top of the menu. */}
          <WindowControl
            label={isMaximized ? t('window.onceki_boyut') : t('window.ekrani_kapla')}
            onClick={() => handleMaximize()}
            tooltip={!snapMenuOpen}
          >
            {isMaximized ? (
              <Copy className="size-3.5 -scale-x-100" />
            ) : (
              <Square className="size-3.5" />
            )}
          </WindowControl>

          <AnimatePresence>
            {snapMenuOpen && (
              <SnapLayoutMenu
                current={win.snapZone || (isMaximized ? 'max' : null)}
                onPick={handleSnapPick}
              />
            )}
          </AnimatePresence>
        </div>

        {/* Close Button (Destructive Hover) */}
        <WindowControl label={t('common.kapat')} tooltip={withShortcut(t('common.kapat'), WM_ACTIONS.closeWindow)} destructive onClick={handleClose}>
          <X className="size-4" />
        </WindowControl>
      </div>
    </div>
      {/* Menü başlığın KARDEŞİ: portal olsa da React olayları üst ağaçtan geçer; başlığın sürükleme/çift tık işleyicileri menüye basışı pencere sürüklemesi sanmasın. */}
      {handoffMenuAnchor && (
        <HandoffMenu
          anchor={handoffMenuAnchor}
          onClose={closeHandoffMenu}
          onPick={(windowing) => {
            closeHandoffMenu();
            handleHandoffToPhone(windowing);
          }}
        />
      )}
    </>
  );
}

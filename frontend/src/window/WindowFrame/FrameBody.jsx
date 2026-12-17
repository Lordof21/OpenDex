import { Suspense, lazy } from 'react';
import { createPortal } from 'react-dom';
import { motion } from 'framer-motion';
import TitleBar from '../TitleBar.jsx';
import VideoCanvas from '../VideoCanvas.jsx';
import WorkspaceCanvas from '../WorkspaceCanvas.jsx';
import WorkspaceCropCanvas from '../WorkspaceCropCanvas.jsx';
import { isCropWindow } from '../cropWindow.js';
import { isFilesWindow } from '../filesWindow.js';
import { isUpdatesWindow } from '../updatesWindow.js';
import { windowVariants } from '../../ui/motion.js';
import { t } from '../../i18n/index.js';
// Dosya yöneticisi ayrı parça olarak yüklenir: açılışta paketin boyutunu şişirmez, ilk Dosyalar penceresinde gelir.
const FilesApp = lazy(() => import('../../files/FilesApp.jsx'));
const UpdatesApp = lazy(() => import('../../updates/UpdatesApp.jsx'));

/** Pencere içeriği (TEK seçim noktası): paylaşımlı Workspace / DeX-içi kırpma penceresi / kendi araçlarımız / gerçek video akışı. */
function WindowContent({ win, isResizing, isHeaderOpen }) {
  if (win.isEcoWorkspace) return <WorkspaceCanvas win={win} />;
  if (isCropWindow(win)) return <WorkspaceCropCanvas win={win} />;
  if (isFilesWindow(win)) {
    return (
      <Suspense fallback={<div className="h-full w-full bg-background" />}>
        <FilesApp win={win} />
      </Suspense>
    );
  }
  if (isUpdatesWindow(win)) {
    return (
      <Suspense fallback={<div className="h-full w-full bg-background" />}>
        <UpdatesApp win={win} />
      </Suspense>
    );
  }
  return <VideoCanvas win={win} isHeaderOpen={isHeaderOpen} isResizing={isResizing} />;
}

/** What is inside the frame: the title bar (always, on hover, or in the PiP's own document) and the window's content. */
export default function FrameBody({
  win, isPip, pipWindow, setPipWindow, frameRef, onDragStart, hub, osWindowController, shouldAutoHideHeader, isResizing,
  isHeaderHovered, headerBoxRef, handleHeaderMouseEnter, handleHeaderMouseLeave,
}) {
  const hubOpen = hub.hubOpen;
  const renderCanvas = (isHeaderOpen) => <WindowContent win={win} isResizing={isResizing} isHeaderOpen={isHeaderOpen} />;
  return (
  <motion.div
    variants={windowVariants}
    initial="initial"
    animate="animate"
    exit="exit"
    className={`flex h-full w-full flex-col relative overflow-hidden ${
      isPip || win.fullscreen || win.maximized ? 'rounded-none' : 'rounded-[calc(var(--radius-window)-1px)]'
    }`}
  >
    {isPip && pipWindow?.document?.body ? (
      <>
        {createPortal(
          <div className="relative flex h-full w-full flex-col overflow-hidden bg-video-backdrop text-scrim-foreground">
            <TitleBar
              win={win}
              onDragStart={onDragStart}
              frameRef={frameRef}
              pipWindow={pipWindow}
              setPipWindow={setPipWindow}
              isPip={true}
              hubOpen={hubOpen}
              onToggleHub={hub.toggleHub}
              hubButtonRef={hub.hubButtonRef}
            />
            {renderCanvas(false)}
          </div>,
          pipWindow.document.body
        )}
        <div className="size-full flex flex-col items-center justify-center bg-card/85 p-6 text-center backdrop-blur-md select-none">
          <p className="text-sm font-semibold text-foreground">{t('window.pencere_ayri_ekranda_acik_pip')}</p>
          <p className="text-xs text-muted-foreground mt-1 max-w-[260px]">
            {t('window.goruntu_ayri_pencerede_akiyor')}
          </p>
          <button
            type="button"
            onClick={osWindowController.togglePip}
            className="mt-3 h-10 rounded-full bg-primary px-5 text-xs font-semibold text-primary-foreground shadow-sm hover:bg-primary/90 cursor-pointer"
          >
            {t('window.masaustune_geri_al')}
          </button>
        </div>
      </>
    ) : shouldAutoHideHeader ? (
      <div className="relative flex h-full w-full flex-col overflow-hidden">
        {/* Slide-down Header on Hover */}
        <div
          ref={headerBoxRef}
          className={`absolute top-0 left-0 right-0 z-[90] transition-all duration-240 ease-out bg-frame/95 backdrop-blur-2xl border-b border-frame-border shadow-2xl ${
            isHeaderHovered
              ? 'translate-y-0 opacity-100 pointer-events-auto'
              : '-translate-y-full opacity-0 pointer-events-none'
          }`}
          onMouseEnter={handleHeaderMouseEnter}
          onMouseLeave={handleHeaderMouseLeave}
        >
          <TitleBar
            win={win}
            onDragStart={onDragStart}
            frameRef={frameRef}
            pipWindow={pipWindow}
            setPipWindow={setPipWindow}
            isPip={isPip}
            hubOpen={hubOpen}
            onToggleHub={hub.toggleHub}
            hubButtonRef={hub.hubButtonRef}
          />
        </div>
        {renderCanvas(isHeaderHovered)}
      </div>
    ) : (
      <div className="relative flex h-full w-full flex-col overflow-hidden">
        <TitleBar
          win={win}
          onDragStart={onDragStart}
          frameRef={frameRef}
          pipWindow={pipWindow}
          setPipWindow={setPipWindow}
          isPip={isPip}
          hubOpen={hubOpen}
          onToggleHub={hub.toggleHub}
          hubButtonRef={hub.hubButtonRef}
        />
        {renderCanvas(false)}
      </div>
    )}
  </motion.div>
  );
}

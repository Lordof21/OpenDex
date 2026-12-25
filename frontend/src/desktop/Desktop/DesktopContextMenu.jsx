import React from 'react';
import {
  ChevronRight,
  FolderOpen,
  FolderPlus,
  Edit2,
  Grid2x2,
  Image as ImageIcon,
  LayoutGrid,
  MonitorCog,
  Moon,
  Plus,
  RotateCcw,
  Shuffle,
  Sun,
  Trash2,
  Play,
  RefreshCw,
  EyeOff,
  SlidersHorizontal,
  Smartphone,
  AppWindow,
} from 'lucide-react';

import { MenuItem, MenuLabel, MenuSeparator, MenuSurface } from '../../ui/Menu.jsx';
import { openOpenDexSettings } from '../../settings/SettingsPanel.jsx';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { isOwnTool } from '../../window/mirrorPackage.js';
import { SCALE_LABEL } from './layout.js';

/** The desktop's right-click menu (on an icon or on empty space) and its "view mode" flyout. */
export default function DesktopContextMenu({
  menu, submenu, menuRef, submenuRef, menuItem, closeMenu, toggleSubmenu, scale, setScale, phoneConnected, refreshing, refresh,
  iconSweep, handleRefreshAllIcons, handleForceReExtractIcon, handleLaunchItem, handleLaunchMirror, setSelected, pushToast,
  removeAppFromDesktop, startRename, setActiveFolder, setShowAddAppPicker, removeIcon, addIcon, resetToCuratedDefaults,
  wallpaper, setShowWallpaper, randomizeWallpaper, theme, toggleTheme, openSettings, setLaunchpadOpen, hiddenCount, setShowHiddenModal,
}) {
  return (
    <>
      {/* Main Desktop Context Menu */}
      {menu && (
        <MenuSurface
          ref={menuRef}
          aria-label={t('desktop.masaustu_menusu')}
          className="absolute z-40 w-[256px]"
          style={{ left: menu.x, top: menu.y }}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          {menuItem ? (
            <>
              <MenuLabel>{menuItem.name}</MenuLabel>
              <MenuItem
                icon={<Play className="size-3.5 text-primary" />}
                label={t('desktop.uygulamayi_ac')}
                onClick={() => {
                  handleLaunchItem(menuItem);
                  closeMenu();
                }}
              />
              <MenuItem
                icon={<LayoutGrid className="size-3.5" />}
                label={t('common.sec')}
                onClick={() => {
                  setSelected(menu.itemId);
                  closeMenu();
                }}
              />

              {menuItem.kind === 'app' && (
                <>
                  {/* A phone app's icon comes from the phone (only while it is connected); OpenDeX's own tools have no package to show. */}
                  {phoneConnected && !menuItem.app.isBuiltin && !isOwnTool(menuItem.app.package) && (
                    <MenuItem
                      icon={<RefreshCw className="size-3.5 text-muted-foreground" />}
                      label={t('desktop.ikonu_yeniden_cek_debug')}
                      onClick={() => {
                        handleForceReExtractIcon(menuItem.app);
                        closeMenu();
                      }}
                    />
                  )}
                  {!menuItem.app.isBuiltin && !isOwnTool(menuItem.app.package) && (
                    <MenuItem
                      icon={<AppWindow className="size-3.5 text-muted-foreground" />}
                      label={t('desktop.paket_bilgisi')}
                      onClick={() => {
                        pushToast(t('desktop.paket', { package: menuItem.app.package }));
                        closeMenu();
                      }}
                    />
                  )}
                  <MenuSeparator />
                  <MenuItem
                    icon={<EyeOff className="size-3.5" />}
                    label={t('desktop.masaustunden_kaldir')}
                    destructive
                    onClick={() => {
                      removeAppFromDesktop(menuItem.app);
                      closeMenu();
                    }}
                  />
                </>
              )}

              {menuItem.kind === 'custom' && (
                <>
                  <MenuItem
                    icon={<FolderOpen className="size-3.5 text-primary" />}
                    label={t('desktop.klasoru_ac')}
                    onClick={() => {
                      handleLaunchItem(menuItem);
                      closeMenu();
                    }}
                  />
                  <MenuItem
                    icon={<Edit2 className="size-3.5 text-muted-foreground" />}
                    label={t('desktop.yeniden_adlandir')}
                    hint="F2"
                    onClick={() => {
                      startRename(menu.itemId);
                      closeMenu();
                    }}
                  />
                  <MenuItem
                    icon={<FolderPlus className="size-3.5 text-muted-foreground" />}
                    label={t('desktop.uygulama_ekle_yonet')}
                    onClick={() => {
                      setActiveFolder(menuItem);
                      setShowAddAppPicker(true);
                      closeMenu();
                    }}
                  />
                  <MenuSeparator />
                  <MenuItem
                    icon={<Trash2 className="size-3.5" />}
                    label={t('common.sil')}
                    destructive
                    onClick={() => {
                      removeIcon(menu.itemId);
                      closeMenu();
                    }}
                  />
                </>
              )}
            </>
          ) : (
            <>
              <MenuItem
                icon={<Plus className="size-3.5 text-primary" />}
                label={t('desktop.yeni_klasor')}
                hint={t('desktop.uygulama_grubu')}
                onClick={() => {
                  addIcon(menu.cell);
                  closeMenu();
                }}
              />
              <MenuItem
                icon={<RotateCcw className="size-3.5" />}
                label={t('desktop.varsayilan_duzen_windows_dex')}
                hint={t('desktop.onemli_uygulamalar')}
                onClick={() => {
                  resetToCuratedDefaults();
                  closeMenu();
                }}
              />
              <MenuSeparator />
              <MenuItem
                icon={<Grid2x2 className="size-3.5" />}
                label={t('desktop.gorunum_modu')}
                hint={SCALE_LABEL[scale]}
                right={<ChevronRight className="size-3.5 text-muted-foreground" />}
                aria-haspopup="menu"
                aria-expanded={submenu?.type === 'scale'}
                onClick={toggleSubmenu('scale')}
              />
              <MenuItem
                icon={<RefreshCw className={cn('size-3.5', refreshing && 'animate-spin')} />}
                label={t('files.yenile')}
                hint="Ctrl+R"
                disabled={refreshing}
                onClick={() => {
                  refresh();
                  closeMenu();
                }}
              />
              {phoneConnected && (
                <MenuItem
                  icon={<RefreshCw className={cn('size-3.5 text-muted-foreground', iconSweep && 'animate-spin')} />}
                  label={t('desktop.tum_ikonlari_yeniden_cek')}
                  hint={iconSweep ? `${iconSweep.done}/${iconSweep.total}` : undefined}
                  disabled={Boolean(iconSweep)}
                  onClick={() => {
                    handleRefreshAllIcons();
                    closeMenu();
                  }}
                />
              )}
              <MenuSeparator />
              <MenuItem
                icon={<ImageIcon className="size-3.5" />}
                label={t('desktop.arka_plani_degistir')}
                hint={wallpaper.name}
                onClick={() => {
                  setShowWallpaper(true);
                  closeMenu();
                }}
              />
              <MenuItem
                icon={<Shuffle className="size-3.5" />}
                label={t('desktop.rastgele_arka_plan')}
                onClick={() => {
                  randomizeWallpaper();
                  closeMenu();
                }}
              />
              <MenuSeparator />
              <MenuItem
                icon={theme === 'dark' ? <Sun className="size-3.5 text-window-minimize" /> : <Moon className="size-3.5 text-app-mail" />}
                label={theme === 'dark' ? t('desktop.acik_tema') : t('desktop.koyu_tema')}
                onClick={() => {
                  toggleTheme();
                  closeMenu();
                }}
              />
              <MenuItem
                icon={<MonitorCog className="size-3.5" />}
                label={t('desktop.ekran_ayarlari')}
                onClick={() => {
                  openSettings();
                  openOpenDexSettings();
                  closeMenu();
                }}
              />
              <MenuSeparator />
              {phoneConnected && (
                <MenuItem
                  icon={<Smartphone className="size-3.5 text-primary" />}
                  label={t('common.telefon_ekranini_yansit')}
                  onClick={() => {
                    handleLaunchMirror();
                    closeMenu();
                  }}
                />
              )}
              <MenuItem
                icon={<LayoutGrid className="size-3.5" />}
                label={t('desktop.uygulama_cekmecesi')}
                onClick={() => {
                  setLaunchpadOpen(true);
                  closeMenu();
                }}
              />
              <MenuItem
                icon={<SlidersHorizontal className="size-3.5 text-muted-foreground" />}
                label={hiddenCount > 0 ? t('desktop.simgeleri_yonet_hiddencount', { hiddenCount }) : t('desktop.simgeleri_yonet_2')}
                onClick={() => {
                  setShowHiddenModal(true);
                  closeMenu();
                }}
              />
            </>
          )}
        </MenuSurface>
      )}

      {/* Flyout Submenu (Görünüm modu) */}
      {submenu && (
        <MenuSurface
          ref={submenuRef}
          aria-label={t('desktop.gorunum_modu')}
          className="absolute z-50 w-[184px]"
          style={{ left: submenu.left, top: submenu.top }}
          onClick={(event) => event.stopPropagation()}
          onContextMenu={(event) => event.preventDefault()}
        >
          {Object.keys(SCALE_LABEL).map((mode) => (
            <MenuItem
              key={mode}
              icon={<Grid2x2 className="size-3.5" />}
              label={SCALE_LABEL[mode]}
              active={scale === mode}
              onClick={() => {
                setScale(mode);
                closeMenu();
              }}
            />
          ))}
        </MenuSurface>
      )}
    </>
  );
}

import React from 'react';
import { Folder, Plus, Search, X } from 'lucide-react';

import AppIcon from '../../ui/AppIcon.jsx';
import Button from '../../ui/Button.jsx';
import { Dialog } from '../../ui/Dialog.jsx';
import { openApp } from '../../window/openApp.js';
import { appTitleFor } from '../appRegistry.js';
import { t } from '../../i18n/index.js';

/** The open folder: its name, its apps, and the picker that adds apps to it. */
export default function DesktopFolderDialog({
  activeFolder, setActiveFolder, renameFolder, showAddAppPicker, setShowAddAppPicker, folderAppSearch, setFolderAppSearch,
  apps, addAppToFolder, removeAppFromFolder,
}) {
  return (
    <Dialog open={Boolean(activeFolder)} onClose={() => setActiveFolder(null)} label={t('common.klasor')} className="max-w-lg overflow-hidden rounded-[24px]">
      {/* JSX çocukları Dialog kapalıyken de hesaplanır: activeFolder null iken .name okumasın */}
      {activeFolder && (
        <>
            {/* Folder Header */}
            <div className="flex items-center justify-between border-b border-border/70 px-5 py-3.5">
              <div className="flex items-center gap-3">
                <span className="grid size-10 place-items-center rounded-full bg-primary text-primary-foreground">
                  <Folder className="size-5" />
                </span>
                <div>
                  <input
                    type="text"
                    aria-label={t('desktop.klasor_adi')}
                    value={activeFolder.name}
                    onChange={(e) => {
                      const val = e.target.value;
                      setActiveFolder((prev) => ({ ...prev, name: val }));
                      renameFolder(activeFolder.id, val);
                    }}
                    className="text-base font-bold bg-transparent border-b border-transparent hover:border-border focus:border-primary outline-none px-0.5 max-w-[220px]"
                    placeholder={t('desktop.klasor_adi')}
                  />
                  <p className="text-[11px] text-muted-foreground">
                    {t('desktop.value_uygulama_iceriyor_basliga', { value: activeFolder.appIds?.length || 0 })}
                  </p>
                </div>
              </div>

              <div className="flex items-center gap-2">
                <Button
                  size="xs"
                  variant={showAddAppPicker ? 'secondary' : 'default'}
                  onClick={() => setShowAddAppPicker((v) => !v)}
                  startIcon={<Plus className="size-3.5" />}
                >
                  {showAddAppPicker ? t('desktop.listeyi_gizle') : t('desktop.uygulama_ekle_2')}
                </Button>
                <button
                  type="button"
                  onClick={() => setActiveFolder(null)}
                  className="grid size-8 place-items-center rounded-full text-muted-foreground hover:bg-accent hover:text-accent-foreground cursor-pointer"
                >
                  <X className="size-4" />
                </button>
              </div>
            </div>

            {/* Content */}
            <div className="p-5">
              {showAddAppPicker ? (
                <div className="space-y-3">
                  <div className="relative">
                    <Search className="absolute left-3.5 top-3.5 size-3.5 text-muted-foreground" />
                    <input
                      type="text"
                      aria-label={t('desktop.klasore_eklenecek_uygulama_ara')}
                      placeholder={t('desktop.klasore_eklenecek_uygulama_ara')}
                      value={folderAppSearch}
                      onChange={(e) => setFolderAppSearch(e.target.value)}
                      className="h-10 w-full rounded-full border border-border/70 bg-card pl-9 pr-3 text-xs shadow-xs focus:outline-none focus:ring-2 focus:ring-ring"
                    />
                  </div>
                  <div className="max-h-60 overflow-y-auto space-y-1.5 pr-1 dex-scroll">
                    {apps
                      .filter(
                        (a) =>
                          !activeFolder.appIds?.includes(a.package) &&
                          (a.display_name?.toLowerCase().includes(folderAppSearch.toLowerCase()) ||
                            a.package?.toLowerCase().includes(folderAppSearch.toLowerCase()))
                      )
                      .map((app) => (
                        <div
                          key={app.package}
                          className="flex items-center justify-between rounded-2xl border border-border/70 bg-card p-2 shadow-xs hover:bg-accent/40"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <AppIcon pkg={app.package} displayName={app.display_name} size={30} />
                            <span className="truncate text-xs font-medium">{app.display_name}</span>
                          </div>
                          <Button
                            size="xs"
                            variant="secondary"
                            onClick={() => addAppToFolder(activeFolder.id, app.package)}
                            startIcon={<Plus className="size-3" />}
                          >
                            {t('desktop.ekle')}
                          </Button>
                        </div>
                      ))}
                  </div>
                </div>
              ) : (
                <>
                  {activeFolder.appIds && activeFolder.appIds.length > 0 ? (
                    <div className="grid grid-cols-4 sm:grid-cols-5 gap-3 max-h-72 overflow-y-auto dex-scroll p-1">
                      {activeFolder.appIds.map((pkg) => {
                        const app = apps.find((a) => a.package === pkg) || {
                          package: pkg,
                          display_name: appTitleFor(pkg),
                        };
                        return (
                          <div
                            key={pkg}
                            className="group/folderapp relative flex flex-col items-center justify-center p-2 rounded-xl hover:bg-accent/50 transition-colors cursor-pointer"
                            onClick={() => {
                              openApp(app);
                              setActiveFolder(null);
                            }}
                          >
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                removeAppFromFolder(activeFolder.id, pkg);
                              }}
                              title={t('desktop.klasorden_cikar')}
                              className="absolute top-0.5 right-0.5 size-5 rounded-full bg-destructive/15 text-destructive hover:bg-destructive hover:text-destructive-foreground opacity-0 group-hover/folderapp:opacity-100 transition-opacity grid place-items-center cursor-pointer"
                            >
                              <X className="size-3" />
                            </button>
                            <div className="size-11 flex items-center justify-center">
                              <AppIcon pkg={app.package} displayName={app.display_name} size={40} />
                            </div>
                            <span className="mt-1 text-[11px] font-medium text-center truncate max-w-[72px]">
                              {app.display_name}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="py-8 text-center">
                      <Folder className="mx-auto size-12 text-muted-foreground/40 mb-2" strokeWidth={1.5} />
                      <p className="text-sm font-semibold text-foreground">{t('desktop.bu_klasor_henuz_bos')}</p>
                      <p className="text-xs text-muted-foreground mt-1 max-w-xs mx-auto">
                        {t('desktop.android_uygulamalarinizi_buraya')}
                      </p>
                      <Button
                        size="sm"
                        variant="secondary"
                        className="mt-4"
                        onClick={() => setShowAddAppPicker(true)}
                        startIcon={<Plus className="size-3.5 text-primary" />}
                      >
                        {t('desktop.uygulama_ekle')}
                      </Button>
                    </div>
                  )}
                </>
              )}
            </div>
        </>
      )}
    </Dialog>
  );
}

import React, { useState } from 'react';

import { t } from '../../i18n/index.js';

/** Folder editing: the inline rename on the desktop and the open folder's dialog state. */
export function useDesktopFolders({ resolve, setCustom, pushToast }) {
  // Rename & Folder Modal state
  const [editingId, setEditingId] = useState(null);
  const [editingName, setEditingName] = useState('');
  const [activeFolder, setActiveFolder] = useState(null);
  const [showAddAppPicker, setShowAddAppPicker] = useState(false);
  const [folderAppSearch, setFolderAppSearch] = useState('');

  const startRename = (id) => {
    const entry = resolve(id);
    if (!entry) return;
    setEditingId(id);
    setEditingName(entry.name);
  };

  const handleSaveRename = (id) => {
    if (!editingId || editingId !== id) return;
    const trimmed = editingName.trim();
    if (trimmed) {
      setCustom((current) =>
        current.map((item) => (item.id === id ? { ...item, name: trimmed } : item))
      );
      pushToast(t('desktop.klasor_adi_guncellendi_trimmed', { trimmed }));
    }
    setEditingId(null);
  };

  const renameFolder = (id, newName) => {
    const trimmed = newName.trim();
    if (!trimmed) return;
    setCustom((current) =>
      current.map((item) => (item.id === id ? { ...item, name: trimmed } : item))
    );
  };

  const addAppToFolder = (folderId, pkg) => {
    setCustom((current) =>
      current.map((item) => {
        if (item.id !== folderId) return item;
        const appIds = item.appIds || [];
        if (appIds.includes(pkg)) return item;
        return { ...item, appIds: [...appIds, pkg] };
      })
    );
    setActiveFolder((current) =>
      current && current.id === folderId
        ? { ...current, appIds: [...(current.appIds || []), pkg] }
        : current
    );
    pushToast(t('desktop.uygulama_klasore_eklendi'));
  };

  const removeAppFromFolder = (folderId, pkg) => {
    setCustom((current) =>
      current.map((item) => {
        if (item.id !== folderId) return item;
        const appIds = (item.appIds || []).filter((p) => p !== pkg);
        return { ...item, appIds };
      })
    );
    setActiveFolder((current) =>
      current && current.id === folderId
        ? { ...current, appIds: (current.appIds || []).filter((p) => p !== pkg) }
        : current
    );
    pushToast(t('desktop.uygulama_klasorden_cikarildi'));
  };

  return {
    editingId, setEditingId, editingName, setEditingName, activeFolder, setActiveFolder, showAddAppPicker, setShowAddAppPicker,
    folderAppSearch, setFolderAppSearch, startRename, handleSaveRename, renameFolder, addAppToFolder, removeAppFromFolder,
  };
}

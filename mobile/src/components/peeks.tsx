import Hand from 'lucide-react-native/icons/hand';
import Monitor from 'lucide-react-native/icons/monitor';
import Sliders from 'lucide-react-native/icons/sliders-horizontal';
import { useCallback, useEffect } from 'react';
import { StyleSheet, View } from 'react-native';
import { request, send } from '../bridge';
import { t } from '../i18n';
import { canControl, useLink } from '../state/link';
import { useFiles } from '../state/files';
import { usePcStore } from '../state/pc';
import { setTab, useTab, type Tab } from '../state/tab';
import { showView } from '../state/view';
import { useTheme } from '../theme';
import type { Icon } from '../ui/Button';
import { AppIcon } from './AppIcon';
import { MOST_ITEMS, type PeekItem } from './TabPeek';

type SheetName = 'settings' | 'gestures';

/** What a held tab offers, the likeliest first; null for a tab with nothing behind it. */
export function usePeeks(openSheet: (name: SheetName) => void): (tab: Tab) => readonly PeekItem[] | null {
  const isThere = useLink(canControl);
  const isRunning = useLink((link) => link.state?.opendex === 'running');
  const windows = usePcStore((pc) => pc.windows);
  const devret = usePcStore((pc) => pc.devret);
  const files = useFiles((all) => all.items);
  const isNear = useTab(({ tab, isBarOpen }) => isBarOpen || tab !== 'pad');
  useEffect(() => {
    if (!isNear || !isThere) return;
    if (usePcStore.getState().devret === null) send({ t: 'devret.list' });
  }, [isNear, isThere]);

  return useCallback((tab) => {
    if (tab === 'pad') {
      return [
        { key: 'settings', title: t('sheet.settings'), lead: <Lead icon={Sliders} />, onPress: () => openSheet('settings') },
        { key: 'gestures', title: t('sheet.gestures'), lead: <Lead icon={Hand} />, onPress: () => openSheet('gestures') },
      ];
    }
    if (tab === 'pc') {
      if (!isThere || !windows) return null;
      return windows.slice(0, MOST_ITEMS).map((window) => {
        const isScreen = window.id === 'screen';
        return {
          key: window.id, title: isScreen ? t('pc.screen') : window.title, under: isScreen ? undefined : window.app,
          lead: isScreen ? <Lead icon={Monitor} /> : <AppIcon slot={`icon:${window.id}`} name={window.app} />,
          onPress: () => {
            setTab('pc');
            showView(window, null);
          },
        };
      });
    }
    // What cannot be moved now is seen on the screen itself, which says why.
    const apps = isThere && isRunning && devret?.phone === 'this' ? devret.items.filter((app) => !app.locked) : [];
    const items: PeekItem[] = apps.map((app) => ({
      key: app.id, title: app.name, under: t(app.where === 'pc' ? 'devret.to_phone' : 'devret.to_pc'),
      lead: <AppIcon slot={app.icon} name={app.name} />,
      onPress: () => {
        setTab('devret');
        // The list there shows how it went: the row is in the other half, or still in the same one.
        request({ t: 'devret.move', id: app.id, to: app.where === 'pc' ? 'phone' : 'pc' }).catch(() => undefined);
      },
    }));
    for (const { id, name, kind, state } of files) {
      if (isThere && state === 'DONE' && kind === 'file') {
        items.push({
          key: `file:${id}`, title: name, under: t('files.title'), lead: <Lead icon={Monitor} />,
          onPress: () => {
            setTab('devret');
            request({ t: 'file.show', file: id }).catch(() => undefined);
          },
        });
      }
    }
    return items.length > 0 ? items.slice(0, MOST_ITEMS) : null;
  }, [isThere, isRunning, windows, devret, files, openSheet]);
}

function Lead({ icon: Sign }: { icon: Icon }) {
  const theme = useTheme();
  return <View style={styles.lead}><Sign size={20} color={theme.muted} /></View>;
}

const styles = StyleSheet.create({ lead: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' } });

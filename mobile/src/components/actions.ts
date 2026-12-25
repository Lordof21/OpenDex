import { useEffect, useState } from 'react';
import { openSettings, request, usePc, wake } from '../bridge';
import { t } from '../i18n';
import { reasonText, type ActionName } from '../lib/statusModel';
import { reasonOf } from '../protocol';
import { useLink } from '../state/link';
import { shortcutTold } from '../state/tips';

const SAID_MS = 6_000;

export type Moves = {
  /** The sheet with the longer explanation. */
  onExplain: () => void;
  onPair: () => void;
};

/** Does what the status offers, and returns a sentence when that is not visible by itself. */
async function runAction(name: ActionName, { onExplain, onPair }: Moves): Promise<string | null> {
  switch (name) {
    case 'pair':
      onPair();
      return null;
    case 'explain':
      onExplain();
      return null;
    case 'network':
      openSettings('network');
      return null;
    case 'phone_settings':
      shortcutTold();
      openSettings('general');
      return null;
    case 'retry': {
      const { pc } = useLink.getState();
      if (pc) usePc(pc.id);
      return null;
    }
    case 'wake':
      await wake();
      return t('status.wake_sent');
    case 'update':
      await request({ t: 'update.ask' });
      return t('status.update_asked');
  }
}

/** For the pill and the sheet: the button is busy meanwhile, and what came of it can be read for a moment. */
export function useAction(moves: Moves) {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  useEffect(() => {
    if (said === null) return undefined;
    const timer = setTimeout(() => setSaid(null), SAID_MS);
    return () => clearTimeout(timer);
  }, [said]);

  const run = async (name: ActionName) => {
    setBusy(true);
    try {
      setSaid(await runAction(name, moves));
    } catch (error) {
      setSaid(reasonText(reasonOf(error)));
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, said };
}

import { useEffect, useState } from 'react';
import { openSettings, request, usePc, wake } from '../bridge';
import { t } from '../i18n';
import { reasonText, type ActionName } from '../lib/statusModel';
import { reasonOf, type Reason } from '../protocol';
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
      if (pc) usePc(pc.id);   // eslint-disable-line react-hooks/rules-of-hooks -- a call to the bridge, no hook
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

/** Behind a button that is busy for as long as it takes, and what came of it can be read for a moment. */
export function useWork() {
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<string | null>(null);

  useEffect(() => {
    if (said === null) return undefined;
    const timer = setTimeout(() => setSaid(null), SAID_MS);
    return () => clearTimeout(timer);
  }, [said]);

  /** `work` may return a sentence. Resolves with null, or with why it has not worked. */
  const run = async (work: () => Promise<string | null | void>): Promise<Reason | null> => {
    setBusy(true);
    setSaid(null);
    try {
      setSaid((await work()) ?? null);
      return null;
    } catch (error) {
      const reason = reasonOf(error);
      setSaid(reasonText(reason));
      return reason;
    } finally {
      setBusy(false);
    }
  };
  return { run, busy, said, fail: (reason: Reason) => setSaid(reasonText(reason)) };
}

/** For the pill and the sheet. */
export function useAction(moves: Moves) {
  const { run, ...rest } = useWork();
  return { run: (name: ActionName) => run(() => runAction(name, moves)), ...rest };
}

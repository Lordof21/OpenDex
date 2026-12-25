import { request } from '../bridge';
import { useWork } from '../components/actions';
import { t } from '../i18n';
import type { PcWindow } from '../protocol';
import { useLink } from '../state/link';
import { pickedWindow, pickWindow, usePcStore } from '../state/pc';
import { Button } from '../ui/Button';
import { Sheet } from '../ui/Sheet';
import { Txt } from '../ui/Txt';

const close = () => pickWindow(null);

/** What can be done with a window of the PC besides looking at it. */
export function WindowSheet() {
  const window = usePcStore(pickedWindow);
  return (
    <Sheet open={window !== null} onClose={close} title={window?.app ?? ''}>
      {window && <Moves window={window} />}
    </Sheet>
  );
}

function Moves({ window: { id, title, context } }: { window: PcWindow }) {
  const canMove = useLink(({ state }) => state?.opendex === 'running');
  const { run, busy, said } = useWork();
  const act = async (work: () => Promise<void>) => {
    if (await run(work) === null) close();
  };
  return (
    <>
      <Txt tone="muted" numberOfLines={2}>{title}</Txt>
      {said && <Txt role="second" tone="muted" accessibilityLiveRegion="polite">{said}</Txt>}
      {context === 'opendex' && (
        <Button label={t('devret.to_phone')} busy={busy} disabled={!canMove}
          onPress={() => act(() => request({ t: 'devret.move', id, to: 'phone' }))} />
      )}
      <Button kind="destructive" label={t('pc.close')} busy={busy}
        onPress={() => act(() => request({ t: 'win.close', id }))} />
    </>
  );
}

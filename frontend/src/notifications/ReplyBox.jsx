// Answering a message notification on its card: "Yanıtla", and what it opens. The same on the heads-up card and in the
// notification center. The text lives in the store (state/replyDrafts.js), so it goes with the notification from one to the other.
import React, { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { ArrowUp, Check, CircleHelp, X } from 'lucide-react';
import Button from '../ui/Button.jsx';
import { replyGate } from '../devices/companionModel.js';
import { useCompanionStore } from '../devices/companionStore.js';
import { isImeKey } from '../lib/ime.js';
import { cn } from '../lib/utils.js';
import { LONGEST_REPLY } from '../state/replyDrafts.js';
import { useNotificationStore } from '../state/notificationStore.js';
import { t } from '../i18n/index.js';

const LINE_PX = 18;
const MOST_LINES = 4;
const COUNT_FROM = 200;          // characters left from which on they are counted
const RESULTS = new Set(['SENT', 'HANDED', 'UNKNOWN']);
/** What the phone just refused shows that OpenDeX's picture of its app is out of date. */
const OUTDATED = new Set(['reply_off', 'not_installed']);

/** Something seems to be missing on the phone: it is asked once more first, so that nobody is sent there for what is long given. */
async function openField(item) {
  if (replyGate(useCompanionStore.getState().status) === 'need_access') await useCompanionStore.getState().load();
  useNotificationStore.getState().openReply(item);
}

const stop = (event) => event.stopPropagation();

export default function Reply({ model, privacy, onOpen, className }) {
  const gate = useCompanionStore((s) => replyGate(s.status));
  const draft = useNotificationStore((s) => s.drafts[model.id]);
  // A text that was begun is not taken away when the app is removed meanwhile: the phone's answer then says why it cannot go.
  const shown = model.canReply && !privacy && (gate !== 'none' || Boolean(draft?.open));
  const root = useRef(null);

  // The card around this is dragged by framer-motion, which listens on the element itself, before React hears of the press.
  useEffect(() => {
    const el = root.current;
    el?.addEventListener('pointerdown', stop);
    return () => el?.removeEventListener('pointerdown', stop);
  }, [shown]);

  useEffect(() => {
    if (OUTDATED.has(draft?.code)) useCompanionStore.getState().load();
  }, [draft?.code]);

  if (!shown) return null;
  let content;
  if (!draft?.open) {
    content = (
      <Button size="2xs" variant="secondary" onClick={() => openField(model.raw)}>{t('reply.reply')}</Button>
    );
  } else if (RESULTS.has(draft.state)) {
    content = <Result model={model} draft={draft} onOpen={onOpen} />;
  } else if (gate !== 'ok' && gate !== 'none') {
    content = <ReplyGate gate={gate} />;
  } else {
    content = <ReplyBox model={model} draft={draft} />;
  }
  return <div ref={root} className={cn('mt-1.5 cursor-default', className)} onClick={stop} onKeyDown={stop}>{content}</div>;
}

function ReplyBox({ model, draft }) {
  const { writeReply, sendReply, closeReply, openReply } = useNotificationStore.getState();
  const field = useRef(null);
  const { id } = model;
  const { text, problem } = draft;
  const sending = draft.state === 'SENDING';
  const moved = !sending && draft.conversation !== model.conversation;
  const ready = !sending && !moved && text.trim() !== '';
  const left = LONGEST_REPLY - text.length;

  useEffect(() => { field.current.focus({ preventScroll: true }); }, []);
  useLayoutEffect(() => {
    const { style } = field.current;
    style.height = '0px';
    style.height = `${Math.min(Math.max(field.current.scrollHeight, LINE_PX), MOST_LINES * LINE_PX)}px`;
  }, [text]);

  const onKeyDown = (event) => {
    if (isImeKey(event)) return;
    if (event.key === 'Enter' && !event.shiftKey) {
      event.preventDefault();
      if (ready) sendReply(id);
    } else if (event.key === 'Escape') {
      closeReply(id);
    }
  };

  return (
    <>
      <div className="flex items-end gap-1 rounded-2xl border border-border/70 bg-background py-1 pl-3 pr-1 focus-within:ring-2 focus-within:ring-ring">
        <textarea
          ref={field}
          rows={1}
          value={text}
          maxLength={LONGEST_REPLY}
          readOnly={sending}
          onChange={(event) => writeReply(id, event.target.value)}
          onKeyDown={onKeyDown}
          placeholder={model.replyHint || t('reply.write')}
          aria-label={t('reply.write_to', { name: model.title || model.appName })}
          className="my-[3px] min-w-0 flex-1 select-text resize-none bg-transparent text-[13px] leading-[18px] text-foreground outline-none placeholder:text-muted-foreground"
        />
        <Close id={id} />
        <Button
          size="icon-2xs"
          startIcon={<ArrowUp className="size-3.5" strokeWidth={2.4} />}
          disabled={!ready}
          loading={sending}
          onClick={() => sendReply(id)}
          aria-label={sending ? t('reply.sending') : t('reply.send')}
        />
      </div>
      <div aria-live="polite" className="empty:hidden">
        {moved && (
          <Line text={t('reply.moved')}>
            <Button size="2xs" variant="outline" onClick={() => openReply(model.raw)}>{t('reply.write_here')}</Button>
          </Line>
        )}
        {problem && !moved && (
          <Line text={problem}>
            <Button size="2xs" variant="outline" onClick={() => sendReply(id)}>{t('reply.again')}</Button>
          </Line>
        )}
        {left <= COUNT_FROM && <Line text={t('reply.left', { count: left })} />}
      </div>
      {!text && !moved && model.replyChoices.length > 0 && (
        <div className="mt-1.5 flex flex-wrap gap-1">
          {model.replyChoices.map((choice) => (
            <Button key={choice} size="2xs" variant="outline" className="max-w-full" onClick={() => sendReply(id, choice)}>
              <span className="truncate">{choice}</span>
            </Button>
          ))}
        </div>
      )}
    </>
  );
}

function Line({ text, children }) {
  return (
    <p className="mt-1.5 flex items-center gap-2 text-[11.5px] leading-4 text-muted-foreground">
      <span className="min-w-0 flex-1">{text}</span>
      {children}
    </p>
  );
}

function Close({ id }) {
  return (
    <Button size="icon-2xs" variant="ghost" aria-label={t('reply.close')} onClick={() => useNotificationStore.getState().closeReply(id)}>
      <X className="size-3.5" />
    </Button>
  );
}

function Result({ model, draft, onOpen }) {
  const Icon = draft.state === 'UNKNOWN' ? CircleHelp : Check;
  const words = {
    SENT: () => t('reply.sent'),
    HANDED: () => t('reply.handed', { app: model.appName }),
    UNKNOWN: () => t('reply.unknown'),
  }[draft.state]();
  const openChat = () => {
    useNotificationStore.getState().closeReply(model.id);
    onOpen?.(model);
  };
  return (
    <div role="status" className="flex items-start gap-1.5 text-[12px] leading-4 text-muted-foreground">
      <Icon className="mt-px size-3.5 shrink-0" aria-hidden="true" />
      <p className="min-w-0 flex-1">
        <span className="font-semibold text-foreground">{words}</span>
        <span className="mt-0.5 line-clamp-2 whitespace-pre-line">{draft.text}</span>
      </p>
      {draft.state !== 'SENT' && <Button size="2xs" variant="outline" onClick={openChat}>{t('reply.open_chat')}</Button>}
      <Close id={model.id} />
    </div>
  );
}

/** Takes the field's place while something is missing; once it is there, the field is, too. */
function ReplyGate({ gate }) {
  const { show, allowReplies } = useCompanionStore.getState();
  const [busy, setBusy] = useState(false);
  if (gate !== 'need_access') {
    return <Button size="sm" onClick={show}>{t('reply.need_update')}</Button>;
  }
  const allow = async () => {
    setBusy(true);
    await allowReplies(true);
    setBusy(false);
  };
  return (
    <>
      <Button size="sm" loading={busy} onClick={allow}>{t('reply.need_access')}</Button>
      <p className="mt-1.5 text-[11.5px] leading-4 text-muted-foreground">{t('reply.need_access_body')}</p>
    </>
  );
}

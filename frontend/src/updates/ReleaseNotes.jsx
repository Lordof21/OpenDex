// Sürüm notları: GitHub'ın Markdown'ı (markdownLite.js) → React. HTML üretilmez; köprüler yalnız https ve kullanıcının tarayıcısında açılır.
// Her sürüm açılır bir kart (tepsi panelinin dili): başlıkta sürüm mürekkep hapta; açılınca gövdenin yüksekliği akar.
import React, { useId, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import { ChevronDown } from 'lucide-react';
import { Chip, SETTINGS_CARD } from '../settings/controls.jsx';
import { cn } from '../lib/utils.js';
import { openExternal } from '../lib/openExternal.js';
import { noteSections } from './markdownLite.js';
import { formatDate, releaseBadges } from './updatesModel.js';
import { t } from '../i18n/index.js';

function Inline({ parts }) {
  return parts.map((part, i) => {
    if (part.type === 'bold') return <strong key={i} className="font-semibold text-foreground">{part.text}</strong>;
    if (part.type === 'code') return <code key={i} className="rounded-xl bg-muted px-1 py-px font-mono text-[10.5px] text-foreground/90">{part.text}</code>;
    if (part.type === 'link') {
      return (
        <a
          key={i}
          href={part.href}
          onClick={(event) => { event.preventDefault(); openExternal(part.href); }}
          className="text-primary underline-offset-2 hover:underline"
        >
          {part.text}
        </a>
      );
    }
    return <React.Fragment key={i}>{part.text}</React.Fragment>;
  });
}

function Blocks({ blocks }) {
  return blocks.map((block, i) => {
    if (block.type === 'ul') {
      return (
        <ul key={i} className="my-1 list-disc space-y-1.5 pl-4 marker:text-muted-foreground/60">
          {block.items.map((item, j) => <li key={j} className="pl-0.5"><Inline parts={item} /></li>)}
        </ul>
      );
    }
    if (block.type === 'code') {
      return <pre key={i} className="my-1 overflow-x-auto rounded-xl bg-muted px-2.5 py-2 font-mono text-[10.5px] leading-[15px] text-foreground/85">{block.text}</pre>;
    }
    return <p key={i} className="my-1"><Inline parts={block.inline} /></p>;
  });
}

function Section({ title, blocks, defaultOpen }) {
  if (!title) {
    return <div className="text-[11.5px] leading-[17px] text-muted-foreground"><Blocks blocks={blocks} /></div>;
  }
  return (
    <details open={defaultOpen} className="group/note rounded-xl bg-muted">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 rounded-xl px-3 py-2 text-[11.5px] font-semibold text-foreground outline-none transition-colors hover:bg-accent focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span>{title}</span>
        <span className="rounded-full bg-background/70 px-1.5 text-[10px] font-semibold leading-4 text-muted-foreground tabular-nums">{blocks.filter((b) => b.type === 'ul').reduce((n, b) => n + b.items.length, 0) || ''}</span>
      </summary>
      <div className="px-3 pb-2.5 pt-0.5 text-[11.5px] leading-[17px] text-muted-foreground">
        <Blocks blocks={blocks} />
      </div>
    </details>
  );
}

/** The notes' body: its sections, then the technical details folded away. */
function NoteBody({ release, defaultOpen }) {
  const { sections, technical } = React.useMemo(() => noteSections(release.notes_md), [release.notes_md]);
  const empty = sections.length === 0;
  return (
    <div className="space-y-1.5">
      {empty && <p className="text-[11.5px] text-muted-foreground">{t('updates.notes_empty')}</p>}
      {sections.map((section, i) => (
        <Section key={`${section.title}-${i}`} title={section.title} blocks={section.blocks} defaultOpen={defaultOpen && i < 2} />
      ))}
      {technical.length > 0 && (
        <details className="rounded-xl border border-dashed border-border/70">
          <summary className="cursor-pointer list-none rounded-xl px-3 py-1.5 text-[10.5px] font-semibold text-muted-foreground outline-none transition-colors hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            {t('updates.notes_technical')}
          </summary>
          <div className="px-3 pb-2 pt-0.5 text-[11px] leading-[16px] text-muted-foreground"><Blocks blocks={technical} /></div>
        </details>
      )}
    </div>
  );
}

/** One release. `showHeader` false: only the notes (the "new version" dialog has its own heading). Otherwise a card whose head
 *  (version on ink, date, badges) opens and closes it. */
export function ReleaseNote({ release, defaultOpen = true, showHeader = true }) {
  const [open, setOpen] = useState(defaultOpen);
  const id = useId();
  if (!showHeader) {
    return <article data-testid={`release-${release.version}`}><NoteBody release={release} defaultOpen={defaultOpen} /></article>;
  }
  const date = formatDate(release.published_at);
  return (
    <article className={cn(SETTINGS_CARD, 'overflow-hidden')} data-testid={`release-${release.version}`}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen((now) => !now)}
        className="group flex w-full cursor-pointer flex-wrap items-center gap-1.5 px-3.5 py-3 text-left outline-none transition-colors hover:bg-accent/40 focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-ring"
      >
        <h4 className="rounded-full bg-primary px-2.5 text-[12px] font-semibold leading-6 tabular-nums text-primary-foreground">{release.version}</h4>
        {date && <span className="text-[11px] text-muted-foreground">{date}</span>}
        {releaseBadges(release).map((badge) => (
          <Chip key={badge.id} tone={badge.id === 'security' ? 'warning' : 'muted'}>{badge.label}</Chip>
        ))}
        <ChevronDown className={cn('ml-auto size-4 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:text-foreground', open && 'rotate-180')} aria-hidden="true" />
      </button>
      <AnimatePresence initial={false}>
        {open && (
          <motion.div
            id={id}
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ height: { type: 'spring', stiffness: 420, damping: 40, mass: 0.8 }, opacity: { duration: 0.18 } }}
            className="overflow-hidden"
          >
            <div className="px-3.5 pb-3.5"><NoteBody release={release} defaultOpen /></div>
          </motion.div>
        )}
      </AnimatePresence>
    </article>
  );
}

export default function ReleaseNotes({ heading, releases }) {
  if (!releases.length) return null;
  return (
    <section aria-label={heading} className="space-y-3">
      <div className="flex items-baseline justify-between gap-2 px-0.5">
        <h3 className="text-[11.5px] font-semibold text-muted-foreground">{heading}</h3>
        <span className="text-[10.5px] text-muted-foreground/80">{t('updates.notes_lang')}</span>
      </div>
      <div className="space-y-2">
        {releases.map((release, i) => <ReleaseNote key={release.version} release={release} defaultOpen={i === 0} />)}
      </div>
    </section>
  );
}

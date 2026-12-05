// Sürüm notları: GitHub'ın Markdown'ı (markdownLite.js) → React. HTML üretilmez; köprüler yalnız https ve kullanıcının tarayıcısında açılır.
import React from 'react';
import { Chip } from '../settings/controls.jsx';
import { openExternal } from '../lib/openExternal.js';
import { noteSections } from './markdownLite.js';
import { formatDate, releaseBadges } from './updatesModel.js';
import { t } from '../i18n/index.js';

function Inline({ parts }) {
  return parts.map((part, i) => {
    if (part.type === 'bold') return <strong key={i} className="font-semibold text-foreground">{part.text}</strong>;
    if (part.type === 'code') return <code key={i} className="rounded bg-muted px-1 py-px font-mono text-[10.5px] text-foreground/90">{part.text}</code>;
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
      return <pre key={i} className="my-1 overflow-x-auto rounded-md bg-muted px-2.5 py-2 font-mono text-[10.5px] leading-[15px] text-foreground/85">{block.text}</pre>;
    }
    return <p key={i} className="my-1"><Inline parts={block.inline} /></p>;
  });
}

function Section({ title, blocks, defaultOpen }) {
  if (!title) {
    return <div className="text-[11.5px] leading-[17px] text-muted-foreground"><Blocks blocks={blocks} /></div>;
  }
  return (
    <details open={defaultOpen} className="group/note rounded-lg border border-border/60 bg-background/60">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-2 px-3 py-2 text-[11.5px] font-semibold text-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
        <span>{title}</span>
        <span className="font-mono text-[10px] font-medium text-muted-foreground tabular-nums">{blocks.filter((b) => b.type === 'ul').reduce((n, b) => n + b.items.length, 0) || ''}</span>
      </summary>
      <div className="border-t border-border/50 px-3 pb-2.5 pt-1.5 text-[11.5px] leading-[17px] text-muted-foreground">
        <Blocks blocks={blocks} />
      </div>
    </details>
  );
}

export function ReleaseNote({ release, defaultOpen = true, showHeader = true }) {
  const { sections, technical } = React.useMemo(() => noteSections(release.notes_md), [release.notes_md]);
  const empty = sections.length === 0;
  return (
    <article className="space-y-2" data-testid={`release-${release.version}`}>
      {showHeader && (
        <header className="flex flex-wrap items-center gap-1.5">
          <h4 className="font-mono text-[12.5px] font-semibold tabular-nums text-foreground">{release.version}</h4>
          {formatDate(release.published_at) && <span className="text-[10.5px] text-muted-foreground">{formatDate(release.published_at)}</span>}
          {releaseBadges(release).map((badge) => (
            <Chip key={badge.id} tone={badge.id === 'security' ? 'warning' : 'muted'}>{badge.label}</Chip>
          ))}
        </header>
      )}
      {empty && <p className="text-[11.5px] text-muted-foreground">{t('updates.notes_empty')}</p>}
      {sections.map((section, i) => (
        <Section key={`${section.title}-${i}`} title={section.title} blocks={section.blocks} defaultOpen={defaultOpen && i < 2} />
      ))}
      {technical.length > 0 && (
        <details className="rounded-lg border border-dashed border-border/60">
          <summary className="cursor-pointer list-none px-3 py-1.5 text-[10.5px] font-medium text-muted-foreground outline-none focus-visible:ring-2 focus-visible:ring-ring [&::-webkit-details-marker]:hidden">
            {t('updates.notes_technical')}
          </summary>
          <div className="border-t border-border/50 px-3 pb-2 pt-1 text-[11px] leading-[16px] text-muted-foreground"><Blocks blocks={technical} /></div>
        </details>
      )}
    </article>
  );
}

export default function ReleaseNotes({ heading, releases }) {
  if (!releases.length) return null;
  return (
    <section aria-label={heading} className="space-y-3">
      <div className="flex items-baseline justify-between gap-2 px-0.5">
        <h3 className="text-[10px] font-semibold uppercase tracking-[0.12em] text-muted-foreground">{heading}</h3>
        <span className="text-[10px] text-muted-foreground/80">{t('updates.notes_lang')}</span>
      </div>
      <div className="space-y-5">
        {releases.map((release, i) => <ReleaseNote key={release.version} release={release} defaultOpen={i === 0} />)}
      </div>
    </section>
  );
}

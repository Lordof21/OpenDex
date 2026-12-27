// Under the codec cards: which codecs the connected phone encodes, and how, and which ones this computer decodes.

import React from 'react';
import { Check, Minus, TriangleAlert, X } from 'lucide-react';
import { t } from '../i18n/index.js';
import { cn } from '../lib/utils.js';
import { codecRows, phoneNote } from './codecSupport.js';

const ICONS = { hw: Check, hybrid: Check, sw: TriangleAlert, missing: X, yes: Check, no: X, unknown: Minus };
const QUIET = new Set(['missing', 'no', 'unknown']);

function Cell({ says, text }) {
  const Icon = ICONS[says];
  return (
    <td className="py-1.5 pl-3 align-middle" data-says={says}>
      <span className={cn('flex items-center gap-1.5', QUIET.has(says) ? 'text-muted-foreground' : 'text-foreground')}>
        <Icon className={cn('size-3.5 shrink-0', says === 'hw' && 'text-status-active', says === 'sw' && 'text-destructive')} strokeWidth={2.1} aria-hidden="true" />
        {text}
      </span>
    </td>
  );
}

export function CodecSupportTable({ report }) {
  if (!report) return null;
  const note = phoneNote(report);
  return (
    <div data-testid="codec-support" className="mt-2 rounded-xl bg-muted/60 px-3 py-2">
      <table className="w-full table-fixed text-left text-[11.5px] leading-[16px]">
        <thead className="text-[11px] text-muted-foreground">
          <tr>
            <th scope="col" className="w-[22%] py-1 font-semibold">{t('taskbar.kodek')}</th>
            <th scope="col" className="py-1 pl-3 font-semibold">{t('codec.encode_title')}</th>
            <th scope="col" className="py-1 pl-3 font-semibold">{t('codec.decode_title')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60 font-medium">
          {codecRows(report).map((row) => (
            <tr key={row.codec} data-codec={row.codec}>
              <th scope="row" className="py-1.5 font-semibold tabular-nums text-foreground">{row.name}</th>
              <Cell says={row.phone} text={row.phoneText} />
              <Cell says={row.pc} text={row.pcText} />
            </tr>
          ))}
        </tbody>
      </table>
      {note && <p role="status" className="mt-1 border-t border-border/60 pt-1.5 text-[11px] leading-[15px] text-muted-foreground">{note}</p>}
    </div>
  );
}

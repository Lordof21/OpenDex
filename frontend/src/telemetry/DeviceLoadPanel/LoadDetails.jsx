import React from 'react';
import { Activity, Cpu, Radio } from 'lucide-react';
import { Sparkline } from '../TimeChart.jsx';
import { MarqueeText, SmoothHeight } from '../motionParts.jsx';
import { fmt } from '../loadModel.js';
import { t } from '../../i18n/index.js';
import { Aside, DataTable, MoreToggle, PROCS_SHOWN, Section } from './panelParts.jsx';

/** Who and what, in detail: processes, video streams per window, and the commands OpenDeX sends to the phone. */
export default function LoadDetails({
  momentLabel, procsBox, procsOpen, procSort, setProcSort, setHighlight, hiddenGroups, groupMeta, pinned, procs, procsAll,
  toggleList, setProcsOpen, streams, sectionRef, flash, totalRate, heavyRate, adb, maxRate, adbTop,
}) {
  return (
    <div className="grid grid-cols-1 items-start gap-3 md:grid-cols-2">
      <Section title={t('telemetry.surecler')} icon={Cpu} aside={<Aside>{momentLabel || t('telemetry.aralik_ortalamasi')}</Aside>}>
        <SmoothHeight ref={procsBox} changeKey={procsOpen}>
          <DataTable
            caption={t('telemetry.izlenen_sureclerin_islemci_payi')}
            empty={t('telemetry.izlenen_surec_yok')}
            maxHeight=""
            fixed
            sort={procSort}
            onSort={setProcSort}
            onRowHover={(row) => setHighlight(row && !hiddenGroups.has(row.group) ? row.group : null)}
            columns={[
              {
                key: 'label',
                label: t('telemetry.surec'),
                render: (r) => (
                  <span className="flex min-w-0 items-center gap-1.5">
                    <span className="size-2 shrink-0 rounded-xl" style={{ background: groupMeta[r.group]?.color }} aria-hidden="true" />
                    <MarqueeText text={r.label} className="flex-1" />
                    {r.where === 'phone' && (
                      <span className="shrink-0 rounded-full bg-background px-1.5 py-px text-[10px] font-semibold text-muted-foreground ring-1 ring-border/70" title={t('telemetry.telefonda_ipucu')}>
                        {t('telemetry.telefonda')}
                      </span>
                    )}
                  </span>
                ),
              },
              {
                key: 'trend',
                label: t('telemetry.seyir'),
                className: 'w-[58px]',
                // The row's share over the range, from zero: who is steady, who spikes, who just arrived.
                render: (r) => <Sparkline values={r.trend} width={46} height={16} floor={0} className="block" />,
              },
              { key: 'now', sortKey: 'now', label: pinned ? t('telemetry.o_an') : t('telemetry.simdi'), align: 'right', className: 'w-[56px]', render: (r) => fmt(r.now, 1) },
              { key: 'avg', sortKey: 'avg', label: t('telemetry.ort'), align: 'right', className: 'w-[56px]', render: (r) => fmt(r.avg, 1) },
            ]}
            rows={procs.map((p) => ({ ...p, id: p.key }))}
          />
        </SmoothHeight>
        <MoreToggle
          open={procsOpen}
          hiddenCount={procsAll.length - PROCS_SHOWN}
          onToggle={() => toggleList(procsOpen, setProcsOpen, procsBox, 'tbody tr', PROCS_SHOWN)}
          moreLabel={t('telemetry.tumunu_goster', { count: procsAll.length })}
        />
      </Section>

      <div className="space-y-3">
        <Section title={t('telemetry.goruntu_akislari')} icon={Activity} aside={momentLabel && <Aside>{momentLabel}</Aside>}>
          <DataTable
            caption={t('telemetry.pencere_basina_goruntu_akisi')}
            empty={t('telemetry.acik_pencere_yok')}
            fixed
            columns={[
              { key: 'package', label: t('common.pencere'), render: (r) => <MarqueeText text={r.package} /> },
              { key: 'res', label: t('telemetry.cozunurluk'), align: 'right', className: 'w-[74px]', render: (r) => (r.w && r.h ? `${r.w}×${r.h}` : '—') },
              { key: 'fps', label: t('telemetry.kare_sn'), align: 'right', className: 'w-[52px]', render: (r) => (r.paused ? t('telemetry.durdu') : fmt(r.fps, 0)) },
              { key: 'mbps', label: t('common.mbps'), align: 'right', className: 'w-[46px]', render: (r) => fmt(r.mbps, 1) },
            ]}
            rows={streams.map((s) => ({ ...s, id: s.window_id }))}
          />
        </Section>

        <Section
          ref={sectionRef('commands')}
          flash={flash === 'commands'}
          title={t('telemetry.opendex_in_telefona_gonderdigi')}
          icon={Radio}
          aside={<Aside>{t('telemetry.komut_toplam_dakikada', { total: fmt(totalRate, 0), heavy: fmt(heavyRate, 0) })}</Aside>}
        >
          {adb.length === 0 ? (
            <p className="text-[10.5px] text-muted-foreground">{t('telemetry.son_1_dakikada_komut_yok')}</p>
          ) : (
            <ul className="space-y-1.5" aria-label={t('telemetry.komut_hizlari')}>
              {adb.map((r) => (
                <li key={r.key} className="grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-2 gap-y-0.5">
                  <span className="flex min-w-0 items-center gap-1.5 text-[10.5px] text-foreground">
                    <span className="truncate" title={r.label}>{r.label}</span>
                    {r.heavy && (
                      <span className="shrink-0 rounded-full bg-background px-1.5 py-px text-[10px] font-semibold text-muted-foreground ring-1 ring-border/70">{t('telemetry.agir')}</span>
                    )}
                  </span>
                  <span className="text-[10.5px] font-semibold tabular-nums text-foreground">{fmt(r.per_min, 0)}</span>
                  <span className="col-span-2 h-1.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                    <span className="block h-full rounded-full" style={{ width: `${(r.per_min / maxRate) * 100}%`, background: 'var(--viz-opendex)' }} />
                  </span>
                </li>
              ))}
            </ul>
          )}
          {adbTop.length > 0 && (
            <div className="mt-2.5 border-t border-border/60 pt-2">
              <p className="pb-1 text-[11.5px] font-semibold text-muted-foreground">{t('telemetry.en_sik_komutlar')}</p>
              <ul className="space-y-0.5" aria-label={t('telemetry.en_sik_komutlar')}>
                {adbTop.map((c) => (
                  <li key={`${c.via}|${c.command}`} className="grid grid-cols-[minmax(0,1fr)_auto_auto] items-baseline gap-x-2 text-[10.5px]">
                    <code className="truncate font-mono text-[10.5px] text-foreground" title={c.command}>{c.command}</code>
                    <span className="rounded-full bg-background px-1.5 py-px text-[10px] font-semibold text-muted-foreground ring-1 ring-border/70" title={c.via === 'daemon' ? t('telemetry.telefondaki_yardimci_calistirdi_adb') : t('telemetry.adb_ile_gonderildi')}>
                      {c.via === 'daemon' ? t('telemetry.yardimci') : c.via === 'adb' ? 'adb' : '—'}
                    </span>
                    <span className="font-semibold tabular-nums text-foreground">{fmt(c.per_min, 0)}</span>
                  </li>
                ))}
              </ul>
            </div>
          )}
        </Section>
      </div>
    </div>
  );
}

import React from 'react';
import { Activity, Check, Copy, Cpu, Table2, Thermometer } from 'lucide-react';
import { TimeChart } from '../TimeChart.jsx';
import { EncodeFlow } from '../EncodeFlow.jsx';
import { GROUPS, TEMP_CRITICAL_C, TEMP_WARN_C, fmt } from '../loadModel.js';
import { t } from '../../i18n/index.js';
import { Aside, DataTable, Legend, RangeStats, Section } from './panelParts.jsx';

/** Temperature, CPU by owner and the encoder over time — or, in table view, the same measurements as numbers. */
export default function LoadCharts({
  tableView, sectionRef, flash, copyTable, copied, tableColumns, tableRows, tempStats, pinPeak, chartProps, rangeMinutes, temp,
  tempSeries, tempDomain, thermalBands, peakOf, tempDetail, groupNow, hiddenGroups, setHighlight, toggleGroup, cpuStats, cpuNow,
  cpuSeries, highlight, cpuDomain, cpuDetail, samples, encodeNow, pinned, latest,
}) {
  return (
    tableView ? (
      <Section
        title={t('telemetry.olcumler')}
        icon={Table2}
        ref={(el) => { sectionRef('temp')(el); sectionRef('cpu')(el); }}
        flash={flash === 'temp' || flash === 'cpu'}
        aside={
          <button
            type="button"
            onClick={copyTable}
            title={t('telemetry.kopyala_ipucu')}
            className="inline-flex h-6 cursor-pointer items-center gap-1 rounded-full bg-background px-2 text-[10px] font-semibold text-muted-foreground ring-1 ring-border/70 outline-none transition-colors hover:bg-accent/60 hover:text-foreground focus-visible:ring-2 focus-visible:ring-ring"
          >
            {copied ? <Check className="size-3" aria-hidden="true" /> : <Copy className="size-3" aria-hidden="true" />}
            {copied ? t('telemetry.kopyalandi') : t('telemetry.kopyala')}
          </button>
        }
      >
        <DataTable caption={t('telemetry.olcum_tablosu')} columns={tableColumns} rows={tableRows} />
      </Section>
    ) : (
      <>
        <Section
          ref={sectionRef('temp')}
          flash={flash === 'temp'}
          title={t('telemetry.hissedilen_sicaklik_pil')}
          icon={Thermometer}
          aside={<Aside>{t('telemetry.an_sec_surukle_ipucu')}</Aside>}
        >
          <RangeStats stats={tempStats} unit=" °C" onPeak={() => pinPeak(tempStats)} />
          <TimeChart
            {...chartProps}
            ariaLabel={t('telemetry.sicaklik_grafigi_son_rangeminutes', { rangeMinutes, value: fmt(temp, 1) })}
            series={tempSeries}
            yDomain={tempDomain}
            unit=" °C"
            refLines={[
              { value: TEMP_WARN_C, label: t('telemetry.temp_warn_c_c_olagan_ust_sinir', { TEMP_WARN_C }) },
              { value: TEMP_CRITICAL_C, label: t('telemetry.temp_critical_c_c_cok_sicak', { TEMP_CRITICAL_C }) },
            ]}
            spans={thermalBands}
            peak={peakOf(tempStats)}
            detail={tempDetail}
            height={170}
          />
          {thermalBands.length > 0 && (
            <p className="mt-1 flex items-center gap-1.5 text-[10.5px] leading-[13px] text-muted-foreground">
              <span className="h-1 w-3 shrink-0 rounded-full" style={{ background: thermalBands[thermalBands.length - 1].color }} aria-hidden="true" />
              {t('telemetry.termal_bant_not')}
            </p>
          )}
        </Section>

        <Section
          ref={sectionRef('cpu')}
          flash={flash === 'cpu'}
          title={t('telemetry.islemci_kim_ne_kadar_kullaniyor')}
          icon={Cpu}
          aside={<Legend items={GROUPS} values={groupNow} hidden={hiddenGroups} onHighlight={setHighlight} onToggle={toggleGroup} />}
        >
          <RangeStats stats={cpuStats} unit="%" digits={0} onPeak={() => pinPeak(cpuStats)} />
          <TimeChart
            {...chartProps}
            ariaLabel={t('telemetry.islemci_kullanimi_sahibine_gore', { rangeMinutes, value: fmt(cpuNow, 0) })}
            mode="stack"
            series={cpuSeries}
            yDomain={cpuDomain}
            unit="%"
            highlightKey={highlight}
            peak={peakOf(cpuStats)}
            detail={cpuDetail}
            height={170}
          />
          <p className="mt-1.5 text-[10.5px] leading-[13px] text-muted-foreground">
            {t('telemetry.telefonun_tum_cekirdeklerinin_toplam')}
          </p>
        </Section>

        {/* Always shown: with no stream the encoder does nothing — a measured 0, not a missing chart */}
        {samples.length > 0 && (
          <Section
            ref={sectionRef('encode')}
            flash={flash === 'encode'}
            title={t('telemetry.goruntu_kodlama')}
            icon={Activity}
            aside={<Aside>{`${fmt(encodeNow.mpx, 0)} Mpx/s · ${fmt(encodeNow.mbps, 1)} Mbps`}</Aside>}
          >
            {/* Two charts, one axis each (never a second y-scale on one plot): the phone's work (Mpx/s) and the link's
                work (Mbps) — related, not the same. They share the panel's crosshair; see EncodeFlow. */}
            <EncodeFlow samples={samples} chartProps={chartProps} pinned={pinned} latest={latest} rangeMinutes={rangeMinutes} />
          </Section>
        )}
      </>
    )
  );
}

// The whole layout, behind the capsule's ⋯: four pages of one height. What belongs to a single point is in NodePanel.
import React, { useState } from 'react';
import { Gamepad2, LayoutTemplate, Palette, SlidersHorizontal } from 'lucide-react';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { PillTabs } from '../../ui/PillTabs.jsx';
import { PrecisionSlider } from '../../ui/PrecisionSlider.jsx';
import { SegmentedControl } from '../../ui/SegmentedControl.jsx';
import { HUD_OPACITY_RANGE, HUD_SCALE_RANGE, MOUSE_SENSITIVITY_RANGE, useKeymapStore } from '../keymapStore.js';
import { padChoiceOptions, choosePad } from '../../gamepad/padChoice.js';
import { usePadRoute } from '../../gamepad/usePad.js';
import { setVirtual, usePadStore } from '../../gamepad/padSource.js';
import { TemplatesPage } from './dialogs.jsx';
import { Line, PanelHead, Scroll, SwitchLine } from './parts.jsx';

const ABOVE = 138;      // padding and border 26, head 40, tabs 52, gaps
const PAGE_H = 388;     // the longest page fits; all have the same height

const Action = ({ children, danger = false, armed = false, ...props }) => (
  <button
    type="button"
    {...props}
    className={cn(
      'flex min-h-10 w-full min-w-0 flex-1 cursor-pointer items-center justify-center rounded-full px-3 text-[11.5px] font-semibold transition-[background-color,color,transform] duration-150 active:scale-[0.98]',
      armed ? 'bg-destructive text-destructive-foreground' : danger ? 'text-destructive hover:bg-destructive/10' : 'bg-muted hover:bg-accent',
    )}
  >
    <span className="py-1 leading-tight">{children}</span>
  </button>
);
const Note = ({ children }) => <p className="px-1 text-[11px] leading-snug text-muted-foreground">{children}</p>;

function PadPage({ appPkg, layoutPkg, nodes, onNotice }) {
  const connected = usePadStore((s) => s.connected);
  const virtual = usePadStore((s) => s.virtual);
  const answer = usePadStore((s) => s.answer);
  const choice = useKeymapStore((s) => s.padChoice[appPkg] || 'auto');
  const route = usePadRoute(appPkg, nodes);
  const empty = nodes.filter((n) => !n.pad).length;
  const fill = () => onNotice(t('pad.dolduruldu', { count: useKeymapStore.getState().fillPadFor(layoutPkg) }));
  return (
    <div className="space-y-2">
      <SwitchLine label={t('pad.sanal_kol')} about={connected ? t('pad.takili', { name: connected.name }) : t('pad.sanal_kol_ne')} checked={virtual} onChange={setVirtual} />
      <Line label={t('pad.yol')}>
        <SegmentedControl stretch size="md" className="bg-muted" label={t('pad.yol')} value={choice} onChange={(next) => choosePad(appPkg, next)} options={padChoiceOptions(answer)} />
      </Line>
      <Note>{t(route === 'native' ? 'pad.ne_gercek' : route === 'touch' ? 'pad.ne_dokunus' : 'pad.ne_kapali')}</Note>
      {empty > 0 && <Action data-testid="fill-pad" onClick={fill}>{t('pad.bos_girisleri_doldur')}</Action>}
    </div>
  );
}

function LookPage() {
  const ui = useKeymapStore((s) => s.uiPrefs);
  const mouse = useKeymapStore((s) => s.prefs);
  const { setUiPrefs, setMousePrefs } = useKeymapStore.getState();
  return (
    <div className="space-y-1">
      <Line label={t('keymapper.rozet_boyutu')} value={`${ui.hudScale.toFixed(1)}×`}>
        <PrecisionSlider value={ui.hudScale} {...HUD_SCALE_RANGE} unit="×" label={t('keymapper.rozet_boyutu')} onChange={(v) => setUiPrefs({ hudScale: Math.round(v * 10) / 10 })} />
      </Line>
      <Line label={t('keymapper.rozet_gorunurlugu')} value={`${Math.round(ui.hudOpacity * 100)}%`}>
        <PrecisionSlider value={Math.round(ui.hudOpacity * 100)} min={HUD_OPACITY_RANGE.min * 100} max={100} step={5} unit="%" label={t('keymapper.rozet_gorunurlugu')} onChange={(v) => setUiPrefs({ hudOpacity: v / 100 })} />
      </Line>
      <Line label={t('keymapper.bakis_hizi')} value={`${mouse.mouseSensitivity.toFixed(1)}×`}>
        <PrecisionSlider value={mouse.mouseSensitivity} {...MOUSE_SENSITIVITY_RANGE} step={0.1} unit="×" label={t('keymapper.bakis_hizi')} onChange={(v) => setMousePrefs({ mouseSensitivity: Math.round(v * 10) / 10 })} />
      </Line>
      <SwitchLine label={t('keymapper.etiketleri_goster')} checked={ui.showLabels} onChange={(showLabels) => setUiPrefs({ showLabels })} />
      <SwitchLine label={t('keymapper.bakis_alanini_goster')} checked={ui.showLook} onChange={(showLook) => setUiPrefs({ showLook })} />
      <SwitchLine label={t('keymapper.hizaya_yapis')} checked={ui.snap} onChange={(snap) => setUiPrefs({ snap })} />
      <SwitchLine label={t('keymapper.izgarayi_goster_ve_yapis')} checked={ui.grid} onChange={(grid) => setUiPrefs({ grid })} />
    </div>
  );
}

function LayoutPage({ layoutPkg, own, enabled, isEmpty, onOwn, onPromote, onExport, onImport, onCopy, onClear }) {
  const [armed, setArmed] = useState(false);
  return (
    <div className="space-y-2">
      <SwitchLine label={t('keymapper.duzen_etkin_bu_uygulama')} about={enabled ? null : t('keymapper.duzen_kapali_aciklama')} checked={enabled} onChange={(on) => useKeymapStore.getState().setLayoutEnabled(layoutPkg, on)} />
      <SwitchLine label={t('keymapper.bu_pencereye_ozel_duzen')} about={t(own ? 'keymapper.kapsam_pencere_aciklama' : 'keymapper.kapsam_uygulama_aciklama')} checked={own} onChange={onOwn} />
      {own && <Action onClick={onPromote}>{t('keymapper.uygulama_duzeni_olarak_kaydet')}</Action>}
      <div className="flex gap-2">
        <Action onClick={onExport} disabled={isEmpty}>{t('keymapper.disa_aktar_panoya')}</Action>
        <Action onClick={onImport}>{t('keymapper.ice_aktar')}</Action>
      </div>
      <Action onClick={onCopy}>{t('keymapper.baska_uygulamadan_kopyala')}</Action>
      {!isEmpty && <Action danger armed={armed} onBlur={() => setArmed(false)} onClick={() => (armed ? onClear() : setArmed(true))}>{t(armed ? 'keymapper.emin_misin_tekrar_tikla' : 'keymapper.tum_tuslari_temizle')}</Action>}
    </div>
  );
}

export default function LayoutPanel({ page, setPage, appPkg, layoutPkg, nodes, own, enabled, onNotice, onApplied, onBack, ...layout }) {
  const tabs = [
    { id: 'templates', label: t('keymapper.sablonlar'), icon: LayoutTemplate },
    { id: 'pad', label: t('pad.oyun_kolu'), icon: Gamepad2 },
    { id: 'look', label: t('common.goruntu'), icon: Palette },
    { id: 'layout', label: t('keymapper.duzen'), icon: SlidersHorizontal },
  ];
  return (
    <div data-testid="layout-panel" className="space-y-2">
      <PanelHead onBack={onBack}><h2 className="min-w-0 flex-1 truncate px-1 text-[13px] font-semibold tracking-[-0.01em]">{t('window.tus_duzeni')}</h2></PanelHead>
      <PillTabs tabs={tabs} active={page} onChange={setPage} idPrefix="keymap" label={t('window.tus_duzeni')} stacked />
      <Scroll above={ABOVE} height={PAGE_H} role="tabpanel" id={`keymap-pane-${page}`} aria-labelledby={`keymap-tab-${page}`}>
        {page === 'templates' && <TemplatesPage layoutPkg={layoutPkg} hasLayout={nodes.length > 0} onNotice={onNotice} onApplied={onApplied} />}
        {page === 'pad' && <PadPage appPkg={appPkg} layoutPkg={layoutPkg} nodes={nodes} onNotice={onNotice} />}
        {page === 'look' && <LookPage />}
        {page === 'layout' && <LayoutPage layoutPkg={layoutPkg} own={own} enabled={enabled} isEmpty={nodes.length === 0} {...layout} />}
      </Scroll>
    </div>
  );
}

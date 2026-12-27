// The point that was touched, as the panel that the capsule grows into. Its inputs come first (they are why one is here), what is set once
// and forgotten is behind "Details".
import React from 'react';
import { Copy, Trash2, TriangleAlert } from 'lucide-react';
import { t } from '../../i18n/index.js';
import { IconButton } from '../../ui/IconButton.jsx';
import { PrecisionSlider } from '../../ui/PrecisionSlider.jsx';
import { SegmentedControl } from '../../ui/SegmentedControl.jsx';
import { isImeKey } from '../../lib/ime.js';
import { DPAD_SCHEMES, LIMITS, hitPoint, rivalOf } from '../model.js';
import { nodeName } from '../keycaps.js';
import { InputField, Line, More, PanelHead, PercentField, PixelSlider, Scroll, SwitchLine, usePadBrand } from './parts.jsx';
import { useListen } from './useListen.js';

const KIND = {
  tap: { name: () => t('keymapper.nokta_dugme') },
  dpad: { name: () => t('keymapper.nokta_hareket') },
  look: { name: () => t('keymapper.bakis_etiketi_kisa') },
};
const stickOptions = () => [
  { value: 'left', label: t('pad.sol_cubuk') },
  { value: 'right', label: t('pad.sag_cubuk') },
  { value: 'none', label: t('pad.yok') },
];

function Rival({ nodes, node, side, onSelect }) {
  const brand = usePadBrand();
  const other = rivalOf(nodes, node, side);
  if (!other) return null;
  return (
    <button type="button" data-rival={side} onClick={() => onSelect(other.id)} className="flex min-h-8 w-full cursor-pointer items-center gap-2 rounded-full bg-warning/15 px-3 text-left text-[11px] transition-colors hover:bg-warning/25">
      <TriangleAlert className="size-3.5 shrink-0 text-warning" aria-hidden="true" />
      <span className="min-w-0 flex-1">{t(side === 'pad' ? 'keymapper.kol_baska_noktada' : 'keymapper.tus_baska_noktada', { name: nodeName(other, brand) })}</span>
    </button>
  );
}

function TapInputs({ node, nodes, update, onSelect, onOpenInput, autoListen, onListening }) {
  // Only a new point waits here, for both. Later each input has its own page.
  const listen = useListen({ autoStart: autoListen, onKey: (key) => update({ key }), onPad: (pad) => update({ pad }) });
  React.useEffect(() => { if (autoListen) onListening(); }, [autoListen, onListening]);
  const open = (side) => () => {
    listen.stop();
    onOpenInput(side);
  };
  const waiting = listen.waits.key || listen.waits.pad;
  return (
    <>
      <div className="flex gap-2">
        <InputField side="key" label={t('keymapper.klavye_fare')} value={node.key} waiting={listen.waits.key} onPress={open('key')} />
        <InputField side="pad" label={t('pad.oyun_kolu')} value={node.pad} waiting={listen.waits.pad} onPress={open('pad')} />
      </div>
      {waiting && <p role="status" className="px-3 text-[11px] leading-snug text-muted-foreground">{t(listen.refused ? 'keymapper.bu_tus_atanamaz_baska_bir_tusa_bas' : 'keymapper.yeni_nokta_bekliyor')}</p>}
      <Rival nodes={nodes} node={node} side="key" onSelect={onSelect} />
      <Rival nodes={nodes} node={node} side="pad" onSelect={onSelect} />
    </>
  );
}

function WalkKey({ node, update, onOpenInput }) {
  return (
    <>
      <div className="flex"><InputField side="key" label={t('keymapper.yavas_yuru')} value={node.walkKey} onPress={() => onOpenInput('walk')} /></div>
      {node.walkKey && (
        <Line label={t('keymapper.yuruyus_orani')} value={`${Math.round(node.walkScale * 100)}%`}>
          <PrecisionSlider value={Math.round(node.walkScale * 100)} min={LIMITS.walkScale.min * 100} max={LIMITS.walkScale.max * 100} step={5} unit="%" label={t('keymapper.yuruyus_orani')} onChange={(v) => update({ walkScale: v / 100 }, `walk:${node.id}`)} />
        </Line>
      )}
    </>
  );
}

const StickChoice = ({ node, update }) => (
  <Line label={t('pad.oyun_kolu')}>
    <SegmentedControl stretch size="md" className="bg-muted" label={t('pad.oyun_kolu')} value={node.pad || 'none'} onChange={(pad) => update({ pad: pad === 'none' ? null : pad })} options={stickOptions()} />
  </Line>
);

const Speed = ({ node, field, label, update }) => (
  <Line label={label} value={`${node[field].toFixed(1)}×`}>
    <PrecisionSlider value={node[field]} min={LIMITS.sens.min} max={LIMITS.sens.max} step={0.1} unit="×" label={label} onChange={(v) => update({ [field]: Math.round(v * 10) / 10 }, `${field}:${node.id}`)} />
  </Line>
);

const SIZE = { tap: ['size', LIMITS.tapSize, 'keymapper.halka_boyutu'], dpad: ['radius', LIMITS.dpadRadius, 'keymapper.menzil'], look: ['radius', LIMITS.lookRadius, 'keymapper.alan_boyutu'] };

export default function NodePanel({ node, nodes, device, deviceKnown = true, actions, mouseLook, setMouseLook, onSelect, onClose, onOpenInput, autoListen = false, onListening }) {
  const { update, remove, duplicate } = actions;
  const { name } = KIND[node.type];
  const short = Math.min(device.w, device.h) || 720;
  const point = hitPoint(node, device.w, device.h);
  const [field, limits, sizeName] = SIZE[node.type];
  return (
    <div data-testid="node-panel" className="space-y-2">
      <PanelHead onBack={onClose}>
        <input
          type="text"
          value={node.label}
          maxLength={24}
          placeholder={node.type === 'tap' ? `${name()} · ${t('keymapper.ornek_ates')}` : name()}
          aria-label={t('keymapper.etiket')}
          onChange={(e) => update({ label: e.target.value }, `label:${node.id}`)}
          onKeyDown={(e) => { if (!isImeKey(e) && e.key === 'Enter') e.currentTarget.blur(); }}
          className="h-8 min-w-0 flex-1 rounded-full bg-transparent px-2 text-[12.5px] font-semibold tracking-[-0.01em] outline-none transition-colors placeholder:font-medium placeholder:text-muted-foreground hover:bg-muted focus:bg-muted"
        />
        {node.type === 'tap' && <IconButton label={t('keymapper.cogalt_ctrl_d')} onClick={duplicate}><Copy /></IconButton>}
        <IconButton label={t('keymapper.sil_del')} danger="destructive" onClick={remove}><Trash2 /></IconButton>
      </PanelHead>

      <Scroll above={74} className="space-y-2">

      {node.type === 'tap' && (
        <>
          <TapInputs node={node} nodes={nodes} update={update} onSelect={onSelect} onOpenInput={onOpenInput} autoListen={autoListen} onListening={onListening} />
          <SegmentedControl
            stretch
            size="md"
            className="bg-muted"
            label={t('keymapper.davranis')}
            value={node.mode}
            onChange={(mode) => update({ mode })}
            options={[{ value: 'hold', label: t('keymapper.basili_tut') }, { value: 'toggle', label: t('keymapper.bas_ac_bas_kapa') }]}
          />
          <p data-testid="mode-help" className="px-3 text-[11px] leading-snug text-muted-foreground">{t(node.mode === 'toggle' ? 'keymapper.bas_ac_kisa' : 'keymapper.basili_tut_kisa')}</p>
        </>
      )}

      {node.type === 'dpad' && (
        <>
          <Line label={t('keymapper.klavye')}>
            <SegmentedControl stretch size="md" className="bg-muted" label={t('keymapper.tus_sablonu')} value={node.scheme} onChange={(scheme) => update({ scheme })}
              options={Object.keys(DPAD_SCHEMES).map((scheme) => ({ value: scheme, label: scheme === 'arrows' ? '↑←↓→' : scheme.toUpperCase() }))} />
          </Line>
          <StickChoice node={node} update={update} />
          <Rival nodes={nodes} node={node} side="key" onSelect={onSelect} />
          <Rival nodes={nodes} node={node} side="pad" onSelect={onSelect} />
          <WalkKey node={node} update={update} onOpenInput={onOpenInput} />
        </>
      )}

      {node.type === 'look' && (
        <>
          <SwitchLine label={t('keymapper.fareyle_bakis')} checked={mouseLook} onChange={setMouseLook} />
          <StickChoice node={node} update={update} />
          <Rival nodes={nodes} node={node} side="pad" onSelect={onSelect} />
          <Speed node={node} field="sensX" label={t('keymapper.yatay_duyarlilik')} update={update} />
          <Speed node={node} field="sensY" label={t('keymapper.dikey_duyarlilik')} update={update} />
        </>
      )}

      <More label={t('keymapper.ayrintilar')}>
        {node.type === 'look' && <SwitchLine label={t('keymapper.dikey_ekseni_ters_cevir')} checked={node.invertY} onChange={(invertY) => update({ invertY })} />}
        <PixelSlider field={field} node={node} limits={limits} short={short} label={t(sizeName)} update={update} />
        <div className="flex gap-2">
          <PercentField label="X" value={node.rx} onCommit={(rx) => update({ rx }, `pos:${node.id}`)} />
          <PercentField label="Y" value={node.ry} onCommit={(ry) => update({ ry }, `pos:${node.id}`)} />
        </div>
        <p className="px-3 text-[11px] leading-snug text-muted-foreground">
          {deviceKnown && <span data-testid="hit-readout" className="tabular-nums">{t('keymapper.vurus_noktasi')}: {point.x} × {point.y} px · </span>}
          {t('keymapper.ok_tuslari_ince_ayar_shift_cok_ince')}
        </p>
        <SwitchLine label={t('keymapper.etkin')} about={node.enabled === false ? t('keymapper.devre_disi_dugum_aciklama') : null} checked={node.enabled !== false} onChange={(enabled) => update({ enabled })} />
      </More>
      </Scroll>
    </div>
  );
}

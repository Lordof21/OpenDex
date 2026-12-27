// The press without the key at hand: the keyboard (Turkish Q), the mouse and the controller as buttons to click. The names are those that a
// real press gives (model.keyFromEvent, gamepad/padModel.js). What cannot be assigned (Ctrl, Esc, Meta, the controller's own button) is not here.
import React from 'react';
import { cn } from '../../lib/utils.js';
import { t } from '../../i18n/index.js';
import { PAD_BUTTONS, canAssign, padCap } from '../../gamepad/padModel.js';
import { keyCapLabel, keyFullName } from '../keycaps.js';

const ROWS = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0', 'ArrowLeft', 'ArrowRight'],
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'ı', 'o', 'p', 'ğ', 'ü'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'ş', 'i', 'ArrowUp'],
  ['z', 'x', 'c', 'v', 'b', 'n', 'm', 'ö', 'ç', ',', '.', 'ArrowDown'],
  ['F1', 'F2', 'F3', 'F4', 'F5', 'F6', 'F7', 'F8', 'F9', 'F10', 'F11', 'F12'],
];
const WIDE = ['Space', 'Shift', 'Alt', 'Tab', 'Enter', 'Backspace'];
const POINTER = ['MouseLeft', 'MouseRight', 'MouseMiddle', 'MouseBack', 'MouseForward', 'WheelUp', 'WheelDown'];

function Cap({ name, selected, onPick, label, children, className }) {
  return (
    <button
      type="button"
      data-key={name}
      aria-pressed={selected}
      aria-label={label}
      onClick={() => onPick(name)}
      className={cn(
        'h-7 min-w-0 cursor-pointer truncate rounded-lg px-0.5 text-[11px] font-semibold leading-none transition-[background-color,color,transform] duration-100 active:scale-95',
        selected ? 'bg-primary text-primary-foreground' : 'bg-muted text-foreground hover:bg-accent',
        className,
      )}
    >
      {children}
    </button>
  );
}

const Remove = ({ onPick, text }) => (
  <button type="button" onClick={() => onPick(null)} className="h-7 w-full cursor-pointer rounded-full text-[11px] font-semibold text-destructive transition-colors hover:bg-destructive/10">{text}</button>
);

export function KeyPicker({ value, onPick, allowPointer = true }) {
  const cap = (name, className) => (
    <Cap key={name} name={name} selected={value === name} onPick={onPick} label={keyFullName(name)} className={className}>{keyCapLabel(name)}</Cap>
  );
  return (
    <div data-testid="key-picker" role="group" aria-label={t('keymapper.ekran_klavyesi')} className="space-y-1">
      {ROWS.map((row) => <div key={row[0]} className="grid grid-cols-12 gap-0.5">{row.map((name) => cap(name))}</div>)}
      <div className="grid grid-cols-6 gap-0.5">{WIDE.map((name) => cap(name))}</div>
      {allowPointer && (
        <div className="grid grid-cols-3 gap-0.5 pt-1">
          {POINTER.map((name) => (
            <Cap key={name} name={name} selected={value === name} onPick={onPick} label={keyFullName(name)} className="h-auto min-h-7 whitespace-normal py-1 leading-tight">{keyFullName(name)}</Cap>
          ))}
        </div>
      )}
      {value && <Remove onPick={onPick} text={t('keymapper.tusu_kaldir')} />}
    </div>
  );
}

export function PadPicker({ value, brand, onPick }) {
  return (
    <div data-testid="pad-picker" role="group" aria-label={t('pad.kol_dugmeleri')} className="space-y-1">
      <div className="grid grid-cols-8 gap-1">
        {PAD_BUTTONS.filter(canAssign).map((name) => (
          <Cap key={name} name={name} selected={value === name} onPick={onPick} label={padCap(name, brand)} className="h-8 rounded-full">{padCap(name, brand)}</Cap>
        ))}
      </div>
      {value && <Remove onPick={onPick} text={t('keymapper.tusu_kaldir')} />}
    </div>
  );
}

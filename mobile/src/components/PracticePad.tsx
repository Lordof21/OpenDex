import { useEffect, useMemo, useRef, useState } from 'react';
import { StyleSheet, View, type GestureResponderEvent, type LayoutChangeEvent } from 'react-native';
import { useSharedValue } from 'react-native-reanimated';
import { haptic } from '../bridge';
import { t } from '../i18n';
import { clock } from '../lib/format';
import type { Reader } from '../lib/gestures';
import { HOLD_MS, TouchReader, type TouchKind } from '../lib/practice';
import PadView from '../native/PadViewNativeComponent';
import { useSettings } from '../state/settings';
import { colors, size } from '../theme';
import { Txt } from '../ui/Txt';
import { CancelPill } from './AdjustBlock';

type Props = { reader: Reader; onGesture: (name: string) => void };

/** Where the user tries it. The pad's own reader judges, so what works here works on the pad; nothing goes to the PC. */
export function PracticePad({ reader, onGesture }: Props) {
  switch (reader) {
    case 'glass':
    case 'zoom':
    case 'bar':
      return <TouchPractice kind={reader} onGesture={onGesture} />;
    case 'pad':
      return <RealPad onGesture={onGesture} />;
    default:
      return <AdjustPractice kind={reader} onGesture={onGesture} />;
  }
}

function RealPad({ onGesture, ...rest }: { onGesture: (name: string) => void } & Partial<React.ComponentProps<typeof PadView>>) {
  const haptics = useSettings((settings) => settings.haptics);
  return (
    <PadView enabled practice haptics={haptics} {...rest} testID="practice"
      onPadGesture={(event) => onGesture(event.nativeEvent.name)} style={StyleSheet.absoluteFill} />
  );
}

// --- quick adjust ---

const LEVEL = 40;
const LENGTH_MS = 240_000;
const ROW = { top: 16, height: 56, gap: 8, side: 16 } as const;
const ROWS = ['quick.pc', 'quick.phone'] as const;

function AdjustPractice({ kind, onGesture }: { kind: 'volume' | 'video' | 'sources'; onGesture: (name: string) => void }) {
  const [area, setArea] = useState({ width: 0, height: 0 });
  const isVideo = kind === 'video';
  const [value, setValue] = useState(isVideo ? LENGTH_MS / 4 : LEVEL);
  const [chosen, setChosen] = useState(0);
  const [aim, setAim] = useState<number | null>(null);
  const start = useRef(value);
  const readout = {
    value: useSharedValue(0), delta: useSharedValue(0), tier: useSharedValue(1), placement: useSharedValue(0),
    out: useSharedValue(-1), isOut: useSharedValue(false),
  };
  const adjust = useMemo(() => {
    if (area.height === 0) return '';
    const about = { src: 'practice', floor: area.height - size.space[2] };
    if (isVideo) return JSON.stringify({ kind: 'video', pos: start.current, len: LENGTH_MS, playing: false, ...about });
    const rows = {
      left: ROW.side, right: area.width - ROW.side,
      at: ROWS.flatMap((_, row) => [topOf(row), topOf(row) + ROW.height]),
    };
    return JSON.stringify({ kind: 'volume', level: LEVEL, ...about, ...(kind === 'sources' && { source: chosen, rows }) });
  }, [area, isVideo, kind, chosen]);
  return (
    <View onLayout={({ nativeEvent: { layout } }: LayoutChangeEvent) => setArea({ width: layout.width, height: layout.height })}
      style={StyleSheet.absoluteFill}>
      <View pointerEvents="none" style={[StyleSheet.absoluteFill, styles.low]}>
        {kind === 'sources' ? ROWS.map((name, row) => (
          <View key={name} style={[styles.source, { top: topOf(row) }, (aim ?? chosen) === row && styles.lit]}>
            <Txt onPad tone={(aim ?? chosen) === row ? 'onText' : 'text'}>{t(name)}</Txt>
          </View>
        )) : <Txt onPad role="title">{isVideo ? clock(value) : t('set.percent', { value: Math.round(value) })}</Txt>}
      </View>
      <RealPad onGesture={onGesture} adjust={adjust} onAdjust={({ nativeEvent: now }) => {
        readout.out.value = now.out;
        if (now.phase === 'cancel_in' || now.phase === 'cancel_out') readout.isOut.value = now.phase === 'cancel_in';
        else if (now.phase === 'start') readout.isOut.value = false;
        if (now.phase.startsWith('source')) {
          const isOver = now.phase !== 'source' && now.phase !== 'source_open';
          setAim(isOver ? null : now.source);
          if ((now.phase === 'source_end' || now.phase === 'source_tap') && now.source < ROWS.length) setChosen(Math.max(0, now.source));
          return;
        }
        if (now.phase === 'end' || now.phase === 'nothing') {
          readout.out.value = -1;
          readout.isOut.value = false;
          setValue(start.current);            // the next try begins where this one did
        } else if (now.phase !== 'refused') setValue(now.value);
      }} />
      {isVideo && <CancelPill readout={readout} />}
    </View>
  );
}

const topOf = (row: number) => ROW.top + row * (ROW.height + ROW.gap);

// --- a live picture and the tab bar ---

const TABS = ['tab.pad', 'tab.pc', 'tab.devret'] as const;
const CELL = 84;
const BAR = 60;

function TouchPractice({ kind, onGesture }: { kind: TouchKind; onGesture: (name: string) => void }) {
  const [touch] = useState(() => new TouchReader(kind));
  const [, redraw] = useState(0);
  const timer = useRef<ReturnType<typeof setTimeout>>(undefined);
  useEffect(() => () => clearTimeout(timer.current), []);
  const read = ({ nativeEvent }: GestureResponderEvent, isEnd = false) => {
    const gone = isEnd ? new Set(nativeEvent.changedTouches.map(({ identifier }) => identifier)) : null;
    const touches = nativeEvent.touches.filter(({ identifier }) => !gone?.has(identifier))
      .map(({ identifier, pageX, pageY }) => ({ id: String(identifier), x: pageX, y: pageY }));
    const name = touch.read(touches, nativeEvent.timestamp);
    if (name !== null) {
      haptic('start');
      onGesture(name);
    }
    redraw((times) => times + 1);
  };
  const begin = (event: GestureResponderEvent) => {
    read(event);
    clearTimeout(timer.current);
    if (kind !== 'bar') return;
    timer.current = setTimeout(() => {
      if (touch.held()) haptic('start');
      redraw((times) => times + 1);
    }, HOLD_MS);
  };
  const fingers = {
    onStartShouldSetResponder: () => true, onResponderTerminationRequest: () => false,
    onTouchStart: begin, onTouchMove: (event: GestureResponderEvent) => read(event),
    onTouchEnd: (event: GestureResponderEvent) => read(event, true), onTouchCancel: (event: GestureResponderEvent) => read(event, true),
  };
  if (kind !== 'bar') {
    return (
      <View testID="practice" {...fingers} style={[StyleSheet.absoluteFill, styles.low, styles.clip]}>
        <View pointerEvents="none" style={[styles.picture, { transform: [{ scale: touch.scale }] }]}>
          <View style={styles.sun} /><View style={styles.hill} />
        </View>
      </View>
    );
  }
  const slid = Math.min(CELL, Math.max(-CELL, touch.slid ?? 0));
  return (
    <View pointerEvents="box-none" style={[StyleSheet.absoluteFill, styles.low]}>
      {touch.isListed && (
        <View pointerEvents="none" style={styles.list}>
          <Txt onPad>{t('sheet.gestures')}</Txt><Txt onPad>{t('sheet.settings')}</Txt>
        </View>
      )}
      <View testID="practice" {...fingers} style={styles.bar}>
        <View pointerEvents="none" style={[styles.bubble, { transform: [{ translateX: CELL + slid }] }]} />
        {TABS.map((name, index) => {
          const isOn = Math.round(1 + slid / CELL) === index;
          return (
            <View key={name} pointerEvents="none" style={styles.tab}>
              <Txt onPad role="small" tone={isOn ? 'onText' : 'text'} numberOfLines={1}>{t(name)}</Txt>
            </View>
          );
        })}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  low: { alignItems: 'center', justifyContent: 'flex-end', paddingBottom: size.space[4] },
  clip: { overflow: 'hidden' },
  source: {
    position: 'absolute', left: ROW.side, right: ROW.side, height: ROW.height, justifyContent: 'center',
    paddingHorizontal: size.space[3], borderRadius: size.card, backgroundColor: colors.pad.group,
  },
  lit: { backgroundColor: colors.pad.text },
  picture: { width: 128, height: 80, borderRadius: size.inner, backgroundColor: colors.pad.secondary, overflow: 'hidden' },
  sun: { position: 'absolute', right: 20, top: 12, width: 20, height: 20, borderRadius: 10, backgroundColor: colors.pad.warning },
  hill: { position: 'absolute', left: 12, right: 40, top: 44, height: 60, borderRadius: size.inner, backgroundColor: colors.pad.connected },
  bar: { flexDirection: 'row', height: BAR, borderRadius: BAR / 2, backgroundColor: colors.pad.group },
  bubble: { position: 'absolute', top: 4, bottom: 4, width: CELL, borderRadius: BAR / 2, backgroundColor: colors.pad.text },
  tab: { width: CELL, alignItems: 'center', justifyContent: 'center' },
  list: { gap: size.space[2], marginBottom: size.space[1], padding: size.space[3], borderRadius: size.card, backgroundColor: colors.pad.group },
});

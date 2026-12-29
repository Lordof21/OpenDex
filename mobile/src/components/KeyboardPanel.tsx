import ArrowDown from 'lucide-react-native/icons/arrow-down';
import ArrowLeft from 'lucide-react-native/icons/arrow-left';
import ArrowRight from 'lucide-react-native/icons/arrow-right';
import ArrowUp from 'lucide-react-native/icons/arrow-up';
import { useEffect, useRef, useState } from 'react';
import { Pressable, ScrollView, StyleSheet, View } from 'react-native';
import { KeyboardEvents, KeyboardStickyView, useKeyboardState, useReanimatedKeyboardAnimation } from 'react-native-keyboard-controller';
import Animated, { useAnimatedStyle } from 'react-native-reanimated';
import { send } from '../bridge';
import { t, type Key as Text } from '../i18n';
import KeyInput from '../native/KeyInputNativeComponent';
import { systemOf, type PcSystem } from '../lib/pcSystem';
import type { KeyName, Modifier } from '../protocol';
import { useLowerRoom } from '../lib/window';
import { canControl, useLink } from '../state/link';
import { size, useTheme } from '../theme';
import type { Icon } from '../ui/Button';
import { Txt } from '../ui/Txt';

/**
 * The answer to a click from before the keyboard was closed does not bring it back. A click after that does, also one into the text
 * box that has had the focus all along: the PC only tells of a click that went into the box.
 */
const STAY_CLOSED_MS = 500;
const FADE_MS = 5_000;
const PANEL = 96;
/** A keyboard that is set free to float takes nothing, or no more than Android's lower bar, from the bottom of the screen. */
const FLOATS = 100;

type Props = {
  open: boolean;
  onClose: () => void;
  password: boolean;
  /** Counts what may have taken the PC's text cursor elsewhere. */
  moved: number;
  /** What is typed can be read in the picture: while the keyboard floats only the keys stand below it. */
  isPicture?: boolean;
};

/** When the panel is open: the user asks for it, or a click on the pad has gone into a text box on the PC. */
export function useKeyboard(isActive: boolean) {
  const canType = useLink(canControl) && isActive;
  // A line that was lost only for a moment brings the keyboard back with it.
  const isOver = useLink((link) => !canControl(link) && link.link !== 'GRACE');
  const caret = useLink((link) => link.caret);
  const [wanted, setWanted] = useState(false);
  const [moved, setMoved] = useState(0);
  const closed = useRef(-Infinity);
  const known = useRef(caret);

  useEffect(() => {
    // One of an earlier click, which this screen finds when it opens, is not a wish to type now.
    if (caret === known.current) return;
    known.current = caret;
    if (caret?.editable && canType && Date.now() - closed.current > STAY_CLOSED_MS) setWanted(true);
  }, [caret]);
  useEffect(() => {
    if (isOver || !isActive) setWanted(false);
  }, [isOver, isActive]);

  const onClose = () => {
    closed.current = Date.now();
    setWanted(false);
  };
  /** Every finished gesture of the pad comes by. */
  const noteGesture = (name: string) => {
    if (/^(tap|double_tap|drag)/.test(name)) setMoved((count) => count + 1);
  };
  const show = () => setWanted(true);
  return { show, panel: { open: wanted && canType, onClose, password: caret?.password ?? false, moved }, noteGesture };
}

/** What the panel takes of a picture while the keyboard floats: one row, above Android's lower bar. Otherwise 0. */
export function useFloatingRow(isOpen: boolean): number {
  const isFloating = useKeyboardState((keyboard) => keyboard.isVisible && keyboard.height < FLOATS);
  const room = useLowerRoom();
  return isOpen && isFloating ? size.space[1] + size.row + 2 * size.space[0] + room : 0;
}

/** Two rows on top of the phone's own keyboard. The field that it writes into is native and not seen. */
export function KeyboardPanel({ open, onClose, password, moved, isPicture = false }: Props) {
  const isFloating = useFloatingRow(open) > 0;
  const room = useLowerRoom();
  const theme = useTheme(true);
  const [typed, setTyped] = useState('');
  const [mods, setMods] = useState<Mods>({});
  const [keys, setKeys] = useState(0);

  useEffect(() => {
    if (!open) return;
    // However it went: Android's back, the keyboard's own arrow, another app.
    const subscription = KeyboardEvents.addListener('keyboardDidHide', onClose);
    return () => {
      subscription.remove();
      setMods({});
    };
    // `onClose` is another function each time and always does the same.
  }, [open]);

  // It goes down with the keyboard, and all the way: otherwise it would stand there alone until that is gone.
  const { progress } = useReanimatedKeyboardAnimation();
  const along = useAnimatedStyle(() => ({ transform: [{ translateY: (PANEL + room) * (1 - progress.value) }] }));

  const release = () => setMods(onlyLocked);
  const sendKey = (key: KeyName) => {
    send({ t: 'key', key, mods: MODIFIERS.filter((mod) => mods[mod]) });
    setKeys((count) => count + 1);
    release();
  };
  const named = (how: How) => MODIFIERS.filter((mod) => mods[mod] === how).join(',');

  return (
    <>
      <KeyInput
        active={open}
        password={password}
        onceMods={named('once')}
        lockedMods={named('locked')}
        moved={moved + keys}
        onPreview={(event) => setTyped(event.nativeEvent.text)}
        onShortcut={release}
        accessibilityLabel={t('keyboard.hint')}
        pointerEvents="none"
        style={styles.unseen}
      />
      {open && (
        <KeyboardStickyView style={styles.panel}>
          <Animated.View testID="keys.panel"
            style={[styles.rows, { backgroundColor: theme.card, paddingBottom: isFloating ? room : 0 }, along]}>
          {!(isFloating && isPicture) && <Preview text={typed} />}
          <ModRow mods={mods} onMod={(mod) => setMods((now) => ({ ...now, [mod]: NEXT[now[mod] ?? 'off'] }))}
            onKey={sendKey} />
          </Animated.View>
        </KeyboardStickyView>
      )}
    </>
  );
}

/** What was typed, for as long as the panel is open. A finished sentence steps back after a while. */
function Preview({ text }: { text: string }) {
  const [isOld, setOld] = useState(false);
  useEffect(() => {
    setOld(false);
    if (!/[.!?…]\s*$/.test(text)) return;
    const timer = setTimeout(() => setOld(true), FADE_MS);
    return () => clearTimeout(timer);
  }, [text]);
  return (
    <Txt role="second" onPad tone={text && !isOld ? 'text' : 'muted'} numberOfLines={1} ellipsizeMode="head"
      style={styles.preview}>
      {text || t('keyboard.hint')}
    </Txt>
  );
}

// --- the row of keys that a phone's keyboard does not have ---

type How = 'once' | 'locked';
type Mods = Partial<Record<Modifier, How>>;

const MODIFIERS: readonly Modifier[] = ['ctrl', 'alt', 'win', 'shift'];
/** One touch is for the next key, a second one holds it down, a third lets go. */
const NEXT = { off: 'once', once: 'locked', locked: undefined } as const;

const onlyLocked = (mods: Mods): Mods =>
  Object.fromEntries(Object.entries(mods).filter(([, how]) => how === 'locked'));

/** What is printed on a PC's keys is the same in every language, but not on every computer. */
const PRINTED = { ctrl: 'Ctrl', alt: 'Alt', win: 'Win', shift: 'Shift' };
const CAPS: Record<PcSystem, Record<Modifier, string>> = {
  windows: PRINTED,
  linux: { ...PRINTED, win: 'Super' },
  macos: { ctrl: '⌃', alt: '⌥', win: '⌘', shift: '⇧' },
};
/** A screen reader has no word for the signs of a Mac. */
const SPOKEN: Partial<Record<PcSystem, Record<Modifier, string>>> = {
  macos: { ctrl: 'Control', alt: 'Option', win: 'Command', shift: 'Shift' },
};
const KEYS: readonly { key: KeyName; cap: string }[] = [{ key: 'tab', cap: 'Tab' }, { key: 'escape', cap: 'Esc' }];
const ARROWS: readonly { key: KeyName; icon: Icon; name: Text }[] = [
  { key: 'left', icon: ArrowLeft, name: 'key.left' },
  { key: 'up', icon: ArrowUp, name: 'key.up' },
  { key: 'down', icon: ArrowDown, name: 'key.down' },
  { key: 'right', icon: ArrowRight, name: 'key.right' },
];

type ModRowProps = { mods: Mods; onMod: (mod: Modifier) => void; onKey: (key: KeyName) => void };

function ModRow({ mods, onMod, onKey }: ModRowProps) {
  const system = useLink(({ state }) => systemOf(state));
  return (
    // Without `always` the first touch would only send the keyboard away.
    <ScrollView horizontal keyboardShouldPersistTaps="always" showsHorizontalScrollIndicator={false}
      contentContainerStyle={styles.row}>
      {MODIFIERS.map((mod) => (
        <Cap key={mod} label={CAPS[system][mod]} says={SPOKEN[system]?.[mod]} how={mods[mod]} onPress={() => onMod(mod)} />
      ))}
      {KEYS.map(({ key, cap }) => <Cap key={key} label={cap} onPress={() => onKey(key)} />)}
      {ARROWS.map(({ key, icon, name }) => <Cap key={key} label={t(name)} icon={icon} onPress={() => onKey(key)} />)}
      <Cap label="Del" onPress={() => onKey('delete')} />
    </ScrollView>
  );
}

type CapProps = { label: string; says?: string; icon?: Icon; how?: How; onPress: () => void };

function Cap({ label, says = label, icon: Sign, how, onPress }: CapProps) {
  const theme = useTheme(true);
  const colour = how ? theme.onText : theme.text;
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={says}
      accessibilityState={{ selected: how !== undefined }}
      accessibilityValue={how === 'locked' ? { text: t('key.locked') } : undefined}
      onPress={onPress}
      style={({ pressed }) => [
        styles.cap, { backgroundColor: how ? theme.text : theme.secondary, opacity: pressed ? 0.6 : 1 }]}
    >
      {Sign ? <Sign size={18} color={colour} /> : <Txt role="second" style={{ color: colour }}>{label}</Txt>}
      <View style={[styles.lock, how === 'locked' && { backgroundColor: colour }]} />
    </Pressable>
  );
}

const styles = StyleSheet.create({
  unseen: { position: 'absolute', width: 1, height: 1, opacity: 0 },
  panel: { position: 'absolute', left: 0, right: 0, bottom: 0 },
  rows: {
    paddingTop: size.space[1],
    borderTopLeftRadius: size.inner, borderTopRightRadius: size.inner,
  },
  preview: { paddingHorizontal: size.space[3] },
  row: { gap: size.space[0], paddingHorizontal: size.space[1], paddingVertical: size.space[0] },
  cap: {
    minWidth: size.row, height: size.row, alignItems: 'center', justifyContent: 'center',
    paddingHorizontal: size.space[1], borderRadius: size.inner,
  },
  lock: { position: 'absolute', bottom: 6, width: 16, height: 2, borderRadius: 1 },
});

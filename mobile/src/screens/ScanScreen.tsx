import { CameraView, useCameraPermissions, type BarcodeScanningResult } from 'expo-camera';
import { useEffect, useRef, useState } from 'react';
import { BackHandler, Linking, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { haptic } from '../bridge';
import { t } from '../i18n';
import { colors, size } from '../theme';
import { Button } from '../ui/Button';
import { Txt } from '../ui/Txt';

type Props = { onLink: (url: string) => void; onClose: () => void };

/** Reads the QR code on the PC's screen. The camera runs only while this is open, and no picture is kept or sent. */
export function ScanScreen({ onLink, onClose }: Props) {
  const { top, bottom } = useSafeAreaInsets();
  const [permission, ask] = useCameraPermissions();
  const [isOther, setOther] = useState(false);
  const isDone = useRef(false);
  const isUnasked = permission !== null && !permission.granted && permission.canAskAgain;

  useEffect(() => {
    if (isUnasked) void ask();
    // Once: who says no reads why it is needed, and asks again with the button.
  }, [permission === null]);
  useEffect(() => {
    const back = BackHandler.addEventListener('hardwareBackPress', () => {
      onClose();
      return true;
    });
    return () => back.remove();
  }, [onClose]);

  const onCode = ({ data }: BarcodeScanningResult) => {
    if (isDone.current) return;                // the camera sees the same code many times a second
    if (!data.startsWith('opendex://pair')) {
      setOther(true);                          // OpenDeX shows another one too, for Android's wireless debugging
      return;
    }
    isDone.current = true;
    haptic('start');
    onLink(data);
  };

  return (
    <View style={styles.screen}>
      {permission?.granted && (
        <CameraView testID="camera" style={StyleSheet.absoluteFill} facing="back"
          barcodeScannerSettings={{ barcodeTypes: ['qr'] }} onBarcodeScanned={onCode} />
      )}
      <View style={[styles.words, { marginTop: top + size.space[3] }]}>
        <Txt onPad role="title" accessibilityRole="header">{t('scan.title')}</Txt>
        <Txt onPad tone={isOther ? 'warning' : 'muted'} accessibilityLiveRegion="polite">
          {t(permission && !permission.granted ? 'scan.permission' : isOther ? 'scan.other' : 'scan.how')}
        </Txt>
      </View>
      {permission?.granted && (
        <View pointerEvents="none" style={styles.frame}>
          {CORNERS.map((corner, index) => <View key={index} style={[styles.corner, corner]} />)}
        </View>
      )}
      <View style={[styles.actions, { marginBottom: bottom + size.space[3] }]}>
        {permission && !permission.granted && (
          <Button onPad kind="primary" label={t('scan.allow')}
            onPress={() => void (permission.canAskAgain ? ask() : Linking.openSettings())} />
        )}
        <Button onPad label={t('action.cancel')} onPress={onClose} />
      </View>
    </View>
  );
}

const FRAME = 240;
const LINE = 4;
const ROUND = size.card;
/** Only the corners: the code itself stays free. */
const CORNERS = [
  { top: 0, left: 0, borderTopWidth: LINE, borderLeftWidth: LINE, borderTopLeftRadius: ROUND },
  { top: 0, right: 0, borderTopWidth: LINE, borderRightWidth: LINE, borderTopRightRadius: ROUND },
  { bottom: 0, left: 0, borderBottomWidth: LINE, borderLeftWidth: LINE, borderBottomLeftRadius: ROUND },
  { bottom: 0, right: 0, borderBottomWidth: LINE, borderRightWidth: LINE, borderBottomRightRadius: ROUND },
] as const;

const styles = StyleSheet.create({
  screen: { flex: 1, justifyContent: 'space-between', backgroundColor: colors.pad.background },
  words: { gap: size.space[1], margin: size.space[3], padding: size.space[3], borderRadius: size.card, backgroundColor: colors.pad.card },
  frame: { width: FRAME, height: FRAME, alignSelf: 'center' },
  corner: { position: 'absolute', width: 40, height: 40, borderColor: colors.pad.text },
  actions: { gap: size.space[1], marginHorizontal: size.space[3] },
});

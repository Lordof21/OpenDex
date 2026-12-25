import { useEffect } from 'react';
import { ActivityIndicator, BackHandler, ScrollView, StyleSheet, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { t } from '../i18n';
import { reasonDetail, reasonText } from '../lib/statusModel';
import { stopPairing, usePairing } from '../state/pairing';
import { size, useTheme } from '../theme';
import { Button } from '../ui/Button';
import { Card } from '../ui/parts';
import { Txt } from '../ui/Txt';

/**
 * How a PC is added: by USB from OpenDeX, or by a QR code that the phone's own camera reads, so that the app needs no
 * camera. `onLeave` is missing while there is no PC to go back to.
 */
export function WelcomeScreen({ onLeave }: { onLeave?: () => void }) {
  const theme = useTheme();
  const { top, bottom } = useSafeAreaInsets();
  const now = usePairing((pairing) => pairing.now);
  const leave = now.step === 'none' ? onLeave : stopPairing;

  useEffect(() => {
    if (!leave) return undefined;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      leave();
      return true;
    });
    return () => subscription.remove();
  }, [leave]);

  return (
    <ScrollView
      style={{ backgroundColor: theme.background }}
      contentContainerStyle={[styles.page, { paddingTop: top + size.space[4], paddingBottom: bottom + size.space[4] }]}
    >
      {now.step === 'none' && (
        <>
          <Txt role="title" accessibilityRole="header">{t('welcome.title')}</Txt>
          <Way title={t('welcome.usb')} how={t('welcome.usb_how')} />
          <Way title={t('welcome.qr')} how={t('welcome.qr_how')} />
        </>
      )}
      {now.step === 'asking' && (
        <View accessibilityLiveRegion="polite" style={styles.middle}>
          {now.digits === null ? (
            <>
              <ActivityIndicator color={theme.muted} />
              <Txt>{t('welcome.asking')}</Txt>
            </>
          ) : (
            <>
              <Txt style={styles.digits}>{now.digits}</Txt>
              <Txt style={styles.centred}>{t('welcome.compare', { digits: now.digits })}</Txt>
            </>
          )}
        </View>
      )}
      {now.step === 'failed' && (
        <View accessibilityLiveRegion="polite" style={styles.middle}>
          <Txt role="title" style={styles.centred}>{reasonText(now.reason)}</Txt>
          <Txt tone="muted" style={styles.centred}>{reasonDetail(now.reason)}</Txt>
        </View>
      )}
      {leave && <Button label={t(now.step === 'asking' ? 'action.cancel' : 'action.close')} onPress={leave} />}
    </ScrollView>
  );
}

function Way({ title, how }: { title: string; how: string }) {
  return (
    <Card>
      <Txt style={styles.way}>{title}</Txt>
      <Txt tone="muted">{how}</Txt>
    </Card>
  );
}

const styles = StyleSheet.create({
  page: { flexGrow: 1, justifyContent: 'center', gap: size.space[3], paddingHorizontal: size.space[4] },
  way: { fontWeight: '600' },
  middle: { alignItems: 'center', gap: size.space[2] },
  digits: { fontSize: 48, lineHeight: 60, fontWeight: '600', fontVariant: ['tabular-nums'], letterSpacing: 6 },
  centred: { textAlign: 'center' },
});

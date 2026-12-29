import { StyleSheet } from 'react-native';
import { t, type Key } from '../i18n';
import { Button } from '../ui/Button';
import { Card } from '../ui/parts';
import { Txt } from '../ui/Txt';

/** What a tab is for when the PC is not there and its own screen has been put away. The pill says what is in the way. */
export function Away({ text, onWhy }: { text: Key; onWhy: () => void }) {
  return (
    <Card>
      <Txt style={styles.text}>{t(text)}</Txt>
      <Button label={t('away.why')} onPress={onWhy} />
    </Card>
  );
}

const styles = StyleSheet.create({ text: { textAlign: 'center' } });

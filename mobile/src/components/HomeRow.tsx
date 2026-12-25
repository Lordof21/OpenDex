import HousePlus from 'lucide-react-native/icons/house-plus';
import { useState } from 'react';
import { addShortcut, snapshot } from '../bridge';
import { t } from '../i18n';
import { Row } from '../ui/parts';

/** Puts OpenDeX on the home screen. Away once it is there; some phones refuse without a word, so it then says where to look. */
export function HomeRow() {
  const [isAsked, setAsked] = useState(false);
  if (!snapshot().app.off_home) return null;
  const ask = () => {
    addShortcut();
    setAsked(true);
  };
  return <Row icon={HousePlus} title={t('home.add')} under={t(isAsked ? 'home.refused' : 'home.how')} onPress={ask} />;
}

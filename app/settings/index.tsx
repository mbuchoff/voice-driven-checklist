import { useRouter } from 'expo-router';
import { useEffect, useMemo } from 'react';

import { useDevicePreferences } from '@/src/features/settings/DevicePreferencesProvider';
import { SettingsScreen } from '@/src/features/settings/SettingsScreen';
import { CueSoundPlayer } from '@/src/services/audio/CueSoundPlayer';
import { createSpeechAdapters } from '@/src/services/speech/createSpeechAdapters';

export default function SettingsRoute() {
  const router = useRouter();
  const { preferences } = useDevicePreferences();
  const { recognition } = useMemo(() => createSpeechAdapters(), []);
  const cues = useMemo(() => new CueSoundPlayer(), []);

  useEffect(() => {
    cues.setFamily(preferences.sound);
  }, [cues, preferences.sound]);

  useEffect(() => () => cues.release(), [cues]);

  return (
    <SettingsScreen
      recognition={recognition}
      onBack={() => router.back()}
      onManageAccounts={() => router.push('/settings/account')}
      previewSound={(sound, action) => {
        cues.setFamily(sound);
        void cues.play(action);
      }}
    />
  );
}

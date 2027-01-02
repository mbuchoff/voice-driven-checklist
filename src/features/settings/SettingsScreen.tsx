import { useEffect, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';

import { Icon, type IconName } from '@/src/components/Icon';
import { ScreenBackground } from '@/src/components/ScreenBackground';
import { SettingsCard } from '@/src/components/SettingsCard';
import { SettingsTopBar } from '@/src/components/SettingsTopBar';
import { notify } from '@/src/components/confirm';
import { useDatabase } from '@/src/db/DatabaseProvider';
import {
  useAccount,
  type AccountContextValue,
} from '@/src/features/account/AccountProvider';
import { parseBackup, serializeBackup } from '@/src/features/routines/backup';
import {
  exportBackupFile,
  pickBackupFile,
} from '@/src/features/routines/backupIO';
import {
  exportAllRoutines,
  importRoutines,
} from '@/src/features/routines/repository';
import {
  SOUND_OPTIONS,
  type CueAction,
} from '@/src/services/audio/cues';
import type { SpeechRecognitionAdapter } from '@/src/services/speech/adapters';
import {
  checkListening,
  openListeningSettings,
  requestListening,
  type ListeningRecovery,
} from '@/src/services/speech/listening';
import { canRestoreListeningPermission, LISTENING_ISSUE_TEXT } from '@/src/services/speech/listeningIssue';
import { useTheme } from '@/src/theme/useTheme';

import { useDevicePreferences } from './DevicePreferencesProvider';
import type { SoundPreference, ThemePreference } from './preferences';

type AudibleSound = Exclude<SoundPreference, 'quiet'>;

export function SettingsScreen({
  onBack,
  onManageAccounts,
  previewSound,
  recognition,
}: {
  recognition: SpeechRecognitionAdapter;
  onBack: () => void;
  onManageAccounts: () => void;
  previewSound?: (sound: AudibleSound, action: Extract<CueAction, 'next'>) => void;
}) {
  return (
    <SettingsContent
      account={useAccount()}
      onBack={onBack}
      onManageAccounts={onManageAccounts}
      previewSound={previewSound}
      recognition={recognition}
    />
  );
}

export function SettingsContent({
  account,
  onBack,
  onManageAccounts,
  previewSound = () => undefined,
  recognition,
}: {
  account: AccountContextValue;
  recognition: SpeechRecognitionAdapter;
  onBack: () => void;
  onManageAccounts: () => void;
  previewSound?: (sound: AudibleSound, action: Extract<CueAction, 'next'>) => void;
}) {
  const database = useDatabase();
  const theme = useTheme();
  const { preferences, setTheme, setSound } = useDevicePreferences();
  const [busy, setBusy] = useState(false);
  const busyRef = useRef(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<unknown>) => {
    if (busyRef.current) return;
    busyRef.current = true;
    setBusy(true);
    setError(null);
    try {
      await action();
    } catch (reason) {
      setError(
        reason instanceof Error
          ? reason.message
          : 'That setting could not be changed.',
      );
    } finally {
      busyRef.current = false;
      setBusy(false);
    }
  };

  const exportBackup = async () => {
    try {
      const inputs = await exportAllRoutines(database);
      if (inputs.length === 0) {
        await notify('Nothing to export', 'Create a routine first.');
        return;
      }
      await exportBackupFile(
        serializeBackup(inputs),
        'voice-checklist-backup.json',
      );
    } catch (reason) {
      await notify(
        'Export failed',
        reason instanceof Error
          ? reason.message
          : 'Could not export your routines.',
      );
    }
  };

  const importBackup = async () => {
    try {
      const text = await pickBackupFile();
      if (text == null) return;
      const inputs = parseBackup(text);
      const count = await importRoutines(database, inputs);
      await notify(
        'Import complete',
        count === 1 ? '1 routine added.' : `${count} routines added.`,
      );
    } catch (reason) {
      await notify(
        'Import failed',
        reason instanceof Error
          ? reason.message
          : 'Could not import that file.',
      );
    }
  };

  const selectTheme = (value: ThemePreference) => {
    void run(() => setTheme(value));
  };

  const selectSound = (value: SoundPreference) => {
    void run(async () => {
      await setSound(value);
      if (value !== 'quiet') previewSound(value, 'next');
    });
  };

  const googleIdentity = account.state.status === 'google'
    ? account.state.identity
    : null;
  const googleName = googleIdentity?.displayName || googleIdentity?.email || 'Gmail account';

  return (
    <SafeAreaView
      edges={['top', 'left', 'right']}
      testID="settings-safe-area"
      style={{ flex: 1, backgroundColor: theme.background }}
    >
      <ScreenBackground variant="settings" />
      <SettingsTopBar
        backLabel="Back to my routines"
        onBack={onBack}
        title="SETTINGS"
      />
      <ScrollView
        testID="settings-scroll"
        style={{ backgroundColor: 'transparent' }}
        contentContainerStyle={{ padding: 20, paddingTop: 0, paddingBottom: 44, gap: 14 }}
      >
      <View style={{ paddingTop: 38, paddingBottom: 26 }}>
        <Text
          style={{ color: theme.accentDark, fontSize: 12, fontWeight: '800', letterSpacing: 1.56, marginBottom: 8 }}
        >
          MAKE IT YOURS
        </Text>
        <Text style={{ color: theme.text, fontSize: 40, lineHeight: 42, fontWeight: '700', letterSpacing: -2.2, marginBottom: 8 }}>
          Settings
        </Text>
        <Text style={{ color: theme.textMuted, fontSize: 14, lineHeight: 21 }}>
          Appearance, sounds, your routine data, and account.
        </Text>
      </View>

      <SettingsCard>
        <SectionHeading eyebrow="APPEARANCE" title="Theme" note="DEFAULT: SYSTEM" />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <ChoiceCard
            label="System"
            detail="Match this device"
            icon="monitor"
            iconTestID="theme-system-icon"
            selected={preferences.theme === 'system'}
            disabled={busy}
            onPress={() => selectTheme('system')}
          />
          <ChoiceCard
            label="Light"
            detail="Warm and bright"
            icon="sun"
            iconTestID="theme-light-icon"
            selected={preferences.theme === 'light'}
            disabled={busy}
            onPress={() => selectTheme('light')}
          />
          <ChoiceCard
            label="Dark"
            detail="Deep forest"
            icon="moon"
            iconTestID="theme-dark-icon"
            selected={preferences.theme === 'dark'}
            disabled={busy}
            onPress={() => selectTheme('dark')}
          />
        </View>
      </SettingsCard>

      <SettingsCard>
        <SectionHeading eyebrow="PLAYBACK" title="Step sounds" note="TAP TO PREVIEW" />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
          {SOUND_OPTIONS.map((option) => (
            <SoundChoice
              key={option.id}
              label={option.label}
              detail={option.detail}
              selected={preferences.sound === option.id}
              quiet={option.id === 'quiet'}
              disabled={busy}
              onPress={() => selectSound(option.id)}
            />
          ))}
        </View>
      </SettingsCard>

      <ListeningCard recognition={recognition} disabled={busy} />

      <SettingsCard>
        <SectionHeading eyebrow="YOUR DATA" title="Backup & restore" />
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <ActionButton
            label="Export backup"
            icon="upload"
            disabled={busy}
            onPress={() => void run(exportBackup)}
          />
          <ActionButton
            label="Import backup"
            icon="download"
            disabled={busy}
            onPress={() => void run(importBackup)}
          />
        </View>
      </SettingsCard>

      <SettingsCard>
        <SectionHeading eyebrow="ACCOUNT" title="Switch account" note="CHANGES IMMEDIATELY" />
        <View style={{ gap: 8 }}>
          {googleIdentity ? (
            <AccountChoice
              initials={initialsFor(googleName)}
              name={googleName}
              detail={googleIdentity.email ?? 'Gmail'}
              selected
              disabled={busy}
              onPress={() => undefined}
            />
          ) : null}
          <AccountChoice
            initials="VC"
            name="This device"
            detail="Local routine library"
            selected={account.state.status === 'local'}
            disabled={busy}
            onPress={() => {
              if (account.state.status !== 'local') void run(account.selectLocal);
            }}
          />
          {account.state.status === 'local' ? (
            <AccountChoice
              initials="G"
              name="Add Gmail account"
              detail="Continue with Google"
              selected={false}
              disabled={busy}
              onPress={() => void run(account.signIn)}
            />
          ) : null}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Manage accounts"
            disabled={busy}
            onPress={onManageAccounts}
            style={{ minHeight: 48, alignItems: 'center', justifyContent: 'center' }}
          >
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4 }}>
              <Text style={{ color: theme.primary, fontWeight: '700', fontSize: 13 }}>
                Manage accounts
              </Text>
              <Icon name="arrowRight" color={theme.primary} size={16} />
            </View>
          </Pressable>
        </View>
      </SettingsCard>

      {error ? (
        <Text accessibilityRole="alert" style={{ color: theme.danger }}>
          {error}
        </Text>
      ) : null}
      </ScrollView>
    </SafeAreaView>
  );
}

function ListeningCard({ recognition, disabled }: { recognition: SpeechRecognitionAdapter; disabled: boolean }) {
  const theme = useTheme();
  const { preferences: { listening }, setListening } = useDevicePreferences();
  const [recovery, setRecovery] = useState<ListeningRecovery & { retryBrowserMicrophone?: boolean }>({
    issue: null, offerAndroidSettings: false,
  });
  const { issue, offerAndroidSettings, retryBrowserMicrophone } = recovery;
  const checksAccess = listening || issue !== null;
  const [error, setError] = useState<string | null>(null);
  const [changing, setChanging] = useState(false);
  const changingRef = useRef(false);
  const revision = useRef(0);

  useEffect(() => {
    if (!checksAccess) return;
    const refresh = async () => {
      if (changingRef.current) return;
      const version = ++revision.current;
      const current = await checkListening(recognition).catch(() => 'recognizer' as const);
      if (version !== revision.current) return;
      setRecovery((previous) => {
        // Keep the explicit browser warning. A supported check that still needs
        // permission permits another Allow without prompting on its own.
        if (previous.issue === 'browser-microphone' && (current === 'microphone' || current === 'browser-microphone')) {
          const retryBrowserMicrophone = current === 'microphone';
          return previous.retryBrowserMicrophone === retryBrowserMicrophone ? previous : { ...previous, retryBrowserMicrophone };
        }
        if (previous.issue === current) return previous;
        if (current === 'listening-channel') return { issue: current, offerAndroidSettings: true };
        return { issue: current, offerAndroidSettings: false };
      });
    };
    void refresh();
    const app = AppState.addEventListener('change', (state) => {
      if (state === 'active') void refresh();
    });
    return () => {
      revision.current += 1;
      app.remove();
    };
  }, [checksAccess, recognition]);

  async function choose(next: boolean) {
    if (changingRef.current || (!next && !listening)) return;
    changingRef.current = true;
    revision.current += 1;
    setChanging(true);
    setError(null);
    try {
      if (!next) {
        await setListening(false);
        setRecovery({ issue: null, offerAndroidSettings: false });
        return;
      }
      const result = await requestListening(recognition);
      const retryBrowserMicrophone = result.issue === 'browser-microphone' &&
        await checkListening(recognition).catch(() => null) === 'microphone';
      setRecovery({ ...result, retryBrowserMicrophone });
      if (!result.issue && !listening) await setListening(true);
    } catch {
      setError('Listening couldn’t be changed. Try again.');
    } finally {
      changingRef.current = false;
      setChanging(false);
    }
  }

  return (
    <SettingsCard>
      <SectionHeading eyebrow="VOICE" title="Listening" />
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <ChoiceCard
          label="Off"
          detail="Buttons only; no microphone"
          strongDetail
          icon="mic"
          selected={!listening}
          disabled={disabled || changing}
          onPress={() => void choose(false)}
        />
        <ChoiceCard
          label="On"
          detail={'Say "next", "previous", "repeat"'}
          strongDetail
          icon="mic"
          selected={listening}
          disabled={disabled || changing || listening}
          onPress={() => void choose(true)}
        />
      </View>
      <Text style={{ color: theme.textMuted, fontSize: 12 }}>
        For every routine and step. Voice Checklist asks for the microphone when you turn Listening On or choose Allow to restore access.
      </Text>
      {issue || error ? (
        <Text accessibilityRole="alert" style={{ color: theme.danger }}>
          {error ?? (issue ? LISTENING_ISSUE_TEXT[issue] : null)}
        </Text>
      ) : null}
      {offerAndroidSettings ? (
        <ActionButton
          label="Open Android settings"
          icon="settings"
          disabled={disabled || changing}
          onPress={() => {
            void openListeningSettings(issue).catch(() => setError('Couldn’t open Android settings.'));
          }}
        />
      ) : null}
      {listening && issue !== 'listening-channel' && (canRestoreListeningPermission(issue) || retryBrowserMicrophone) ? (
        <ActionButton label="Allow" icon="mic" disabled={disabled || changing} onPress={() => void choose(true)} />
      ) : null}
    </SettingsCard>
  );
}

function SectionHeading({
  eyebrow,
  title,
  note,
}: {
  eyebrow: string;
  title: string;
  note?: string;
}) {
  const theme = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 12 }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={{ color: theme.accentDark, fontSize: 9, fontWeight: '800', letterSpacing: 1.2 }}>
          {eyebrow}
        </Text>
        <Text accessibilityRole="header" style={{ color: theme.text, fontSize: 18, fontWeight: '700', letterSpacing: -0.4 }}>
          {title}
        </Text>
      </View>
      {note ? (
        <Text style={{ color: theme.textFaint, fontSize: 9, fontWeight: '700', marginTop: 13 }}>
          {note}
        </Text>
      ) : null}
    </View>
  );
}

function ChoiceCard({
  label,
  detail,
  icon,
  iconTestID,
  strongDetail = false,
  selected,
  disabled,
  onPress,
}: {
  label: string;
  detail: string;
  icon: IconName;
  iconTestID?: string;
  strongDetail?: boolean;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${detail}`}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        flex: 1,
        minHeight: 92,
        borderWidth: selected ? 2 : 1,
        borderColor: selected ? theme.primary : theme.border,
        backgroundColor: selected ? theme.surfaceAlt : theme.surfaceSoft,
        borderRadius: 15,
        padding: 9,
        alignItems: 'center',
        justifyContent: 'center',
        gap: 4,
      }}
    >
      <Icon name={icon} color={theme.primary} size={21} testID={iconTestID} />
      <Text style={{ color: theme.text, fontWeight: '700', fontSize: 11 }}>{label}</Text>
      <Text style={{ color: strongDetail ? theme.text : theme.textMuted, fontSize: 9, textAlign: 'center' }}>{detail}</Text>
    </Pressable>
  );
}

function SoundChoice({
  label,
  detail,
  selected,
  quiet,
  disabled,
  onPress,
}: {
  label: string;
  detail: string;
  selected: boolean;
  quiet: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${label}. ${detail}`}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        width: '48%',
        minHeight: 68,
        borderWidth: selected ? 2 : 1,
        borderColor: selected ? theme.accent : theme.border,
        backgroundColor: selected ? theme.accentSoft : theme.surfaceSoft,
        borderRadius: 15,
        padding: 9,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 8,
      }}
    >
      <View
        style={{
          width: 34,
          height: 34,
          borderRadius: 17,
          backgroundColor: theme.surfaceAlt,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        {quiet ? (
          <Text style={{ color: theme.primary }}>—</Text>
        ) : (
          <Icon name="sound" color={theme.primary} size={15} />
        )}
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.text, fontWeight: '700', fontSize: 11 }}>{label}</Text>
        <Text style={{ color: theme.textMuted, fontSize: 9 }}>{detail}</Text>
      </View>
    </Pressable>
  );
}

function ActionButton({
  label,
  icon,
  disabled,
  onPress,
}: {
  label: string;
  icon: IconName;
  disabled: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        flex: 1,
        minHeight: 62,
        borderWidth: 1,
        borderColor: theme.border,
        backgroundColor: theme.surfaceSoft,
        borderRadius: 16,
        padding: 12,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 8,
      }}
    >
      <Icon name={icon} color={theme.primary} size={18} />
      <Text style={{ color: theme.text, fontWeight: '700', fontSize: 12 }}>{label}</Text>
    </Pressable>
  );
}

function AccountChoice({
  initials,
  name,
  detail,
  selected,
  disabled,
  onPress,
}: {
  initials: string;
  name: string;
  detail: string;
  selected: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  const theme = useTheme();
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${name}. ${detail}${selected ? '. Selected' : ''}`}
      accessibilityState={{ selected, disabled }}
      disabled={disabled}
      onPress={onPress}
      style={{
        minHeight: 62,
        borderWidth: selected ? 2 : 1,
        borderColor: selected ? theme.primary : theme.border,
        backgroundColor: selected ? theme.surfaceAlt : theme.surfaceSoft,
        borderRadius: 15,
        padding: 10,
        flexDirection: 'row',
        alignItems: 'center',
        gap: 12,
      }}
    >
      <View
        style={{
          width: 40,
          height: 40,
          borderTopLeftRadius: 13,
          borderTopRightRadius: 13,
          borderBottomRightRadius: 13,
          borderBottomLeftRadius: 5,
          backgroundColor: theme.primary,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={{ color: theme.onPrimary, fontWeight: '800', fontSize: 11 }}>{initials}</Text>
      </View>
      <View style={{ flex: 1 }}>
        <Text style={{ color: theme.text, fontWeight: '700', fontSize: 13 }}>{name}</Text>
        <Text style={{ color: theme.textMuted, fontSize: 10 }}>{detail}</Text>
      </View>
      {selected ? (
        <View
          style={{
            width: 24,
            height: 24,
            borderRadius: 12,
            backgroundColor: theme.primary,
            alignItems: 'center',
            justifyContent: 'center',
          }}
        >
          <Icon name="check" color={theme.onPrimary} size={14} />
        </View>
      ) : null}
    </Pressable>
  );
}

function initialsFor(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((part) => part[0]?.toUpperCase())
    .join('');
}

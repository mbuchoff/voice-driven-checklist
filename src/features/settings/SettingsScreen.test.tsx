import notifee, { AuthorizationStatus } from '@notifee/react-native';
import { act, fireEvent, screen, waitFor } from '@testing-library/react-native';
import { Alert, AppState, Platform, type AppStateStatus } from 'react-native';

import { runMigrations } from '@/src/db/migrations';
import type { AccountContextValue } from '@/src/features/account/AccountProvider';
import type { AccountState } from '@/src/features/account/types';
import { serializeBackup } from '@/src/features/routines/backup';
import {
  exportBackupFile,
  pickBackupFile,
} from '@/src/features/routines/backupIO';
import { createRoutine, listRoutines } from '@/src/features/routines/repository';
import { FakeSpeechRecognitionAdapter } from '@/src/services/speech/fakes';
import { createTestDatabase } from '@/src/test/createTestDatabase';
import { renderWithDatabase } from '@/src/test/renderWithDatabase';

import { DevicePreferencesProvider } from './DevicePreferencesProvider';
import { MemoryDevicePreferenceStore, SqliteDevicePreferenceStore, type DevicePreferenceStore } from './preferences';
import { SettingsContent } from './SettingsScreen';

jest.mock(
  '@/src/features/routines/backupIO',
  () => ({
    exportBackupFile: jest.fn(),
    pickBackupFile: jest.fn(),
  }),
  { virtual: true },
);

const exportBackupFileMock = exportBackupFile as jest.MockedFunction<
  typeof exportBackupFile
>;
const pickBackupFileMock = pickBackupFile as jest.MockedFunction<
  typeof pickBackupFile
>;

function mockAndroidListeningPermissions() {
  const platform = Object.getOwnPropertyDescriptors(Platform);
  Object.defineProperty(Platform, 'OS', { configurable: true, value: 'android' });
  Object.defineProperty(Platform, 'Version', { configurable: true, value: 33 });
  const changes = new Set<(state: AppStateStatus) => void>();
  const blurs = new Set<(state: AppStateStatus) => void>();
  const appState = Object.getOwnPropertyDescriptor(AppState, 'addEventListener')!;
  const listen: typeof AppState.addEventListener = (event, listener) => {
    if (event === 'change') changes.add(listener);
    if (event === 'blur') blurs.add(listener);
    return { remove: () => {
      changes.delete(listener);
      blurs.delete(listener);
    } };
  };
  Object.defineProperty(AppState, 'addEventListener', { configurable: true, value: listen });
  const settings = jest.mocked(notifee.getNotificationSettings);
  const request = jest.mocked(notifee.requestPermission);
  const notifications = (status: AuthorizationStatus) => {
    const result = { authorizationStatus: status } as Awaited<ReturnType<typeof notifee.getNotificationSettings>>;
    settings.mockResolvedValue(result);
    request.mockResolvedValue(result);
    return result;
  };
  const regainFocus = () => { for (const listener of changes) listener('active'); };
  return {
    request,
    notifications,
    lossOfFocus: () => {
      for (const listener of blurs) listener('background');
      for (const listener of changes) listener('background');
    },
    regainFocus,
    returnFromSettings: () => act(async () => { regainFocus(); }),
    restore: () => {
      Object.defineProperty(AppState, 'addEventListener', appState);
      Object.defineProperties(Platform, { OS: platform.OS, Version: platform.Version });
      settings.mockReset();
      request.mockReset();
    },
  };
}

function accountValue(
  state: AccountState,
  overrides: Partial<AccountContextValue> = {},
): AccountContextValue {
  return {
    state,
    selectLocal: jest.fn(async () => undefined),
    signIn: jest.fn(async () => 'completed'),
    switchGoogleAccount: jest.fn(async () => 'completed'),
    retryAuthentication: jest.fn(async () => 'completed'),
    deleteAccount: jest.fn(async () => undefined),
    ...overrides,
  };
}

async function renderSettings({
  account = accountValue({ status: 'local' }),
  store = new MemoryDevicePreferenceStore(),
  onBack = jest.fn(),
  onManageAccounts = jest.fn(),
  previewSound = jest.fn(),
  recognition = new FakeSpeechRecognitionAdapter(),
  database,
}: {
  account?: AccountContextValue;
  recognition?: FakeSpeechRecognitionAdapter;
  store?: DevicePreferenceStore;
  database?: ReturnType<typeof createTestDatabase>;
  onBack?: () => void;
  onManageAccounts?: () => void;
  previewSound?: (sound: 'chime' | 'wood' | 'ping', action: 'next') => void;
} = {}) {
  database ??= createTestDatabase();
  await runMigrations(database);
  return {
    ...(await renderWithDatabase(
      <DevicePreferencesProvider store={store}>
        <SettingsContent
          account={account}
          recognition={recognition}
          onBack={onBack}
          onManageAccounts={onManageAccounts}
          previewSound={previewSound}
        />
      </DevicePreferencesProvider>,
      { database },
    )),
    account,
    database,
    onBack,
    onManageAccounts,
    previewSound,
    store,
  };
}

describe('SettingsContent', () => {
  beforeEach(() => {
    exportBackupFileMock.mockReset();
    exportBackupFileMock.mockResolvedValue(undefined);
    pickBackupFileMock.mockReset();
    pickBackupFileMock.mockResolvedValue(null);
  });

  it('selecting On and refusing microphone access leaves Listening Off with an explanation', async () => {
    const recognition = new FakeSpeechRecognitionAdapter();
    recognition.setPermissionResult('denied');
    const { store } = await renderSettings({ recognition });

    fireEvent.press(screen.getByRole('button', { name: /say "next"/i }));
    expect(await screen.findByText(/allow the microphone/i)).toBeOnTheScreen();
    await expect(store.load()).resolves.toMatchObject({ listening: false });
  });

  it('after microphone access is lost, Listening stays On and a successful Allow removes the warning', async () => {
    const recognition = new FakeSpeechRecognitionAdapter();
    recognition.setPermissionResult('denied');
    const store = new MemoryDevicePreferenceStore();
    await store.saveListening(true);
    await renderSettings({ recognition, store });

    const allow = await screen.findByRole('button', { name: 'Allow' });
    await expect(store.load()).resolves.toMatchObject({ listening: true });
    recognition.setPermissionResult('granted');
    await act(async () => fireEvent.press(allow));
    expect(screen.queryByRole('alert')).toBeNull();
    await expect(store.load()).resolves.toMatchObject({ listening: true });
  });

  it('offers Android settings alongside On after a first notification refusal', async () => {
    const android = mockAndroidListeningPermissions();
    const denied = android.notifications(AuthorizationStatus.DENIED);
    android.request.mockImplementationOnce(async () => {
      android.lossOfFocus();
      return denied;
    });
    try {
      const { store } = await renderSettings();
      const on = screen.getByRole('button', { name: /^on\./i });
      await act(async () => fireEvent.press(on));

      expect(screen.getByRole('alert')).toHaveTextContent(/allow notifications/i);
      expect(screen.getByRole('button', { name: 'Open Android settings' })).toBeOnTheScreen();
      expect(screen.getByRole('button', { name: /^on\./i, disabled: false })).toBeOnTheScreen();
      expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
      await expect(store.load()).resolves.toMatchObject({ listening: false });
    } finally {
      android.restore();
    }
  });

  it('offers Allow and Android settings after closing the microphone dialog with Back', async () => {
    const android = mockAndroidListeningPermissions();
    android.notifications(AuthorizationStatus.AUTHORIZED);
    const recognition = new FakeSpeechRecognitionAdapter();
    recognition.setPermissionResult('denied');
    const request = jest.spyOn(recognition, 'requestPermissionsIfNeeded').mockImplementationOnce(async () => {
      android.lossOfFocus();
      android.regainFocus();
      return 'denied';
    });
    const store = new MemoryDevicePreferenceStore();
    await store.saveListening(true);
    try {
      await renderSettings({ recognition, store });
      await act(async () => fireEvent.press(await screen.findByRole('button', { name: 'Allow' })));

      expect(screen.getByRole('alert')).toHaveTextContent(/allow the microphone/i);
      expect(screen.getByRole('button', { name: 'Open Android settings' })).toBeOnTheScreen();
      recognition.setPermissionResult('granted');
      await act(async () => fireEvent.press(screen.getByRole('button', { name: 'Allow' })));
      expect(request).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('alert')).toBeNull();
    } finally {
      android.restore();
    }
  });

  it('offers a way to restore permanently refused notifications found on arrival', async () => {
    const android = mockAndroidListeningPermissions();
    const denied = android.notifications(AuthorizationStatus.DENIED);
    android.request.mockImplementationOnce(async () => {
      android.lossOfFocus();
      return denied;
    });
    const store = new MemoryDevicePreferenceStore();
    await store.saveListening(true);
    try {
      await renderSettings({ store });
      const allow = await screen.findByRole('button', { name: 'Allow' });
      expect(android.request).not.toHaveBeenCalled();
      expect(screen.queryByRole('button', { name: 'Open Android settings' })).toBeNull();

      await act(async () => fireEvent.press(allow));
      const settings = screen.getByRole('button', { name: 'Open Android settings' });
      expect(screen.getByRole('button', { name: 'Allow' })).toBeOnTheScreen();
      await act(async () => fireEvent.press(settings));
      expect(notifee.openNotificationSettings).toHaveBeenCalledWith(undefined);

      android.notifications(AuthorizationStatus.AUTHORIZED);
      await android.returnFromSettings();
      expect(screen.queryByRole('button', { name: 'Open Android settings' })).toBeNull();
      expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(android.request).toHaveBeenCalledTimes(1);
      await expect(store.load()).resolves.toMatchObject({ listening: true });
    } finally {
      android.restore();
    }
  });

  it('selecting On leaves Listening Off when speech recognition is unavailable', async () => {
    const recognition = new FakeSpeechRecognitionAdapter();
    recognition.setAvailable(false);
    const { store } = await renderSettings({ recognition });

    fireEvent.press(screen.getByRole('button', { name: /say "next"/i }));
    expect(await screen.findByText(/speech recognition isn’t available/i)).toBeOnTheScreen();
    await expect(store.load()).resolves.toMatchObject({ listening: false });
  });

  it('keeps Listening Off and explains unconfirmed browser microphone access after selecting On', async () => {
    const os = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'web' });
    const recognition = new FakeSpeechRecognitionAdapter();
    recognition.setPermissionResult('denied');
    jest.spyOn(recognition, 'requestPermissionsIfNeeded').mockResolvedValue('unavailable');
    try {
      const { store } = await renderSettings({ recognition });
      await act(async () => fireEvent.press(screen.getByRole('button', { name: /^on\./i })));

      expect(screen.getByRole('alert')).toHaveTextContent(/couldn’t confirm microphone access in this browser/i);
      await expect(store.load()).resolves.toMatchObject({ listening: false });
    } finally {
      Object.defineProperty(Platform, 'OS', os);
    }
  });

  it('saved Listening On can retry Allow after a failed browser microphone request and clears the warning on success', async () => {
    const os = Object.getOwnPropertyDescriptor(Platform, 'OS')!;
    Object.defineProperty(Platform, 'OS', { configurable: true, value: 'web' });
    let onAppStateChange: ((state: AppStateStatus) => void) | undefined;
    const appState = Object.getOwnPropertyDescriptor(AppState, 'addEventListener')!;
    const listen: typeof AppState.addEventListener = (event, listener) => {
      if (event === 'change') onAppStateChange = listener;
      return { remove: () => { onAppStateChange = undefined; } };
    };
    Object.defineProperty(AppState, 'addEventListener', { configurable: true, value: listen });
    const returnToSettings = () => act(async () => { onAppStateChange?.('active'); });
    const store = new MemoryDevicePreferenceStore();
    await store.saveListening(true);
    const recognition = new FakeSpeechRecognitionAdapter();
    recognition.setPermissionResult('denied');
    const request = jest.spyOn(recognition, 'requestPermissionsIfNeeded').mockResolvedValueOnce('unavailable');
    try {
      await renderSettings({ recognition, store });
      await act(async () => fireEvent.press(await screen.findByRole('button', { name: 'Allow' })));
      expect(screen.getByRole('alert')).toHaveTextContent(/couldn’t confirm microphone access in this browser/i);
      await returnToSettings();
      expect(screen.getByRole('button', { name: 'Allow' })).toBeOnTheScreen();

      recognition.setPermissionResult('unavailable');
      await returnToSettings();
      expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
      recognition.setPermissionResult('denied');
      await returnToSettings();
      const retry = screen.getByRole('button', { name: 'Allow' });
      expect(request).toHaveBeenCalledTimes(1);

      recognition.setPermissionResult('granted');
      await act(async () => fireEvent.press(retry));
      expect(request).toHaveBeenCalledTimes(2);
      expect(screen.queryByRole('alert')).toBeNull();
      await expect(store.load()).resolves.toMatchObject({ listening: true });
    } finally {
      Object.defineProperty(AppState, 'addEventListener', appState);
      Object.defineProperty(Platform, 'OS', os);
    }
  });

  it('clears the Android settings link on return after notifications are restored while Listening stays Off', async () => {
    const android = mockAndroidListeningPermissions();
    android.notifications(AuthorizationStatus.DENIED);
    try {
      const { store } = await renderSettings();
      await act(async () => fireEvent.press(screen.getByRole('button', { name: /^on\./i })));
      const settings = await screen.findByRole('button', { name: 'Open Android settings' });
      await act(async () => fireEvent.press(settings));
      expect(notifee.openNotificationSettings).toHaveBeenCalledWith(undefined);

      android.notifications(AuthorizationStatus.AUTHORIZED);
      await android.returnFromSettings();
      expect(screen.queryByRole('button', { name: 'Open Android settings' })).toBeNull();
      expect(screen.queryByRole('alert')).toBeNull();
      expect(screen.getByRole('button', { name: /^off\./i, selected: true })).toBeOnTheScreen();
      expect(android.request).toHaveBeenCalledTimes(1);
      await expect(store.load()).resolves.toMatchObject({ listening: false });
    } finally {
      android.restore();
    }
  });

  it('offers only Android settings for a blocked listening channel while keeping Listening On', async () => {
    const android = mockAndroidListeningPermissions();
    android.notifications(AuthorizationStatus.AUTHORIZED);
    const channel = jest.mocked(notifee.getChannel);
    channel.mockResolvedValue({ id: 'voice-checklist-listening', name: 'Voice checklist listening', blocked: true });
    const store = new MemoryDevicePreferenceStore();
    await store.saveListening(true);
    try {
      await renderSettings({ store });
      const settings = await screen.findByRole('button', { name: 'Open Android settings' });
      expect(screen.queryByRole('button', { name: 'Allow' })).toBeNull();
      await act(async () => fireEvent.press(settings));
      expect(notifee.openNotificationSettings).toHaveBeenCalledWith('voice-checklist-listening');
      expect(android.request).not.toHaveBeenCalled();
      await expect(store.load()).resolves.toMatchObject({ listening: true });
    } finally {
      channel.mockReset();
      android.restore();
    }
  });

  it('saves Listening On only after microphone and notification grants and remembers Off after reopening Settings', async () => {
    const android = mockAndroidListeningPermissions();
    const database = createTestDatabase();
    const store = new SqliteDevicePreferenceStore(database);
    try {
      const denied = android.notifications(AuthorizationStatus.DENIED);
      let finishRequest: (result: typeof denied) => void = () => {};
      android.request.mockImplementationOnce(() => new Promise((resolve) => { finishRequest = resolve; }));
      const initial = await renderSettings({ database, store });

      fireEvent.press(screen.getByRole('button', { name: /^on\./i }));
      await waitFor(() => expect(android.request).toHaveBeenCalledTimes(1));
      await expect(store.load()).resolves.toMatchObject({ listening: false });
      await act(async () => finishRequest(denied));
      expect(screen.getByRole('alert')).toHaveTextContent(/allow notifications/i);
      await expect(store.load()).resolves.toMatchObject({ listening: false });

      android.notifications(AuthorizationStatus.AUTHORIZED);
      await act(async () => fireEvent.press(screen.getByRole('button', { name: /^on\./i })));
      await expect(store.load()).resolves.toMatchObject({ listening: true });
      initial.unmount();
      const afterOn = await renderSettings({ database, store: new SqliteDevicePreferenceStore(database) });
      expect(screen.getByRole('button', { name: /^on\./i, selected: true })).toBeOnTheScreen();

      await act(async () => fireEvent.press(screen.getByRole('button', { name: /^off\./i })));
      await expect(store.load()).resolves.toMatchObject({ listening: false });
      afterOn.unmount();
      await renderSettings({ database, store: new SqliteDevicePreferenceStore(database) });
      expect(screen.getByRole('button', { name: /^off\./i, selected: true })).toBeOnTheScreen();
    } finally {
      android.restore();
    }
  });

  it('offers device theme, step sound, backup, and account settings', async () => {
    await renderSettings();

    expect(screen.getByRole('header', { name: /theme/i })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: /step sounds/i })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: /backup.*restore/i })).toBeOnTheScreen();
    expect(screen.getByRole('header', { name: /switch account/i })).toBeOnTheScreen();
    expect(screen.queryByRole('button', { name: /preview completion/i })).toBeNull();
  });

  it('uses the prototype header and icon language', async () => {
    const onBack = jest.fn();
    await renderSettings({ onBack });

    fireEvent.press(screen.getByRole('button', { name: /back to my routines/i }));
    expect(onBack).toHaveBeenCalledTimes(1);
    expect(screen.getByTestId('settings-safe-area')).toBeOnTheScreen();
    expect(screen.getByTestId('theme-system-icon')).toBeOnTheScreen();
    expect(screen.getByTestId('theme-light-icon')).toBeOnTheScreen();
    expect(screen.getByTestId('theme-dark-icon')).toBeOnTheScreen();
    expect(screen.queryByText(/[▣☀◔◖]/)).toBeNull();
  });

  it('persists an explicit theme choice and marks it selected', async () => {
    const { store } = await renderSettings();

    fireEvent.press(screen.getByRole('button', { name: /^dark/i }));

    await waitFor(() => {
      expect(
        screen.getByRole('button', { name: /^dark/i, selected: true }),
      ).toBeOnTheScreen();
    });
    await expect(store.load()).resolves.toMatchObject({ theme: 'dark' });
  });

  it('persists an audible sound and previews its Next cue', async () => {
    const previewSound = jest.fn();
    const { store } = await renderSettings({ previewSound });

    fireEvent.press(screen.getByRole('button', { name: /wooden tap/i }));

    await waitFor(() => expect(previewSound).toHaveBeenCalledWith('wood', 'next'));
    await expect(store.load()).resolves.toMatchObject({ sound: 'wood' });
  });

  it('selects Quiet without attempting audio playback', async () => {
    const previewSound = jest.fn();
    const { store } = await renderSettings({ previewSound });

    fireEvent.press(screen.getByRole('button', { name: /^quiet/i }));

    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: /^quiet/i, selected: true }),
      ).toBeOnTheScreen(),
    );
    expect(previewSound).not.toHaveBeenCalled();
    await expect(store.load()).resolves.toMatchObject({ sound: 'quiet' });
  });

  it('exports routine data without adding device preferences', async () => {
    const database = createTestDatabase();
    await runMigrations(database);
    const store = new SqliteDevicePreferenceStore(database);
    await store.saveListening(true);
    await renderSettings({ database, store });
    await createRoutine(database, {
      title: 'Morning routine',
      colorKey: 'blue-1',
      steps: [{ text: 'Wake up' }],
    });

    fireEvent.press(screen.getByRole('button', { name: /export backup/i }));

    await waitFor(() => expect(exportBackupFileMock).toHaveBeenCalledTimes(1));
    const [jsonText] = exportBackupFileMock.mock.calls[0];
    expect(JSON.parse(jsonText)).toEqual({
      format: 'voice-driven-checklist-backup',
      version: 1,
      exportedAt: expect.any(String),
      checklists: [
        { title: 'Morning routine', color: 'blue-1', items: [{ text: 'Wake up' }] },
      ],
    });
  });

  it.each([
    { saved: 'On', inBackup: 'Off', listening: true },
    { saved: 'Off', inBackup: 'On', listening: false },
  ])('keeps the device settings and Listening $saved when an imported backup says Listening $inBackup', async ({ listening }) => {
    const database = createTestDatabase();
    await runMigrations(database);
    const store = new SqliteDevicePreferenceStore(database);
    await store.saveTheme('dark');
    await store.saveSound('ping');
    await store.saveListening(listening);
    await store.dismissRoutineReorderHint();
    const backup = JSON.parse(serializeBackup([
      { title: 'Imported checklist', steps: [{ text: 'Review' }] },
    ]));
    pickBackupFileMock.mockResolvedValue(
      JSON.stringify({ ...backup, listening: !listening, devicePreferences: { listening: !listening, routineReorderHintDismissed: false } }),
    );
    await renderSettings({ database, store });

    fireEvent.press(screen.getByRole('button', { name: /import backup/i }));

    await waitFor(async () => {
      expect((await listRoutines(database)).map((item) => item.title)).toContain(
        'Imported checklist',
      );
    });
    await expect(new SqliteDevicePreferenceStore(database).load()).resolves.toEqual({
      theme: 'dark',
      sound: 'ping',
      routineReorderHintDismissed: true,
      listening,
    });
  });

  it('does not export an empty library', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert');
    await renderSettings();

    fireEvent.press(screen.getByRole('button', { name: /export backup/i }));

    await waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith(
        'Nothing to export',
        'Create a routine first.',
      ),
    );
    expect(exportBackupFileMock).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it('reports backup export failures without changing routine data', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert');
    exportBackupFileMock.mockRejectedValue(new Error('Could not write file.'));
    const { database } = await renderSettings();
    await createRoutine(database, {
      title: 'Morning routine',
      steps: [{ text: 'Wake up' }],
    });

    fireEvent.press(screen.getByRole('button', { name: /export backup/i }));

    await waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith('Export failed', 'Could not write file.'),
    );
    await expect(listRoutines(database)).resolves.toHaveLength(1);
    alertSpy.mockRestore();
  });

  it('leaves the library unchanged when backup selection is canceled', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert');
    const { database } = await renderSettings();

    fireEvent.press(screen.getByRole('button', { name: /import backup/i }));

    await waitFor(() => expect(pickBackupFileMock).toHaveBeenCalledTimes(1));
    await expect(listRoutines(database)).resolves.toEqual([]);
    expect(alertSpy).not.toHaveBeenCalled();
    alertSpy.mockRestore();
  });

  it('does not launch a second backup picker while an import is pending', async () => {
    let finishSelection: (value: string | null) => void = () => undefined;
    pickBackupFileMock.mockImplementation(
      () => new Promise((resolve) => {
        finishSelection = resolve;
      }),
    );
    await renderSettings();

    const importButton = screen.getByRole('button', { name: /import backup/i });
    fireEvent.press(importButton);
    await waitFor(() => expect(pickBackupFileMock).toHaveBeenCalledTimes(1));
    fireEvent.press(importButton);

    expect(pickBackupFileMock).toHaveBeenCalledTimes(1);
    await act(async () => finishSelection(null));
  });

  it('reports unreadable and invalid backup files without importing them', async () => {
    const alertSpy = jest.spyOn(Alert, 'alert');
    pickBackupFileMock.mockRejectedValueOnce(new Error('Could not read file.'));
    const { database } = await renderSettings();

    fireEvent.press(screen.getByRole('button', { name: /import backup/i }));
    await waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith('Import failed', 'Could not read file.'),
    );

    pickBackupFileMock.mockResolvedValueOnce('not backup JSON');
    fireEvent.press(screen.getByRole('button', { name: /import backup/i }));
    await waitFor(() =>
      expect(alertSpy).toHaveBeenCalledWith(
        'Import failed',
        'Could not read backup file: not valid JSON.',
      ),
    );
    await expect(listRoutines(database)).resolves.toEqual([]);
    alertSpy.mockRestore();
  });

  it('shows the real active Google identity and can switch to the device account', async () => {
    const selectLocal = jest.fn(async () => undefined);
    const account = accountValue(
      {
        status: 'google',
        identity: {
          sub: 'ada-sub',
          displayName: 'Ada Lovelace',
          email: 'ada@example.com',
        },
        sessionStatus: 'active',
      },
      { selectLocal },
    );
    await renderSettings({ account });

    expect(screen.getByText('Ada Lovelace')).toBeOnTheScreen();
    expect(screen.getByText('ada@example.com')).toBeOnTheScreen();
    expect(
      screen.getByRole('button', {
        name: /ada lovelace.*selected/i,
        selected: true,
      }),
    ).toBeOnTheScreen();

    fireEvent.press(screen.getByRole('button', { name: /^this device/i }));
    await waitFor(() => expect(selectLocal).toHaveBeenCalledTimes(1));
  });

  it('routes account additions, removal, and sign-out through Manage accounts', async () => {
    const onManageAccounts = jest.fn();
    await renderSettings({ onManageAccounts });

    fireEvent.press(screen.getByRole('button', { name: /manage accounts/i }));

    expect(onManageAccounts).toHaveBeenCalledTimes(1);
  });
});

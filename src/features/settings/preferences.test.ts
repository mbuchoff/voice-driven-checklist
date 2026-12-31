import { runMigrations } from '@/src/db/migrations';
import { createTestDatabase } from '@/src/test/createTestDatabase';

import { SqliteDevicePreferenceStore } from './preferences';

describe('device preferences', () => {
  it('starts a fresh installation with System theme, Soft Chime, and Listening Off', async () => {
    const database = createTestDatabase();
    await runMigrations(database);

    await expect(new SqliteDevicePreferenceStore(database).load()).resolves.toEqual({
      theme: 'system',
      sound: 'chime',
      listening: false,
      routineReorderHintDismissed: false,
    });
  });

  it('persists theme and sound choices across store instances', async () => {
    const database = createTestDatabase();
    await runMigrations(database);
    const store = new SqliteDevicePreferenceStore(database);

    await store.saveTheme('dark');
    await store.saveSound('wood');

    await expect(new SqliteDevicePreferenceStore(database).load()).resolves.toEqual({
      theme: 'dark',
      sound: 'wood',
      listening: false,
      routineReorderHintDismissed: false,
    });
  });

  it('keeps Listening On when the theme or sound changes', async () => {
    const database = createTestDatabase();
    await runMigrations(database);
    const store = new SqliteDevicePreferenceStore(database);
    await store.saveListening(true);
    await store.saveSound('ping');
    await expect(store.load()).resolves.toMatchObject({ listening: true });
    await store.saveTheme('light');

    await expect(store.load()).resolves.toEqual({
      theme: 'light',
      sound: 'ping',
      listening: true,
      routineReorderHintDismissed: false,
    });
  });

  it('persists routine reorder hint dismissal without changing other preferences', async () => {
    const database = createTestDatabase();
    await runMigrations(database);
    const store = new SqliteDevicePreferenceStore(database);
    await store.saveTheme('dark');
    await store.saveSound('wood');
    await store.saveListening(true);

    await store.dismissRoutineReorderHint();

    await expect(new SqliteDevicePreferenceStore(database).load()).resolves.toEqual({
      theme: 'dark',
      sound: 'wood',
      listening: true,
      routineReorderHintDismissed: true,
    });
  });
});

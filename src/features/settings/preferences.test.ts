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

  it('updates one preference without resetting the other', async () => {
    const database = createTestDatabase();
    await runMigrations(database);
    const store = new SqliteDevicePreferenceStore(database);
    await store.saveTheme('light');
    await store.saveSound('ping');

    await store.saveTheme('dark');

    await expect(store.load()).resolves.toEqual({
      theme: 'dark',
      sound: 'ping',
      listening: false,
      routineReorderHintDismissed: false,
    });
  });

  it('persists routine reorder hint dismissal without changing other preferences', async () => {
    const database = createTestDatabase();
    await runMigrations(database);
    const store = new SqliteDevicePreferenceStore(database);
    await store.saveTheme('dark');
    await store.saveSound('wood');

    await store.dismissRoutineReorderHint();

    await expect(new SqliteDevicePreferenceStore(database).load()).resolves.toEqual({
      theme: 'dark',
      sound: 'wood',
      listening: false,
      routineReorderHintDismissed: true,
    });
  });
});

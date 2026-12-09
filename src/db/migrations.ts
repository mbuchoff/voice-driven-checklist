import type { Database, DatabaseQueries } from './database';
import { legacyRoutineColorKey } from './legacyRoutineColors';

const CHECKLIST_SCHEMA_SQL = `
CREATE TABLE IF NOT EXISTS checklists (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS checklist_items (
  id TEXT PRIMARY KEY NOT NULL,
  checklist_id TEXT NOT NULL,
  position INTEGER NOT NULL,
  text TEXT NOT NULL,
  FOREIGN KEY (checklist_id) REFERENCES checklists(id) ON DELETE CASCADE
);

CREATE UNIQUE INDEX IF NOT EXISTS checklist_items_unique_position
  ON checklist_items (checklist_id, position);
`;

const ACCOUNT_PREFERENCE_SCHEMA_SQL = `
CREATE TABLE account_preferences (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  mode TEXT NOT NULL CHECK (mode IN ('unselected', 'local', 'google')),
  cognito_sub TEXT,
  display_name TEXT,
  email TEXT,
  CHECK (
    (mode = 'google' AND cognito_sub IS NOT NULL)
    OR
    (
      mode IN ('unselected', 'local')
      AND cognito_sub IS NULL
      AND display_name IS NULL
      AND email IS NULL
    )
  )
);
`;

const DEVICE_PREFERENCE_SCHEMA_SQL = `
CREATE TABLE device_preferences (
  id INTEGER PRIMARY KEY NOT NULL CHECK (id = 1),
  theme TEXT NOT NULL CHECK (theme IN ('system', 'light', 'dark')),
  sound TEXT NOT NULL CHECK (sound IN ('chime', 'wood', 'ping', 'quiet'))
);
`;

type MigrationContext = {
  checklistSchemaExisted: boolean;
};

type Migration = (db: DatabaseQueries, context: MigrationContext) => Promise<void>;

const migrations: Migration[] = [
  async (db, context) => {
    await db.execAsync(CHECKLIST_SCHEMA_SQL);
    await db.execAsync(ACCOUNT_PREFERENCE_SCHEMA_SQL);
    await db.runAsync(
      `INSERT INTO account_preferences
         (id, mode, cognito_sub, display_name, email)
       VALUES (1, ?, NULL, NULL, NULL)`,
      context.checklistSchemaExisted ? 'local' : 'unselected',
    );
  },
  async (db) => {
    await db.execAsync(DEVICE_PREFERENCE_SCHEMA_SQL);
    await db.runAsync(
      `INSERT INTO device_preferences (id, theme, sound)
       VALUES (1, 'system', 'chime')`,
    );
  },
  async (db) => {
    await db.execAsync(
      'ALTER TABLE checklists ADD COLUMN library_position INTEGER;',
    );
    const routines = await db.getAllAsync<{ id: string }>(
      `SELECT id
       FROM checklists
       ORDER BY updated_at DESC, title ASC, id ASC`,
    );
    for (const [position, routine] of routines.entries()) {
      await db.runAsync(
        'UPDATE checklists SET library_position = ? WHERE id = ?',
        position,
        routine.id,
      );
    }
    await db.execAsync(`
      CREATE UNIQUE INDEX checklists_unique_library_position
        ON checklists (library_position);
    `);
    await db.execAsync(`
      ALTER TABLE device_preferences
        ADD COLUMN routine_reorder_hint_dismissed INTEGER NOT NULL DEFAULT 0
        CHECK (routine_reorder_hint_dismissed IN (0, 1));
    `);
  },
  // Routines and steps (the glossary's terms), step timers, and stored routine
  // colors.
  async (db) => {
    await db.execAsync(`
      ALTER TABLE checklists RENAME TO routines;
      ALTER TABLE checklist_items RENAME TO steps;
      ALTER TABLE steps RENAME COLUMN checklist_id TO routine_id;
      DROP INDEX checklist_items_unique_position;
      CREATE UNIQUE INDEX steps_unique_position ON steps (routine_id, position);
      DROP INDEX checklists_unique_library_position;
      CREATE UNIQUE INDEX routines_unique_library_position
        ON routines (library_position);
      ALTER TABLE steps ADD COLUMN timer_seconds INTEGER
        CHECK (timer_seconds IS NULL OR timer_seconds BETWEEN 1 AND 3600);
      ALTER TABLE routines ADD COLUMN color TEXT NOT NULL DEFAULT 'green-2';
    `);
    // Keep the color each card showed before colors were stored.
    const routines = await db.getAllAsync<{ id: string }>('SELECT id FROM routines');
    for (const { id } of routines) {
      await db.runAsync(
        'UPDATE routines SET color = ? WHERE id = ?',
        legacyRoutineColorKey(id),
        id,
      );
    }
  },
  // Target reps on a step. The editor sets 1 to 999; a finished run can also
  // store 0 (you did none).
  async (db) => {
    await db.execAsync(`
      ALTER TABLE steps ADD COLUMN reps_target INTEGER
        CHECK (reps_target IS NULL OR reps_target BETWEEN 0 AND 999);
    `);
  },
  async (db) => {
    await db.execAsync(`
      ALTER TABLE device_preferences ADD COLUMN listening INTEGER NOT NULL DEFAULT 0
        CHECK (listening IN (0, 1));
    `);
  },
];

export async function runMigrations(db: Database): Promise<void> {
  await db.execAsync('PRAGMA foreign_keys = ON;');

  const versionRow = await db.getFirstAsync<{ user_version: number }>(
    'PRAGMA user_version',
  );
  const currentVersion = versionRow?.user_version ?? 0;
  if (currentVersion > migrations.length) {
    throw new Error(
      `Database version ${currentVersion} is newer than supported version ${migrations.length}.`,
    );
  }
  if (currentVersion === migrations.length) return;

  const checklistTable = await db.getFirstAsync<{ name: string }>(
    `SELECT name
     FROM sqlite_master
     WHERE type = 'table' AND name = 'checklists'`,
  );
  const context: MigrationContext = {
    checklistSchemaExisted: checklistTable != null,
  };

  await db.withTransactionAsync(async (transaction) => {
    for (let index = currentVersion; index < migrations.length; index += 1) {
      await migrations[index](transaction, context);
      await transaction.execAsync(`PRAGMA user_version = ${index + 1};`);
    }
  });
}

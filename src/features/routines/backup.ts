import { isRoutineColorKey } from './routineColors';
import type { RoutineInput } from './types';
import {
  STEP_TIMER_ERROR,
  TARGET_REPS_ERROR,
  validateRoutineTitle,
  validateStepText,
  validateStepTimer,
  validateTargetReps,
} from './validation';

export const BACKUP_FORMAT = 'voice-driven-checklist-backup';
export const BACKUP_VERSION = 1;

// The file keeps its original field names (`checklists`, `items`) so backups
// stay readable by every app version.
// `timer` (seconds), `reps` (target reps) and `color` are optional, so older
// app versions, which ignore fields they don't know, still import these files.
type BackupStep = { text: string; timer?: number; reps?: number };
type BackupRoutine = { title: string; color?: string; items: BackupStep[] };

type BackupEnvelope = {
  format: typeof BACKUP_FORMAT;
  version: typeof BACKUP_VERSION;
  exportedAt: string;
  checklists: BackupRoutine[];
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function readRoutineInput(value: unknown): RoutineInput {
  if (!isRecord(value) || typeof value.title !== 'string' || !Array.isArray(value.items)) {
    throw new Error('Backup file contains an invalid routine.');
  }

  const title = validateRoutineTitle(value.title);
  if (!title.ok) throw new Error(title.error);

  const routine: RoutineInput = {
    title: title.value,
    steps: value.items.map((item) => {
      if (!isRecord(item) || typeof item.text !== 'string') {
        throw new Error('Backup file contains an invalid step.');
      }
      const text = validateStepText(item.text);
      if (!text.ok) throw new Error(text.error);
      // A step without a timer or reps leaves that key out; one that's there
      // must be in range (a timer of 1 second to an hour, reps of 0 to 999),
      // never null.
      let timerSeconds: number | null = null;
      if ('timer' in item) {
        const timer = validateStepTimer(item.timer);
        if (!timer.ok || timer.value === null) throw new Error(STEP_TIMER_ERROR);
        timerSeconds = timer.value;
      }
      let targetReps: number | null = null;
      if ('reps' in item) {
        const reps = validateTargetReps(item.reps);
        if (!reps.ok || reps.value === null) throw new Error(TARGET_REPS_ERROR);
        targetReps = reps.value;
      }
      return { text: text.value, timerSeconds, targetReps };
    }),
  };
  // A color this version doesn't know gets a new one when imported.
  if (isRoutineColorKey(value.color)) routine.colorKey = value.color;
  return routine;
}

export function serializeBackup(inputs: RoutineInput[]): string {
  const envelope: BackupEnvelope = {
    format: BACKUP_FORMAT,
    version: BACKUP_VERSION,
    exportedAt: new Date().toISOString(),
    checklists: inputs.map(({ title, colorKey, steps }) => ({
      title,
      ...(colorKey ? { color: colorKey } : {}),
      items: steps.map(({ text, timerSeconds, targetReps }) => ({
        text,
        ...(timerSeconds ? { timer: timerSeconds } : {}),
        // 0 is real target reps (a finished run where you did none).
        ...(targetReps != null ? { reps: targetReps } : {}),
      })),
    })),
  };
  return JSON.stringify(envelope, null, 2);
}

export function parseBackup(jsonText: string): RoutineInput[] {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Could not read backup file: not valid JSON.');
  }

  if (!isRecord(parsed) || parsed.format !== BACKUP_FORMAT) {
    throw new Error('This file is not a Voice Checklist backup.');
  }

  if (parsed.version !== BACKUP_VERSION) {
    throw new Error('This backup was created by a newer version of the app.');
  }

  if (!Array.isArray(parsed.checklists)) {
    throw new Error('Backup file is missing routines.');
  }

  return parsed.checklists.map(readRoutineInput);
}

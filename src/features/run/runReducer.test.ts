import { allRepsConfirmed, confirmedRepsToSave, initialRunState, previousMove, runReducer, stepMoveFor } from './runReducer';
import type { RoutineRunSnapshot, RoutineRunState, RunAvailability } from './types';

const snapshot: RoutineRunSnapshot = {
  routineId: 'cl-1',
  routineTitle: 'Demo',
  steps: [
    { id: 'i1', text: 'Item one', order: 0, timerSeconds: null, targetReps: null },
    { id: 'i2', text: 'Item two', order: 1, timerSeconds: null, targetReps: null },
    { id: 'i3', text: 'Item three', order: 2, timerSeconds: null, targetReps: null },
  ],
};

function start(
  overrides: Partial<RunAvailability> = {},
): RoutineRunState {
  return initialRunState(snapshot, {
    listeningAccess: overrides.listeningAccess ?? { kind: 'available' },
    spokenPlaybackAvailable: overrides.spokenPlaybackAvailable ?? true,
  });
}

const next = (state: RoutineRunState) => runReducer(state, { type: 'NEXT', arrival: state.arrival });
/** Previous, with the time left on the step's countdown right then (none for an untimed step). */
const previous = (state: RoutineRunState, remainingMs: number | null = null) =>
  runReducer(state, { type: 'PREVIOUS', arrival: state.arrival, timing: { source: 'button', remainingMs } });

describe('initialRunState', () => {
  it('starts in speaking when both speech paths are available', () => {
    const state = start();
    expect(state.status).toBe('speaking');
    expect(state.currentStepIndex).toBe(0);
    expect(state.snapshot).toBe(snapshot);
    expect(state.latestRecognizedPhrase).toBe('');
  });

  it('starts in listening when only voice recognition is available', () => {
    const state = start({ spokenPlaybackAvailable: false });
    expect(state.status).toBe('listening');
  });

  it('starts in manual when neither speech path is available', () => {
    const state = start({ listeningAccess: { kind: 'off' }, spokenPlaybackAvailable: false });
    expect(state.status).toBe('manual');
  });
});

describe('runReducer NEXT', () => {
  it('advances to the next item and re-enters speaking when playback is available', () => {
    const state = next(start());
    expect(state.currentStepIndex).toBe(1);
    expect(state.status).toBe('speaking');
  });

  it('clears the latest recognized phrase when advancing', () => {
    const phrasing = next({ ...start({ spokenPlaybackAvailable: false }), latestRecognizedPhrase: 'next' });
    expect(phrasing.latestRecognizedPhrase).toBe('');
  });

  it('transitions to listening when playback is unavailable but voice is available', () => {
    const state = next(start({ spokenPlaybackAvailable: false }));
    expect(state.status).toBe('listening');
  });

  it('transitions to manual when neither speech path is available', () => {
    const state = next(start({ listeningAccess: { kind: 'off' }, spokenPlaybackAvailable: false }));
    expect(state.status).toBe('manual');
  });

  it('completes the run when called on the final item', () => {
    let state = start();
    state = next(state); // -> 1
    state = next(state); // -> 2
    state = next(state); // -> completed
    expect(state.status).toBe('completed');
    expect(state.currentStepIndex).toBe(2);
    expect(state.latestRecognizedPhrase).toBe('');
  });

  it('is a no-op once the run is completed', () => {
    let state = start();
    for (let i = 0; i < snapshot.steps.length; i++) state = next(state);
    const completed = state;
    expect(next(completed)).toBe(completed);
  });
});

describe('runReducer REPEAT', () => {
  it('keeps the same index and re-enters speaking when playback is available', () => {
    const state = runReducer({ ...start(), currentStepIndex: 1 }, { type: 'REPEAT' });
    expect(state.currentStepIndex).toBe(1);
    expect(state.status).toBe('speaking');
  });

  it('transitions to listening when playback is unavailable but voice is available', () => {
    const state = runReducer(
      { ...start({ spokenPlaybackAvailable: false }), status: 'listening' },
      { type: 'REPEAT' },
    );
    expect(state.status).toBe('listening');
  });

  it('clears the latest recognized phrase', () => {
    const state = runReducer(
      { ...start(), latestRecognizedPhrase: 'repeat' },
      { type: 'REPEAT' },
    );
    expect(state.latestRecognizedPhrase).toBe('');
  });

  it('is a no-op when completed', () => {
    const completed = { ...start(), status: 'completed' as const };
    expect(runReducer(completed, { type: 'REPEAT' })).toBe(completed);
  });
});

describe('runReducer PREVIOUS', () => {
  it('moves back one item and re-enters speaking', () => {
    const state = previous({ ...start(), currentStepIndex: 2 });
    expect(state.currentStepIndex).toBe(1);
    expect(state.status).toBe('speaking');
  });

  it('leaves the run as it was on the first step, where Previous does nothing', () => {
    const first = start();
    expect(previous(first)).toBe(first);
  });

  it('is a no-op when completed', () => {
    const completed = { ...start(), status: 'completed' as const, currentStepIndex: 2 };
    expect(previous(completed)).toBe(completed);
  });
});

describe('runReducer RECOGNIZED_PHRASE', () => {
  it('updates the displayed phrase while listening', () => {
    const listening = { ...start({ spokenPlaybackAvailable: false }), status: 'listening' as const };
    const next = runReducer(listening, { type: 'RECOGNIZED_PHRASE', phrase: 'hello world' });
    expect(next.latestRecognizedPhrase).toBe('hello world');
  });

  it('is ignored while speaking', () => {
    const speaking = { ...start(), status: 'speaking' as const };
    const next = runReducer(speaking, { type: 'RECOGNIZED_PHRASE', phrase: 'next' });
    expect(next).toBe(speaking);
  });

  it('is ignored once the run is completed', () => {
    const completed = { ...start(), status: 'completed' as const };
    expect(runReducer(completed, { type: 'RECOGNIZED_PHRASE', phrase: 'restart please' })).toBe(
      completed,
    );
  });
});

describe('runReducer VOICE_UNAVAILABLE', () => {
  it('marks voice unavailable, clears the transcript, and falls back to manual when listening', () => {
    const listening = {
      ...start({ spokenPlaybackAvailable: false }),
      status: 'listening' as const,
      latestRecognizedPhrase: 'something',
    };
    const next = runReducer(listening, { type: 'VOICE_UNAVAILABLE', issue: 'recognizer' });
    expect(next.listeningAccess).toEqual({ kind: 'unavailable', issue: 'recognizer' });
    expect(next.status).toBe('manual');
    expect(next.latestRecognizedPhrase).toBe('');
  });

  it('does not change status when speaking, but still clears voice availability and transcript', () => {
    const speaking = { ...start(), status: 'speaking' as const, latestRecognizedPhrase: 'cached' };
    const next = runReducer(speaking, { type: 'VOICE_UNAVAILABLE', issue: 'recognizer' });
    expect(next.status).toBe('speaking');
    expect(next.listeningAccess).toEqual({ kind: 'unavailable', issue: 'recognizer' });
    expect(next.latestRecognizedPhrase).toBe('');
  });
});

describe('runReducer PLAYBACK_UNAVAILABLE', () => {
  it('falls back from speaking to listening when voice is available', () => {
    const speaking = { ...start(), status: 'speaking' as const };
    const next = runReducer(speaking, { type: 'PLAYBACK_UNAVAILABLE' });
    expect(next.spokenPlaybackAvailable).toBe(false);
    expect(next.status).toBe('listening');
  });

  it('falls back from speaking to manual when voice is unavailable', () => {
    const speaking = {
      ...start({ listeningAccess: { kind: 'off' } }),
      status: 'speaking' as const,
    };
    const next = runReducer(speaking, { type: 'PLAYBACK_UNAVAILABLE' });
    expect(next.status).toBe('manual');
  });

  it('only updates the flag when not currently speaking', () => {
    const listening = { ...start({ spokenPlaybackAvailable: false }), status: 'listening' as const };
    const next = runReducer(listening, { type: 'PLAYBACK_UNAVAILABLE' });
    expect(next.status).toBe('listening');
    expect(next.spokenPlaybackAvailable).toBe(false);
  });
});

describe('runReducer PLAYBACK_FINISHED', () => {
  it('transitions speaking to listening when voice is available', () => {
    const speaking = { ...start(), status: 'speaking' as const };
    const next = runReducer(speaking, { type: 'PLAYBACK_FINISHED' });
    expect(next.status).toBe('listening');
  });

  it('transitions speaking to manual when voice is unavailable', () => {
    const speaking = {
      ...start({ listeningAccess: { kind: 'off' } }),
      status: 'speaking' as const,
    };
    const next = runReducer(speaking, { type: 'PLAYBACK_FINISHED' });
    expect(next.status).toBe('manual');
  });

  it('is ignored when not currently speaking', () => {
    const listening = { ...start({ spokenPlaybackAvailable: false }), status: 'listening' as const };
    expect(runReducer(listening, { type: 'PLAYBACK_FINISHED' })).toBe(listening);
  });
});

describe('runReducer playbackTick', () => {
  it('bumps the tick on NEXT advance', () => {
    const state = start();
    expect(state.playbackTick).toBe(1);
    expect(next(state).playbackTick).toBe(2);
  });

  it('does not bump the tick when NEXT completes the run', () => {
    let state = { ...start(), currentStepIndex: 2 };
    const tickBefore = state.playbackTick;
    state = next(state);
    expect(state.status).toBe('completed');
    expect(state.playbackTick).toBe(tickBefore);
  });

  it('bumps the tick on REPEAT and PREVIOUS', () => {
    const state = start();
    expect(runReducer(state, { type: 'REPEAT' }).playbackTick).toBe(state.playbackTick + 1);
    expect(previous({ ...state, currentStepIndex: 1 }).playbackTick).toBe(
      state.playbackTick + 1,
    );
  });

  it('does not bump the tick for non-presentation actions', () => {
    const listening = { ...start({ spokenPlaybackAvailable: false }), status: 'listening' as const };
    const tick = listening.playbackTick;
    expect(
      runReducer(listening, { type: 'RECOGNIZED_PHRASE', phrase: 'hello' }).playbackTick,
    ).toBe(tick);
    const speaking = { ...start(), status: 'speaking' as const };
    expect(runReducer(speaking, { type: 'PLAYBACK_FINISHED' }).playbackTick).toBe(speaking.playbackTick);
    expect(runReducer(speaking, { type: 'VOICE_UNAVAILABLE', issue: 'recognizer' }).playbackTick).toBe(speaking.playbackTick);
    expect(runReducer(speaking, { type: 'PLAYBACK_UNAVAILABLE' }).playbackTick).toBe(speaking.playbackTick);
  });
});

describe('runReducer arrivals', () => {
  it('counts arriving at a step by next or previous, but not a repeat', () => {
    let state = initialRunState(snapshot, { listeningAccess: { kind: 'available' }, spokenPlaybackAvailable: true });
    const first = state.arrival;

    state = runReducer(state, { type: 'REPEAT' });
    expect(state.arrival).toBe(first);

    state = next(state);
    expect(state.arrival).toBe(first + 1);
    state = previous(state);
    expect(state.arrival).toBe(first + 2);
  });

  it('moves on once from an arrival, ignoring a second next or previous meant for it', () => {
    const arrived = start();
    const moved = next(arrived);

    expect(runReducer(moved, { type: 'NEXT', arrival: arrived.arrival })).toBe(moved);
    expect(runReducer(moved, { type: 'PREVIOUS', arrival: arrived.arrival, timing: { source: 'button', remainingMs: null } })).toBe(moved);
    expect(next(moved).currentStepIndex).toBe(2);
  });
});

describe('reps during a run', () => {
  const morning: RoutineRunSnapshot = {
    routineId: 'r-1',
    routineTitle: 'Morning reset',
    steps: [
      { id: 'kettle', text: 'Fill the kettle', order: 0, timerSeconds: null, targetReps: null },
      { id: 'squats', text: 'Squats', order: 1, timerSeconds: 45, targetReps: 15 },
      { id: 'lunges', text: 'Lunges', order: 2, timerSeconds: 40, targetReps: 12 },
      { id: 'blinds', text: 'Open the blinds', order: 3, timerSeconds: null, targetReps: null },
    ],
  };
  const begin = () => initialRunState(morning, { listeningAccess: { kind: 'available' }, spokenPlaybackAvailable: true });
  const go = (state: RoutineRunState, n: number) => {
    let s = state;
    for (let i = 0; i < n; i++) s = next(s);
    return s;
  };

  it('starts each step\'s reps at its target reps, none confirmed or waiting in the corner, and not paused', () => {
    const state = begin();
    expect(state.reps).toEqual([
      null,
      { target: 15, value: 15, confirmed: false },
      { target: 12, value: 12, confirmed: false },
      null,
    ]);
    expect(state.waitingIndex).toBeNull();
    expect(state.paused).toBe(false);
  });

  it('sets a step\'s reps from 0 to 999 without confirming them', () => {
    let state = go(begin(), 1);
    state = runReducer(state, { type: 'SET_REPS', index: 1, reps: 18 });
    expect(state.reps[1]).toEqual({ target: 15, value: 18, confirmed: false });
    expect(runReducer(state, { type: 'SET_REPS', index: 1, reps: -3 }).reps[1]?.value).toBe(0);
    expect(runReducer(state, { type: 'SET_REPS', index: 1, reps: 1200 }).reps[1]?.value).toBe(999);
  });

  it('confirms and reopens a step\'s reps', () => {
    let state = runReducer(go(begin(), 1), { type: 'CONFIRM_REPS', index: 1 });
    expect(state.reps[1]?.confirmed).toBe(true);
    state = runReducer(state, { type: 'REOPEN_REPS', index: 1 });
    expect(state.reps[1]?.confirmed).toBe(false);
  });

  it('puts unconfirmed reps in the next step\'s corner, and takes them from the corner when confirmed', () => {
    let state = go(begin(), 2);
    expect(state.currentStepIndex).toBe(2);
    expect(state.waitingIndex).toBe(1);

    state = runReducer(state, { type: 'CONFIRM_REPS', index: 1 });
    expect(state.waitingIndex).toBeNull();
    expect(state.reps[1]?.confirmed).toBe(true);
  });

  it('tells the screen where an arrival goes and whether the step left waits in the corner; nothing for a repeat or the run\'s end', () => {
    const atSquats = go(begin(), 1);
    const atLunges = next(atSquats);
    expect(stepMoveFor(atSquats, atLunges)).toEqual({ to: 2, waits: true });
    expect(stepMoveFor(atLunges, previous(atLunges))).toEqual({ to: 1, waits: false });
    expect(stepMoveFor(atSquats, runReducer(atSquats, { type: 'REPEAT' }))).toBeNull();
    const atBlinds = go(begin(), 3);
    expect(stepMoveFor(atBlinds, next(atBlinds))).toBeNull();
  });

  it('puts nothing in the corner from a step whose reps were confirmed, or from a step without reps', () => {
    let state = go(begin(), 1);
    expect(state.waitingIndex).toBeNull();
    state = runReducer(state, { type: 'CONFIRM_REPS', index: 1 });
    expect(next(state).waitingIndex).toBeNull();
  });

  // Only the step just left waits in the corner; moving on again leaves it for "All done".
  it('keeps only the step just left in the corner, and none after going back', () => {
    let state = go(begin(), 3);
    expect(state.waitingIndex).toBe(2);
    expect(state.reps[1]?.confirmed).toBe(false);
    expect(previous(state).waitingIndex).toBeNull();
  });

  it('pauses and resumes a timed step, and arriving at a step resumes', () => {
    let state = go(begin(), 1);
    state = runReducer(state, { type: 'PAUSE' });
    expect(state.paused).toBe(true);
    expect(runReducer(state, { type: 'RESUME' }).paused).toBe(false);
    expect(next(state).paused).toBe(false);
  });

  it('ignores pause on a step without a timer', () => {
    expect(runReducer(begin(), { type: 'PAUSE' }).paused).toBe(false);
  });

  it('restarts a timed step\'s timer with Previous more than 2 s in: a new arrival on the same step, keeping pause and reps', () => {
    let state = runReducer(go(begin(), 1), { type: 'PAUSE' });
    state = runReducer(state, { type: 'SET_REPS', index: 1, reps: 9 });
    const restarted = previous(state, 42_000);
    expect(restarted.currentStepIndex).toBe(1);
    expect(restarted.arrival).toBe(state.arrival + 1);
    expect(restarted.playbackTick).toBe(state.playbackTick + 1);
    expect(restarted.paused).toBe(true);
    expect(restarted.reps[1]?.value).toBe(9);
    expect(runReducer(restarted, { type: 'PREVIOUS', arrival: state.arrival, timing: { source: 'button', remainingMs: 42_000 } })).toBe(restarted);
  });

  it('goes back a step with Previous in a timed step\'s first 2 s', () => {
    const state = go(begin(), 2);
    const back = previous(state, 39_000);
    expect(back.currentStepIndex).toBe(1);
    expect(back.arrival).toBe(state.arrival + 1);
  });

  it('lets reps be set and confirmed on "All done"', () => {
    let state = go(begin(), 4);
    expect(state.status).toBe('completed');
    state = runReducer(state, { type: 'SET_REPS', index: 2, reps: 10 });
    state = runReducer(state, { type: 'CONFIRM_REPS', index: 2 });
    expect(state.reps[2]?.value).toBe(10);
    expect(state.reps[2]?.confirmed).toBe(true);
  });
});

describe('what a finished run saves', () => {
  const morning: RoutineRunSnapshot = {
    routineId: 'r-1',
    routineTitle: 'Morning reset',
    steps: [
      { id: 'squats', text: 'Squats', order: 0, timerSeconds: 45, targetReps: 15 },
      { id: 'blinds', text: 'Open the blinds', order: 1, timerSeconds: null, targetReps: null },
      { id: 'pushups', text: 'Push-ups', order: 2, timerSeconds: null, targetReps: 10 },
    ],
  };

  it('is ready only once every step with reps is confirmed', () => {
    let state = initialRunState(morning, { listeningAccess: { kind: 'off' }, spokenPlaybackAvailable: false });
    expect(allRepsConfirmed(state)).toBe(false);
    state = runReducer(state, { type: 'CONFIRM_REPS', index: 0 });
    expect(allRepsConfirmed(state)).toBe(false);
    state = runReducer(state, { type: 'SET_REPS', index: 2, reps: 0 });
    state = runReducer(state, { type: 'CONFIRM_REPS', index: 2 });
    expect(allRepsConfirmed(state)).toBe(true);
    expect(confirmedRepsToSave(state)).toEqual([
      { stepId: 'squats', reps: 15 },
      { stepId: 'pushups', reps: 0 },
    ]);
  });

  it('is ready at once for a routine without steps with reps', () => {
    expect(allRepsConfirmed(start())).toBe(true);
    expect(confirmedRepsToSave(start())).toEqual([]);
  });
});

describe('previousMove', () => {
  it('restarts a timed step more than 2 s in', () => {
    expect(previousMove({ index: 3, timerSeconds: 45, timing: { source: 'button', remainingMs: 42_900 } })).toBe('restart');
  });

  it('goes back a step in a timed step\'s first 2 s, or from a step without a timer', () => {
    expect(previousMove({ index: 3, timerSeconds: 45, timing: { source: 'button', remainingMs: 43_000 } })).toBe('back');
    expect(previousMove({ index: 3, timerSeconds: null, timing: { source: 'button', remainingMs: null } })).toBe('back');
  });

  it('does nothing on the first step in its first 2 s', () => {
    expect(previousMove({ index: 0, timerSeconds: 90, timing: { source: 'button', remainingMs: 89_000 } })).toBe('none');
    expect(previousMove({ index: 0, timerSeconds: null, timing: { source: 'button', remainingMs: null } })).toBe('none');
  });
});

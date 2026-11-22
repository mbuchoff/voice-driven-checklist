import {
  addStep,
  canRun,
  canSave,
  closeStepPanel,
  countedStepCount,
  createEditorState,
  deleteStep,
  displayTitle,
  editorSnapshot,
  expireDeletedStep,
  isDirty,
  leaveOpenStep,
  moveStep,
  needsSave,
  openStep,
  openStepPanel,
  pickOpenSide,
  pickPanelReps,
  pickPanelTime,
  pressPanelReps,
  pressPanelStepper,
  setStepReps,
  switchPanelSide,
  pressEnter,
  realSteps,
  refreshOpenCandidates,
  routineInput,
  setStepText,
  setStepTimer,
  setTitle,
  timedTotal,
  undoDeleteStep,
  type EditorState,
} from './routineEditorModel';
import { REPS_FAST_AFTER_REPEATS } from './reps';
import { stepCaption } from './timers';
import type { Routine } from './types';

/** Recent times, most recent first. */
const RECENT = [90, 30];

const saved: Routine = {
  id: 'r1',
  title: 'Morning stretch',
  colorKey: 'teal-1',
  steps: [
    { id: 's1', text: 'Neck rolls', order: 0, timerSeconds: 30, targetReps: null },
    { id: 's2', text: 'Breathe', order: 1, timerSeconds: null, targetReps: null },
  ],
};

function texts(state: EditorState) {
  return realSteps(state).map((step) => step.text);
}

describe('routine editor model', () => {
  describe('the open step’s times', () => {
    it('are its own time, then the recent ones, fixed while it stays open', () => {
      let state = createEditorState({ kind: 'edit', routine: saved });
      const neck = realSteps(state)[0].localId;
      state = openStep(state, neck, RECENT);
      expect(state.open?.timeChips).toEqual([30, 90, 60, 120]);

      state = setStepTimer(state, neck, 45);
      expect(state.open?.timeChips).toEqual([30, 90, 60, 120]);

      // Back from the timer panel, its new time is among them.
      state = refreshOpenCandidates(state, [45, ...RECENT]);
      expect(state.open?.timeChips).toEqual([45, 90, 30, 60]);
    });

    it('are the recent ones for a new step, and none once no step is open', () => {
      let state = addStep(createEditorState({ kind: 'edit', routine: saved }), 'n1', RECENT);
      expect(state.open?.timeChips).toEqual([90, 30, 60, 120]);

      state = leaveOpenStep(state);
      expect(state.open).toBeNull();
    });
  });

  describe('the timer panel', () => {
    function panelOnNeckRolls() {
      let state = createEditorState({ kind: 'edit', routine: saved });
      const neck = realSteps(state)[0].localId;
      state = openStep(state, neck, RECENT);
      return { state: openStepPanel(state, neck, RECENT, 'timer'), neck };
    }
    const timer = (state: EditorState, id: string) => realSteps(state).find((step) => step.localId === id)!.timerSeconds;
    const captions = (state: EditorState) => [stepCaption(state.panel!.timer.stepper, -1), stepCaption(state.panel!.timer.stepper, 1)];

    it('opens with its quick picks, stepping by the smallest unit the step’s time uses', () => {
      const { state } = panelOnNeckRolls();
      expect(state.panel?.timer).toMatchObject({ openedValue: 30, quickPicks: [30, 90, 60, 120] });
      expect(captions(state)).toEqual(['−15s', '+15s']);
    });

    it('steps the step’s time with − and +', () => {
      const { state, neck } = panelOnNeckRolls();
      const stepped = pressPanelStepper(pressPanelStepper(state, 1), 1);
      expect(timer(stepped, neck)).toBe(60);
      expect(captions(stepped)).toEqual(['−15s', '+1 min']);
    });

    it('sets a quick pick and starts the stepper afresh for it, except for the one already set', () => {
      const { state, neck } = panelOnNeckRolls();
      // + makes it 45; then 120 is picked.
      const stepped = pressPanelStepper(state, 1);
      const set = pickPanelTime(stepped, 120);
      expect(captions(set)).toEqual(['−1 min', '+1 min']);
      expect(timer(set, neck)).toBe(120);
      expect(pickPanelTime(stepped, 45)).toBe(stepped);
    });

    it('closes back to typing with the step’s times again, remembering a changed time but not Off', () => {
      const { state, neck } = panelOnNeckRolls();
      const changed = closeStepPanel(pickPanelTime(state, 120), RECENT);
      expect(changed.used).toBe(120);
      expect(changed.state.panel).toBeNull();
      expect(changed.state.open?.id).toBe(neck);
      expect(changed.state.open?.timeChips[0]).toBe(120);

      expect(closeStepPanel(state, RECENT).used).toBeNull();
      expect(closeStepPanel(pickPanelTime(state, null), RECENT).used).toBeNull();
    });
  });

  describe('leaving a step', () => {
    it('gives an emptied existing step back the words it had when opened', () => {
      let state = createEditorState({ kind: 'edit', routine: saved });
      const id = realSteps(state)[0].localId;
      state = openStep(state, id, RECENT);
      state = setStepText(state, id, '');
      state = leaveOpenStep(state);
      expect(texts(state)).toEqual(['Neck rolls', 'Breathe']);
      expect(state.open).toBeNull();
    });

    it('drops a new step left blank, including a timer set on it', () => {
      let state = createEditorState({ kind: 'edit', routine: saved });
      state = addStep(state, 'n1', RECENT);
      state = setStepTimer(state, 'n1', 45);
      state = leaveOpenStep(state);
      expect(texts(state)).toEqual(['Neck rolls', 'Breathe']);
    });

    it('keeps a new step once it has words', () => {
      let state = createEditorState({ kind: 'edit', routine: saved });
      state = addStep(state, 'n1', RECENT);
      state = setStepText(state, 'n1', 'Plank');
      state = openStep(state, realSteps(state)[0].localId, RECENT);
      expect(texts(state)).toEqual(['Neck rolls', 'Breathe', 'Plank']);
    });
  });

  describe('Enter', () => {
    it('closes an existing step', () => {
      let state = createEditorState({ kind: 'edit', routine: saved });
      state = openStep(state, realSteps(state)[1].localId, RECENT);
      state = pressEnter(state, 'unused', RECENT);
      expect(state.open).toBeNull();
      expect(texts(state)).toEqual(['Neck rolls', 'Breathe']);
    });

    it('keeps a new step with words and opens another new step at the end', () => {
      let state = createEditorState({ kind: 'edit', routine: saved });
      state = addStep(state, 'n1', RECENT);
      state = setStepText(state, 'n1', 'Plank');
      state = pressEnter(state, 'n2', RECENT);
      expect(state.open?.id).toBe('n2');
      expect(realSteps(state).map((step) => step.localId).slice(-2)).toEqual(['n1', 'n2']);
    });

    it('removes a blank new step', () => {
      let state = createEditorState({ kind: 'edit', routine: saved });
      state = addStep(state, 'n1', RECENT);
      state = pressEnter(state, 'n2', RECENT);
      expect(state.open).toBeNull();
      expect(texts(state)).toEqual(['Neck rolls', 'Breathe']);
    });
  });

  describe('counting', () => {
    it('counts a new step only once it has words', () => {
      let state = createEditorState({ kind: 'edit', routine: saved });
      state = addStep(state, 'n1', RECENT);
      expect(countedStepCount(state)).toBe(2);
      state = setStepText(state, 'n1', 'P');
      expect(countedStepCount(state)).toBe(3);
    });

    it('totals the timers of counted steps', () => {
      let state = createEditorState({ kind: 'edit', routine: saved });
      state = setStepTimer(state, realSteps(state)[1].localId, 90);
      expect(timedTotal(state)).toBe(120);
    });
  });

  describe('deleting by swipe', () => {
    it('leaves an undo row in the step’s place and restores the step, timer included', () => {
      let state = createEditorState({ kind: 'edit', routine: saved });
      const first = realSteps(state)[0].localId;
      state = deleteStep(state, first, 56);
      expect(texts(state)).toEqual(['Breathe']);
      expect(state.rows[0]).toMatchObject({ kind: 'deleted' });

      state = undoDeleteStep(state, first);
      expect(realSteps(state).map(({ text, timerSeconds }) => ({ text, timerSeconds }))).toEqual([
        { text: 'Neck rolls', timerSeconds: 30 },
        { text: 'Breathe', timerSeconds: null },
      ]);
    });

    it('closes up the undo row when it expires', () => {
      let state = createEditorState({ kind: 'edit', routine: saved });
      const first = realSteps(state)[0].localId;
      state = expireDeletedStep(deleteStep(state, first, 56), first);
      expect(state.rows).toHaveLength(1);
      expect(texts(state)).toEqual(['Breathe']);
    });
  });

  describe('reordering', () => {
    it('leaves an undo row in its place when another step moves, so UNDO puts the step back there', () => {
      let state = createEditorState({
        kind: 'edit',
        routine: { ...saved, steps: ['A', 'B', 'C', 'D'].map((text, order) => ({ id: text, text, order, timerSeconds: null, targetReps: null })) },
      });
      const b = realSteps(state)[1].localId;
      state = deleteStep(state, b, 56);
      state = moveStep(state, 2, 1);
      expect(state.rows.map((row) => (row.kind === 'deleted' ? 'undo' : row.text))).toEqual(['A', 'undo', 'D', 'C']);

      state = undoDeleteStep(state, b);
      expect(texts(state)).toEqual(['A', 'B', 'D', 'C']);
    });

    it('moves a step among the real steps, skipping undo rows', () => {
      let state = createEditorState({ kind: 'edit', routine: saved });
      state = addStep(state, 'n1', RECENT);
      state = setStepText(state, 'n1', 'Plank');
      state = leaveOpenStep(state);
      state = deleteStep(state, realSteps(state)[1].localId, 56);
      state = moveStep(state, 1, 0);
      expect(texts(state)).toEqual(['Plank', 'Neck rolls']);
    });
  });

  describe('saving', () => {
    it('needs a name for every routine and, for a new one, a step with words', () => {
      let fresh = createEditorState({ kind: 'new', colorKey: 'slate' });
      expect(canSave(fresh)).toBe(false);
      fresh = setTitle(fresh, 'Night');
      expect(canSave(fresh)).toBe(false);
      fresh = addStep(fresh, 'n1', RECENT);
      fresh = setStepText(fresh, 'n1', 'Lights off');
      expect(canSave(fresh)).toBe(true);

      let existing = createEditorState({ kind: 'edit', routine: saved });
      for (const step of realSteps(existing)) existing = deleteStep(existing, step.localId, 56);
      expect(canSave(existing)).toBe(true);
      expect(canSave(setTitle(existing, '  '))).toBe(false);
    });

    it('keeps a name on one line, turning pasted line breaks into spaces', () => {
      const state = setTitle(createEditorState({ kind: 'edit', routine: saved }), 'End of day\nlockup\r\n for the building');
      expect(state.title).toBe('End of day lockup for the building');
    });

    it('saves trimmed words and timers, dropping steps without words', () => {
      let state = createEditorState({ kind: 'edit', routine: saved });
      state = setTitle(state, '  Evening stretch ');
      state = addStep(state, 'n1', RECENT);
      state = setStepTimer(state, 'n1', 60);
      state = setStepText(state, realSteps(state)[1].localId, ' Breathe deeply ');
      expect(routineInput(state)).toEqual({
        title: 'Evening stretch',
        colorKey: 'teal-1',
        steps: [
          { text: 'Neck rolls', timerSeconds: 30, targetReps: null },
          { text: 'Breathe deeply', timerSeconds: null, targetReps: null },
        ],
      });
    });

    it('treats only changes that saving would keep as unsaved changes', () => {
      const start = createEditorState({ kind: 'edit', routine: saved });
      const baseline = editorSnapshot(start);
      expect(isDirty(start, baseline)).toBe(false);

      let blankTimed = addStep(start, 'n1', RECENT);
      blankTimed = setStepTimer(blankTimed, 'n1', 30);
      expect(isDirty(blankTimed, baseline)).toBe(false);

      expect(isDirty(setStepTimer(start, realSteps(start)[1].localId, 15), baseline)).toBe(true);
      expect(isDirty(deleteStep(start, realSteps(start)[0].localId, 56), baseline)).toBe(true);
      expect(isDirty({ ...start, colorKey: 'slate' }, baseline)).toBe(true);
    });

    it('offers Save for a new routine, or for changes that saving would keep', () => {
      const fresh = createEditorState({ kind: 'new', colorKey: 'teal-1' });
      expect(needsSave(fresh, editorSnapshot(fresh))).toBe(true);

      const start = createEditorState({ kind: 'edit', routine: saved });
      const baseline = editorSnapshot(start);
      expect(needsSave(start, baseline)).toBe(false);
      expect(needsSave(setTitle(start, 'Evening stretch'), baseline)).toBe(true);
    });

    it('runs a saved routine with nothing unsaved and a step with words', () => {
      const start = createEditorState({ kind: 'edit', routine: saved });
      const baseline = editorSnapshot(start);
      expect(canRun(start, baseline)).toBe(true);
      expect(canRun(setTitle(start, 'Evening stretch'), baseline)).toBe(false);

      const fresh = createEditorState({ kind: 'new', colorKey: 'teal-1' });
      expect(canRun(setStepText(addStep(setTitle(fresh, 'New'), 'n1', RECENT), 'n1', 'Go'), editorSnapshot(fresh))).toBe(false);

      const wordless: Routine = { ...saved, steps: [] };
      const empty = createEditorState({ kind: 'edit', routine: wordless });
      expect(canRun(empty, editorSnapshot(empty))).toBe(false);
    });

    it('names the routine as typed, else by its saved name, else as untitled', () => {
      const start = createEditorState({ kind: 'edit', routine: saved });
      expect(displayTitle(setTitle(start, '  Evening  '))).toBe('Evening');
      expect(displayTitle(setTitle(start, ' '), saved.title)).toBe('Morning stretch');
      expect(displayTitle(setTitle(start, ' '))).toBe('Untitled routine');
    });
  });
  describe('target reps (Round 30A)', () => {
    const morning: Routine = {
      id: 'r2',
      title: 'Morning reset',
      colorKey: 'orange-1',
      steps: [
        { id: 'a', text: 'Squats', order: 0, timerSeconds: 45, targetReps: 15 },
        { id: 'b', text: 'Lunges', order: 1, timerSeconds: 40, targetReps: 12 },
        { id: 'c', text: 'Push-ups', order: 2, timerSeconds: null, targetReps: 0 },
        { id: 'd', text: 'Open the blinds', order: 3, timerSeconds: null, targetReps: null },
      ],
    };
    const ids = (state: EditorState) => realSteps(state).map((step) => step.localId);

    it('opens a step with neither half of its Timer | Reps switch chosen, and toggles a half', () => {
      let state = createEditorState({ kind: 'edit', routine: morning });
      const [squats] = ids(state);
      state = openStep(state, squats, RECENT);
      expect(state.open?.side).toBeNull();

      state = pickOpenSide(state, 'reps');
      expect(state.open?.side).toBe('reps');
      state = pickOpenSide(state, 'timer');
      expect(state.open?.side).toBe('timer');
      state = pickOpenSide(state, 'timer');
      expect(state.open?.side).toBeNull();
    });

    it('closes the switch with the step, and opens the next step with neither half chosen', () => {
      let state = createEditorState({ kind: 'edit', routine: morning });
      const [squats, lunges] = ids(state);
      state = pickOpenSide(openStep(state, squats, RECENT), 'reps');

      state = openStep(state, lunges, RECENT);
      expect(state.open?.side).toBeNull();
      expect(leaveOpenStep(state).open).toBeNull();
    });

    it('fixes the open step\'s rep chips while it stays open, its own count among them', () => {
      let state = createEditorState({ kind: 'edit', routine: morning });
      const [, lunges] = ids(state);
      state = openStep(state, lunges, RECENT);
      expect(state.open?.repsChips).toEqual([5, 10, 12, 15]);

      state = setStepReps(state, lunges, 20);
      expect(state.open?.repsChips).toEqual([5, 10, 12, 15]);
      expect(realSteps(state)[1].targetReps).toBe(20);
    });

    it('opens the panel on the side it was opened from, and switches sides', () => {
      let state = createEditorState({ kind: 'edit', routine: morning });
      const [squats] = ids(state);
      state = openStepPanel(openStep(state, squats, RECENT), squats, RECENT, 'reps');
      expect(state.panel).toMatchObject({ stepId: squats, side: 'reps', reps: { picks: [5, 10, 15, 20] } });

      state = switchPanelSide(state, 'timer');
      expect(state.panel?.side).toBe('timer');
      expect(openStepPanel(state, squats, RECENT, 'timer').panel?.side).toBe('timer');
    });

    it('steps reps by one, turns them off below 1, gives 1 from off, and steps by five deep into a hold', () => {
      let state = createEditorState({ kind: 'edit', routine: morning });
      const [squats] = ids(state);
      state = openStepPanel(openStep(state, squats, RECENT), squats, RECENT, 'reps');

      state = pressPanelReps(state, 1);
      expect(realSteps(state)[0].targetReps).toBe(16);
      state = pickPanelReps(state, 1);
      state = pressPanelReps(state, -1);
      expect(realSteps(state)[0].targetReps).toBeNull();
      state = pressPanelReps(state, 1);
      expect(realSteps(state)[0].targetReps).toBe(1);
      state = pressPanelReps(state, 1, REPS_FAST_AFTER_REPEATS + 1);
      expect(realSteps(state)[0].targetReps).toBe(5);
    });

    // The 0 rule: 0 is offered only for a step whose saved target was 0 when the editor opened.
    it('reaches 0 only on a step that was saved with 0', () => {
      let state = createEditorState({ kind: 'edit', routine: morning });
      const [squats, , pushUps] = ids(state);
      state = openStepPanel(openStep(state, pushUps, RECENT), pushUps, RECENT, 'reps');
      expect(state.panel?.reps.picks).toEqual([0, 5, 10, 15]);
      state = pressPanelReps(state, 1);
      state = pressPanelReps(state, -1);
      expect(realSteps(state)[2].targetReps).toBe(0);
      state = pressPanelReps(state, -1);
      expect(realSteps(state)[2].targetReps).toBeNull();

      state = openStepPanel(openStep(state, squats, RECENT), squats, RECENT, 'reps');
      state = pickPanelReps(state, 1);
      state = pressPanelReps(state, -1);
      expect(realSteps(state)[0].targetReps).toBeNull();
    });

    it('gives the open step its times and rep chips again on Done, with neither half chosen', () => {
      let state = createEditorState({ kind: 'edit', routine: morning });
      const [squats] = ids(state);
      state = pickOpenSide(openStep(state, squats, RECENT), 'reps');
      state = openStepPanel(state, squats, RECENT, 'reps');
      state = pickPanelReps(state, 25);

      state = closeStepPanel(state, RECENT).state;

      expect(state.panel).toBeNull();
      expect(state.open?.side).toBeNull();
      expect(state.open?.repsChips).toEqual([5, 10, 15, 25]);
    });

    it('saves target reps, and changing them marks the routine changed', () => {
      const state = createEditorState({ kind: 'edit', routine: morning });
      const snapshot = editorSnapshot(state);
      expect(routineInput(state).steps.map((step) => step.targetReps)).toEqual([15, 12, 0, null]);

      const changed = setStepReps(state, ids(state)[0], 18);
      expect(isDirty(changed, snapshot)).toBe(true);
      expect(routineInput(changed).steps[0].targetReps).toBe(18);
    });

    it('gives a new step no reps', () => {
      const state = addStep(createEditorState({ kind: 'edit', routine: morning }), 'n1', RECENT);
      expect(realSteps(state)[4]).toMatchObject({ localId: 'n1', targetReps: null });
      expect(state.open?.repsChips).toEqual([5, 10, 15, 20]);
    });
  });
});

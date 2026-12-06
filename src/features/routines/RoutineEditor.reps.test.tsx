import { fireEvent, screen, waitFor, within } from '@testing-library/react-native';

import { getRoutine } from './repository';
import {
  existing,
  renderEditor,
  setupEditorDatabase as setupDb,
  showReps,
  showTimes,
  tapToEdit,
} from './RoutineEditor.testSupport';

/** Morning reset: Squats (45s, 15 reps), Push-ups (10 reps), and a 0 a finished run left on Plank. */
async function morning(database: Awaited<ReturnType<typeof setupDb>>) {
  return existing(database, {
    title: 'Morning reset',
    steps: [
      { text: 'Squats', timerSeconds: 45, targetReps: 15 },
      { text: 'Push-ups', targetReps: 10 },
      { text: 'Plank', timerSeconds: 30, targetReps: 0 },
      { text: 'Open the blinds' },
    ],
  });
}

const press = (id: string) => {
  fireEvent(screen.getByTestId(id), 'pressIn');
  fireEvent(screen.getByTestId(id), 'pressOut');
};

describe('RoutineEditor reps (Round 30A)', () => {
  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('shows a closed step’s time and reps in one badge, a clock and a tally', async () => {
    const database = await setupDb();
    await renderEditor({ initialRoutine: await morning(database) }, { database });

    expect(screen.getByTestId('step-clock-0')).toHaveProp('accessibilityLabel', 'Timer and reps for step 1: 45 seconds, 15 reps');
    expect(screen.getByTestId('step-clock-0')).toHaveTextContent('45s15');
    expect(screen.getByTestId('step-clock-1')).toHaveProp('accessibilityLabel', 'Reps for step 2: 10 reps');
    expect(screen.getByTestId('step-clock-2')).toHaveTextContent('30s0');
    expect(screen.queryByTestId('step-clock-3')).toBeNull();
  });

  it('opens a step with its Timer | Reps switch, neither half chosen, and both values on show', async () => {
    const database = await setupDb();
    await renderEditor({ initialRoutine: await morning(database) }, { database });

    tapToEdit(0);

    expect(screen.getByTestId('step-switch-0-timer')).toHaveTextContent('45s');
    expect(screen.getByTestId('step-switch-0-reps')).toHaveTextContent('15 reps');
    expect(screen.queryByTestId('step-chips-0')).toBeNull();
    expect(screen.queryByTestId('step-reps-chips-0')).toBeNull();
  });

  it('shows a half’s chips when tapped, the other half’s instead when that is tapped, and none when tapped again', async () => {
    const database = await setupDb();
    await renderEditor({ initialRoutine: await morning(database) }, { database });
    tapToEdit(0);

    showReps(0);
    expect(screen.getByTestId('step-reps-chips-0')).toBeOnTheScreen();
    expect(
      within(screen.getByTestId('step-reps-chips-0')).getAllByRole('radio').map((chip) => chip.props.accessibilityLabel),
    ).toEqual(['No reps', '5 reps', '10 reps', '15 reps', '20 reps']);
    expect(screen.getByTestId('step-switch-0-reps')).toHaveProp('accessibilityState', { expanded: true });

    showTimes(0);
    expect(screen.queryByTestId('step-reps-chips-0')).toBeNull();
    expect(screen.getByTestId('step-switch-0-timer')).toHaveProp('accessibilityState', { expanded: true });
    expect(screen.getByTestId('step-switch-0-reps')).toHaveProp('accessibilityState', { expanded: false });

    showTimes(0);
    expect(screen.queryByTestId('step-chips-0')).toBeNull();
    expect(screen.getByTestId('step-switch-0-timer')).toHaveProp('accessibilityState', { expanded: false });
    expect(screen.queryByTestId('step-reps-chips-0')).toBeNull();
  });

  it('sets reps from a chip and takes them off with No reps, keeping the step open', async () => {
    const database = await setupDb();
    await renderEditor({ initialRoutine: await morning(database) }, { database });
    tapToEdit(1);
    showReps(1);

    fireEvent.press(screen.getByTestId('step-reps-chip-1-20'));
    expect(screen.getByTestId('step-switch-1-reps')).toHaveTextContent('20 reps');
    expect(within(screen.getByTestId('step-reps-chips-1')).getByRole('radio', { name: '20 reps' })).toBeChecked();
    expect(screen.getByTestId('save')).toBeOnTheScreen();

    fireEvent.press(screen.getByTestId('step-reps-chip-1-none'));
    expect(screen.getByTestId('step-switch-1-reps')).toHaveTextContent('No reps');
    expect(screen.getByTestId('step-text-1')).toBeOnTheScreen();
  });

  it('opens the panel on the reps side from the rep chips’ ⋯, titled with the step\'s words and number, and switches it to the timer side', async () => {
    const database = await setupDb();
    await renderEditor({ initialRoutine: await morning(database) }, { database });
    tapToEdit(0);

    showReps(0);
    fireEvent.press(screen.getByTestId('step-reps-more-0'));
    expect(screen.getByTestId('timer-panel')).toBeOnTheScreen();
    // The panel's title is the step's words, with its number under them (Round 30A2).
    expect(within(screen.getByTestId('timer-panel')).getByText('Squats')).toBeOnTheScreen();
    expect(within(screen.getByTestId('timer-panel')).getByText('Step 1')).toBeOnTheScreen();
    expect(screen.getByTestId('panel-switch-reps')).toHaveProp('accessibilityState', { selected: true });
    expect(screen.getByTestId('reps-readout')).toHaveTextContent('15 reps');
    expect(screen.getByTestId('panel-switch-timer')).toHaveTextContent('Timer45s');

    fireEvent.press(screen.getByTestId('panel-switch-timer'));
    expect(screen.getByTestId('timer-readout')).toHaveTextContent('45s');
    expect(screen.queryByTestId('reps-readout')).toBeNull();
  });

  it('steps reps with − and +, takes them off below 1, and saves what Done leaves', async () => {
    const database = await setupDb();
    const routine = await morning(database);
    const { onSaved } = await renderEditor({ initialRoutine: routine }, { database });
    tapToEdit(0);
    showReps(0);
    fireEvent.press(screen.getByTestId('step-reps-more-0'));

    press('reps-plus');
    press('reps-plus');
    expect(screen.getByTestId('reps-readout')).toHaveTextContent('17 reps');
    fireEvent.press(screen.getByTestId('panel-reps-chip-none'));
    expect(screen.getByTestId('reps-readout')).toHaveTextContent('Off');
    press('reps-plus');
    expect(screen.getByTestId('reps-readout')).toHaveTextContent('1 rep');
    press('reps-minus');
    expect(screen.getByTestId('reps-readout')).toHaveTextContent('Off');
    fireEvent.press(screen.getByTestId('panel-reps-chip-20'));

    fireEvent.press(screen.getByTestId('timer-done'));
    expect(screen.queryByTestId('timer-panel')).toBeNull();
    expect(screen.getByTestId('step-switch-0-reps')).toHaveTextContent('20 reps');

    fireEvent.press(screen.getByTestId('save'));
    await waitFor(() => expect(onSaved).toHaveBeenCalledTimes(1));
    expect((await getRoutine(database, routine.id))?.steps.map((step) => step.targetReps)).toEqual([20, 10, 0, null]);
  });

  // A 0 left by a finished run: shown and kept, dialed to only while it was saved as 0.
  it('shows a step\'s saved target of 0 as a chip, and lets − reach 0 again before Off', async () => {
    const database = await setupDb();
    await renderEditor({ initialRoutine: await morning(database) }, { database });
    tapToEdit(2);
    showReps(2);
    expect(within(screen.getByTestId('step-reps-chips-2')).getByRole('radio', { name: '0 reps' })).toBeChecked();

    fireEvent.press(screen.getByTestId('step-reps-more-2'));
    press('reps-plus');
    press('reps-minus');
    expect(screen.getByTestId('reps-readout')).toHaveTextContent('0 reps');
    press('reps-minus');
    expect(screen.getByTestId('reps-readout')).toHaveTextContent('Off');
  });
});

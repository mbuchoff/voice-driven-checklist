import { fireEvent, render, screen } from '@testing-library/react-native';

import { RUN_COLORS } from './runColors';
import { StepReps } from './RunReps';
import { REPS_BASE } from './repsLine';
import { restingMove, type MoveState } from './stepMoves';

const state = {
  scenes: { value: [] },
  move: { value: restingMove(1) },
  t: { value: 1 },
  lift: { value: 0 },
} as unknown as MoveState;

const squats = (confirmed: boolean, onEmHeight: (height: number) => void) => (
  <StepReps
    stepIndex={1}
    stepText="Squats"
    value={15}
    target={15}
    confirmed={confirmed}
    active
    unitWidth={600}
    colors={RUN_COLORS.light}
    state={state}
    onChange={jest.fn()}
    onConfirm={jest.fn()}
    onReopen={jest.fn()}
    onEmHeight={onEmHeight}
    cardReps={null}
  />
);

const laidOut = (height: number) =>
  fireEvent(screen.getByTestId('run-reps-body-1'), 'layout', { nativeEvent: { layout: { x: 0, y: 0, width: 300, height } } });

describe('StepReps', () => {
  it('tells the height its dial and label take, which every step\'s reps are placed by, and not the shorter count once confirmed', () => {
    const onEmHeight = jest.fn();
    const { rerender } = render(squats(false, onEmHeight));
    laidOut(66);

    rerender(squats(true, onEmHeight));
    laidOut(44);

    expect(onEmHeight.mock.calls).toEqual([[66 / REPS_BASE]]);
  });
});

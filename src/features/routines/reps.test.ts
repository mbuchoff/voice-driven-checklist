import { pressRepsStepper, repsCandidates } from './reps';

describe('rep chips', () => {
  it('offers 5, 10, 15 and 20 when a step has no reps', () => {
    expect(repsCandidates(null)).toEqual([5, 10, 15, 20]);
  });

  it('always includes the step’s own target reps, smallest first, four in all', () => {
    expect(repsCandidates(15)).toEqual([5, 10, 15, 20]);
    expect(repsCandidates(12)).toEqual([5, 10, 12, 15]);
    expect(repsCandidates(40)).toEqual([5, 10, 15, 40]);
  });

  // A 0 left by a finished run is the step's own, so it shows as a chip.
  it('includes a target of 0', () => {
    expect(repsCandidates(0)).toEqual([0, 5, 10, 15]);
  });
});

describe('the reps − / +', () => {
  // The lowest is 0 only for a step whose saved target was 0 when the editor opened.
  it('reaches 0 only when the lowest number is 0, and turns reps off below it', () => {
    expect(pressRepsStepper(1, -1, 0)).toBe(0);
    expect(pressRepsStepper(0, -1, 0)).toBeNull();
    expect(pressRepsStepper(0, 1, 0)).toBe(1);
  });

  it('moves by five to a multiple of five while held long', () => {
    expect(pressRepsStepper(12, 1, 1, 5)).toBe(15);
    expect(pressRepsStepper(15, 1, 1, 5)).toBe(20);
    expect(pressRepsStepper(12, -1, 1, 5)).toBe(10);
    expect(pressRepsStepper(10, -1, 1, 5)).toBe(5);
    expect(pressRepsStepper(3, -1, 1, 5)).toBeNull();
    expect(pressRepsStepper(3, -1, 0, 5)).toBe(0);
  });

  it('stops at 999', () => {
    expect(pressRepsStepper(999, 1, 1)).toBe(999);
    expect(pressRepsStepper(997, 1, 1, 5)).toBe(999);
  });
});

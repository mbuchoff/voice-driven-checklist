import { act, renderHook } from '@testing-library/react-native';
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { AppState, type AppStateStatus } from 'react-native';

import { useRunScreenAwake } from './useRunScreenAwake';

jest.mock('expo-keep-awake', () => ({
  activateKeepAwakeAsync: jest.fn(async () => undefined),
  deactivateKeepAwake: jest.fn(async () => undefined),
}));

const activate = jest.mocked(activateKeepAwakeAsync);
const deactivate = jest.mocked(deactivateKeepAwake);
const settle = () => act(async () => {});
const originalState = Object.getOwnPropertyDescriptor(AppState, 'currentState')!;

beforeEach(() => {
  jest.clearAllMocks();
  Object.defineProperty(AppState, 'currentState', { configurable: true, value: 'active' });
});

afterEach(() => {
  jest.restoreAllMocks();
  Object.defineProperty(AppState, 'currentState', originalState);
});

it('requests a screen wake lock for an unpaused run in the foreground and releases it on Pause, backgrounding or leaving the run', async () => {
  let changeState: (state: AppStateStatus) => void = () => undefined;
  jest.spyOn(AppState, 'addEventListener').mockImplementation((_event, handler) => {
    changeState = handler as typeof changeState;
    return { remove: jest.fn() };
  });
  const { rerender, unmount } = renderHook(useRunScreenAwake, { initialProps: true });
  await settle();
  const [tag] = activate.mock.calls[0];
  rerender(false);
  await settle();
  expect(deactivate.mock.calls).toEqual([[tag]]);

  rerender(true);
  await settle();
  expect(activate.mock.calls).toEqual([[tag], [tag]]);

  changeState('background');
  await settle();
  expect(deactivate.mock.calls).toEqual([[tag], [tag]]);
  changeState('active');
  await settle();
  expect(activate.mock.calls).toEqual([[tag], [tag], [tag]]);

  unmount();
  await settle();
  expect(deactivate.mock.calls).toEqual([[tag], [tag], [tag]]);
});

it('after activation and release fail, resuming the run can request the wake lock again', async () => {
  activate.mockRejectedValueOnce(new Error('Wake lock unavailable'));
  deactivate.mockRejectedValueOnce(new Error('No lock to release'));
  const { rerender, unmount } = renderHook(useRunScreenAwake, { initialProps: true });
  await settle();
  rerender(false);
  await settle();
  rerender(true);
  await settle();
  expect(activate).toHaveBeenCalledTimes(2);
  unmount();
  await settle();
});

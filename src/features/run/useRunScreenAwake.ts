import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import { useEffect, useId, useRef } from 'react';
import { AppState } from 'react-native';

export function useRunScreenAwake(active: boolean) {
  const tag = useId();
  const pending = useRef(Promise.resolve());

  useEffect(() => {
    if (!active) return;
    let keepingAwake = false;
    const operations = pending;
    const update = (keepAwake: boolean) => {
      if (keepAwake === keepingAwake) return;
      keepingAwake = keepAwake;
      // A web activation can still be pending when visibility changes.
      operations.current = operations.current
        .then(() => keepAwake ? activateKeepAwakeAsync(tag) : deactivateKeepAwake(tag))
        .catch(() => undefined);
    };

    const originalState = AppState.currentState;
    update(originalState == null || originalState === 'active');
    const app = AppState.addEventListener('change', (state) => update(state === 'active'));
    return () => {
      app.remove();
      update(false);
    };
  }, [active, tag]);
}

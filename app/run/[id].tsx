import { useFocusEffect, useLocalSearchParams, useRouter } from 'expo-router';
import * as ScreenOrientation from 'expo-screen-orientation';
import { setStatusBarHidden } from 'expo-status-bar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Platform, Text, View } from 'react-native';

import { confirmAction } from '@/src/components/confirm';
import { useDatabase } from '@/src/db/DatabaseProvider';
import { RunScreen, type RunScreenProps } from '@/src/features/run/RunScreen';
import { createSnapshot } from '@/src/features/run/snapshot';
import { requestRunStopConfirmation } from '@/src/features/run/stopConfirmation';
import type { RoutineRunSnapshot } from '@/src/features/run/types';
import { getRoutine, saveConfirmedReps } from '@/src/features/routines/repository';
import type { ConfirmedReps } from '@/src/features/routines/types';
import { useDevicePreferences } from '@/src/features/settings/DevicePreferencesProvider';
import { CueSoundPlayer } from '@/src/services/audio/CueSoundPlayer';
import type { RunCommand } from '@/src/features/run/commandParser';
import { createSpeechAdapters } from '@/src/services/speech/createSpeechAdapters';
import { checkListening, watchListeningAccess, type ListeningIssue } from '@/src/services/speech/listening';
import {
  setListeningNotificationStopHandler,
  startListeningNotification,
  stopListeningNotification,
} from '@/src/services/speech/foregroundService';

type LoadState =
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'empty' }
  | {
      kind: 'ready';
      snapshot: RoutineRunSnapshot;
      initialAvailability: RunScreenProps['initialAvailability'];
    };

export default function RunRoute() {
  const router = useRouter();
  const db = useDatabase();
  const { preferences } = useDevicePreferences();
  const { id } = useLocalSearchParams<{ id: string }>();

  // Speech adapters live for the lifetime of the route. createSpeechAdapters
  // returns either real expo-speech / expo-speech-recognition wrappers, or
  // the deterministic fakes when EXPO_PUBLIC_USE_TEST_SPEECH_ADAPTER=true.
  const adapters = useMemo(() => createSpeechAdapters(), []);
  const cueSound = useMemo(() => new CueSoundPlayer(), []);
  const stopConfirmationPendingRef = useRef(false);
  const voiceRunStarted = useRef(false);
  const listening = preferences.listening;

  useEffect(() => {
    cueSound.setFamily(preferences.sound);
    if (Platform.OS === 'android') cueSound.warmPlaybackEngine();
  }, [cueSound, preferences.sound]);

  useEffect(() => () => cueSound.release(), [cueSound]);

  const [loadState, setLoadState] = useState<LoadState>({ kind: 'loading' });

  const stopRunResources = useCallback(async () => {
    const stopPlayback = adapters.playback.stop();
    if (!voiceRunStarted.current) {
      await stopPlayback.catch(() => undefined);
      return;
    }
    await Promise.allSettled([stopPlayback, adapters.recognition.stopListening(), stopListeningNotification()]);
  }, [adapters]);

  const exitRun = useCallback(async () => {
    cueSound.release();
    await stopRunResources();
    router.replace('/');
  }, [cueSound, router, stopRunResources]);

  const confirmAndExitRun = useCallback(async () => {
    await requestRunStopConfirmation({
      confirm: confirmAction,
      exitRun,
      pendingRef: stopConfirmationPendingRef,
    });
  }, [exitRun]);

  const stopRunResourcesInBackground = useCallback(() => {
    void stopRunResources();
  }, [stopRunResources]);

  useEffect(() => {
    if (!id) return;
    let cancelled = false;
    (async () => {
      const routine = await getRoutine(db, id);
      if (cancelled) return;
      if (!routine) {
        setLoadState({ kind: 'missing' });
        return;
      }
      if (routine.steps.length === 0) {
        setLoadState({ kind: 'empty' });
        return;
      }
      const snapshot = createSnapshot(routine);
      const [playbackAvail, voiceIssue] = await Promise.all([
        adapters.playback.isAvailable(),
        listening ? checkListening(adapters.recognition).catch(() => 'recognizer' as const) : null,
      ]);
      if (cancelled) return;
      setLoadState({
        kind: 'ready',
        snapshot,
        initialAvailability: {
          spokenPlaybackAvailable: playbackAvail,
          listeningAccess: !listening ? { kind: 'off' }
            : voiceIssue ? { kind: 'unavailable', issue: voiceIssue } : { kind: 'available' },
        },
      });
    })();
    return () => {
      cancelled = true;
    };
  }, [adapters, db, id, listening]);

  // Route-leave: dispose adapters when leaving (RunScreen also disposes on
  // unmount, but back-to-back navigations may dispose before unmount fires).
  useFocusEffect(
    useCallback(() => {
      return stopRunResourcesInBackground;
    }, [stopRunResourcesInBackground]),
  );

  // Web tab-close: best-effort stop on pagehide.
  useEffect(() => {
    if (Platform.OS !== 'web') return;
    window.addEventListener('pagehide', stopRunResourcesInBackground);
    window.addEventListener('beforeunload', stopRunResourcesInBackground);
    return () => {
      window.removeEventListener('pagehide', stopRunResourcesInBackground);
      window.removeEventListener('beforeunload', stopRunResourcesInBackground);
    };
  }, [stopRunResourcesInBackground]);

  const voiceAvailable = loadState.kind === 'ready' && loadState.initialAvailability.listeningAccess.kind === 'available';
  useEffect(() => voiceAvailable ? setListeningNotificationStopHandler(exitRun) : undefined, [exitRun, voiceAvailable]);

  // A run is sideways, either way round, with no status bar; the rest of the app is upright.
  // (Hidden imperatively: the root layout's <StatusBar> entry would override a hidden one here.)
  useEffect(() => {
    if (Platform.OS === 'web') return;
    void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.LANDSCAPE).catch(() => undefined);
    setStatusBarHidden(true, 'fade');
    return () => {
      setStatusBarHidden(false, 'fade');
      void ScreenOrientation.lockAsync(ScreenOrientation.OrientationLock.PORTRAIT_UP).catch(() => undefined);
    };
  }, []);

  const routineTitle = loadState.kind === 'ready' ? loadState.snapshot.routineTitle : '';
  const startVoiceRun = useCallback(
    () => {
      voiceRunStarted.current = true;
      return startListeningNotification(routineTitle);
    },
    [routineTitle],
  );
  const watchVoiceAccess = useCallback(
    (onIssue: (issue: ListeningIssue) => void) => watchListeningAccess(adapters.recognition, onIssue),
    [adapters],
  );
  const playCompletionSound = useCallback(
    async () => {
      await cueSound.play('complete');
    },
    [cueSound],
  );
  // A finished run's confirmed reps become each step's target reps.
  const routineId = loadState.kind === 'ready' ? loadState.snapshot.routineId : null;
  const saveReps = useCallback(
    async (confirmed: ConfirmedReps[]) => {
      if (routineId && confirmed.length) await saveConfirmedReps(db, routineId, confirmed);
    },
    [db, routineId],
  );
  const playActionCue = useCallback(
    (action: RunCommand) => cueSound.play(action),
    [cueSound],
  );

  const prepareTick = useCallback(() => cueSound.prepareTick(), [cueSound]);

  if (loadState.kind === 'loading') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator />
      </View>
    );
  }

  if (loadState.kind === 'missing') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <Text>That routine no longer exists.</Text>
      </View>
    );
  }

  if (loadState.kind === 'empty') {
    return (
      <View style={{ flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        <Text>This routine has no steps. Add at least one before starting.</Text>
      </View>
    );
  }

  return (
    <RunScreen
      key={`${id}:${loadState.initialAvailability.listeningAccess.kind !== 'off'}`}
      snapshot={loadState.snapshot}
      playback={adapters.playback}
      recognition={adapters.recognition}
      initialAvailability={loadState.initialAvailability}
      onExit={exitRun}
      onRequestStop={confirmAndExitRun}
      onCompletion={playCompletionSound}
      onSaveReps={saveReps}
      onCue={playActionCue}
      prepareTick={preferences.sound === 'quiet' ? undefined : prepareTick}
      onVoiceRunStart={startVoiceRun}
      onVoiceRunStop={stopListeningNotification}
      watchVoiceAccess={watchVoiceAccess}
    />
  );
}

import { ExpoSpeechRecognitionModule } from 'expo-speech-recognition';
import type { EventSubscription } from 'expo-modules-core';
import { Platform } from 'react-native';

import type {
  RecognitionListenOptions,
  RecognitionPermission,
  SpeechRecognitionAdapter,
} from './adapters';

let activeRecognition: ExpoRecognitionAdapter | null = null;

export class ExpoRecognitionAdapter implements SpeechRecognitionAdapter {
  private subscriptions: EventSubscription[] = [];
  private generation = 0;

  async isAvailable(): Promise<boolean> {
    try {
      return ExpoSpeechRecognitionModule.isRecognitionAvailable();
    } catch {
      return false;
    }
  }

  async checkPermission(): Promise<RecognitionPermission> {
    if (Platform.OS === 'web') return checkWebMicrophone();
    try {
      return recognitionPermission(await ExpoSpeechRecognitionModule.getPermissionsAsync());
    } catch {
      return 'unavailable';
    }
  }

  async requestPermissionsIfNeeded(): Promise<RecognitionPermission> {
    if (Platform.OS === 'web') {
      const before = await checkWebMicrophone();
      if (before !== 'denied') return before;
      try {
        const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
        for (const track of stream.getTracks()) track.stop();
        return await checkWebMicrophone() === 'granted' ? 'granted' : 'unavailable';
      } catch (error) {
        const name = (error as { name?: string } | null)?.name;
        return name === 'NotAllowedError' || name === 'SecurityError' ? 'denied' : 'unavailable';
      }
    }
    try {
      return recognitionPermission(await ExpoSpeechRecognitionModule.requestPermissionsAsync());
    } catch {
      return 'unavailable';
    }
  }

  async startListening(options: RecognitionListenOptions): Promise<void> {
    const generation = ++this.generation;
    this.clearSubscriptions();
    if (Platform.OS === 'web') {
      const permission = await checkWebMicrophone();
      if (generation !== this.generation) return;
      if (permission !== 'granted') {
        options.onError(permission === 'denied' ? 'not-allowed' : 'service-not-allowed');
        return;
      }
    }

    this.subscriptions.push(
      ExpoSpeechRecognitionModule.addListener('start', options.onReady),
      ExpoSpeechRecognitionModule.addListener('result', (event) => {
        const first = event.results[0];
        if (!first) return;
        options.onResult({ transcript: first.transcript, isFinal: event.isFinal });
      }),
      ExpoSpeechRecognitionModule.addListener('nomatch', () => {
        options.onError('no-match');
      }),
      ExpoSpeechRecognitionModule.addListener('error', (event) => {
        options.onError(event.error);
      }),
      ExpoSpeechRecognitionModule.addListener('end', () => {
        options.onError('aborted');
      }),
    );

    if (activeRecognition !== this) activeRecognition?.clearSubscriptions();
    activeRecognition = this;
    ExpoSpeechRecognitionModule.start({
      lang: options.locale,
      continuous: supportsSegmentedContinuousRecognition(),
      interimResults: true,
      maxAlternatives: 1,
      contextualStrings: ['next', 'repeat', 'previous'],
      androidIntentOptions: {
        EXTRA_LANGUAGE_MODEL: 'web_search',
      },
      iosTaskHint: 'confirmation',
      iosCategory: {
        category: 'playAndRecord',
        categoryOptions: ['mixWithOthers', 'defaultToSpeaker', 'allowBluetooth'],
        mode: 'spokenAudio',
      },
    });
  }

  async stopListening(): Promise<void> {
    this.generation += 1;
    this.clearSubscriptions();
    if (activeRecognition !== this) return;
    activeRecognition = null;
    try {
      ExpoSpeechRecognitionModule.stop();
    } catch {
      // Stop can emit `end` synchronously or throw when no native session remains.
    }
  }

  async dispose(): Promise<void> {
    await this.stopListening();
  }

  private clearSubscriptions() {
    for (const sub of this.subscriptions) sub.remove();
    this.subscriptions = [];
  }
}

function recognitionPermission(result: { granted: boolean }): RecognitionPermission {
  return result.granted ? 'granted' : 'denied';
}

async function checkWebMicrophone(): Promise<RecognitionPermission> {
  if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) return 'unavailable';
  try {
    const permission = await navigator.permissions?.query({ name: 'microphone' as PermissionName });
    if (permission?.state === 'granted') return 'granted';
    return permission?.state === 'prompt' || permission?.state === 'denied' ? 'denied' : 'unavailable';
  } catch {
    // A browser without a nonprompting microphone check must not start recognition in a run.
    return 'unavailable';
  }
}

function supportsSegmentedContinuousRecognition(): boolean {
  return Platform.OS === 'android' && Number(Platform.Version) >= 33;
}

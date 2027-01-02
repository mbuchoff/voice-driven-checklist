import { ExpoRecognitionAdapter } from './expoRecognitionAdapter';
import { Platform } from 'react-native';

type Listener = (event: unknown) => void;

const mockListeners = new Map<string, Listener[]>();
const mockRemoved = new Set<Listener>();

function emit(name: string, event: unknown) {
  const subs = mockListeners.get(name) ?? [];
  for (const fn of subs) {
    if (!mockRemoved.has(fn)) fn(event);
  }
}

jest.mock('expo-speech-recognition', () => ({
  __esModule: true,
  ExpoSpeechRecognitionModule: {
    isRecognitionAvailable: jest.fn(),
    requestPermissionsAsync: jest.fn(),
    start: jest.fn(),
    stop: jest.fn(),
    addListener: jest.fn((name: string, listener: Listener) => {
      const subs = mockListeners.get(name) ?? [];
      subs.push(listener);
      mockListeners.set(name, subs);
      return {
        remove: () => {
          mockRemoved.add(listener);
        },
      };
    }),
  },
}));

const Module = jest.requireMock('expo-speech-recognition').ExpoSpeechRecognitionModule as {
  isRecognitionAvailable: jest.Mock;
  requestPermissionsAsync: jest.Mock;
  start: jest.Mock;
  stop: jest.Mock;
  addListener: jest.Mock;
};

function setPlatform(os: 'android' | 'ios' | 'web', version: number = 35) {
  Object.defineProperty(Platform, 'OS', { configurable: true, get: () => os });
  Object.defineProperty(Platform, 'Version', { configurable: true, get: () => version });
}

beforeEach(() => {
  setPlatform('android');
  Module.isRecognitionAvailable.mockReset();
  Module.requestPermissionsAsync.mockReset();
  Module.start.mockReset();
  Module.stop.mockReset();
  Module.addListener.mockClear();
  mockListeners.clear();
  mockRemoved.clear();
});

describe('browser microphone permission', () => {
  const originalNavigator = Object.getOwnPropertyDescriptor(globalThis, 'navigator');
  afterEach(() => {
    if (originalNavigator) Object.defineProperty(globalThis, 'navigator', originalNavigator);
    else Reflect.deleteProperty(globalThis, 'navigator');
  });

  function browserMicrophone(state: PermissionState) {
    setPlatform('web');
    const stop = jest.fn();
    const query = jest.fn<Promise<{ state: PermissionState }>, []>().mockResolvedValue({ state });
    const getUserMedia = jest.fn(async () => ({ getTracks: () => [{ stop }] }));
    Object.defineProperty(globalThis, 'navigator', { configurable: true, value: {
      permissions: { query },
      mediaDevices: { getUserMedia },
    } });
    return { getUserMedia, stop, query };
  }

  it('releases the microphone as soon as the browser grants access', async () => {
    const { getUserMedia, stop, query } = browserMicrophone('granted');
    query.mockResolvedValueOnce({ state: 'prompt' });
    await expect(new ExpoRecognitionAdapter().requestPermissionsIfNeeded()).resolves.toBe('granted');
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it.each(['missing', 'rejected'] as const)('leaves browser Listening unavailable when the check without prompting is %s', async (failure) => {
    const { getUserMedia, query } = browserMicrophone('prompt');
    if (failure === 'missing') Reflect.deleteProperty(navigator, 'permissions');
    else query.mockRejectedValue(new Error('Microphone permission cannot be queried'));
    const adapter = new ExpoRecognitionAdapter();
    await expect(adapter.requestPermissionsIfNeeded()).resolves.toBe('unavailable');
    await expect(adapter.checkPermission()).resolves.toBe('unavailable');
    expect(getUserMedia).not.toHaveBeenCalled();
  });

  it('closes the microphone and keeps Listening unavailable if its permission cannot be checked after the user grants it', async () => {
    const { getUserMedia, stop, query } = browserMicrophone('prompt');
    query.mockRejectedValue(new Error('No microphone permission query')).mockResolvedValueOnce({ state: 'prompt' });
    await expect(new ExpoRecognitionAdapter().requestPermissionsIfNeeded()).resolves.toBe('unavailable');
    expect(getUserMedia).toHaveBeenCalledWith({ audio: true });
    expect(stop).toHaveBeenCalledTimes(1);
  });

  it('reports a browser denial when the user refuses microphone access', async () => {
    const { getUserMedia } = browserMicrophone('prompt');
    getUserMedia.mockRejectedValueOnce({ name: 'NotAllowedError' });
    await expect(new ExpoRecognitionAdapter().requestPermissionsIfNeeded()).resolves.toBe('denied');
  });

  it.each(['prompt', 'denied'] as const)('skips the microphone prompt and speech recognition at run start when browser permission is %s', async (state) => {
    const { getUserMedia } = browserMicrophone(state);
    const adapter = new ExpoRecognitionAdapter();
    const onError = jest.fn();
    await expect(adapter.checkPermission()).resolves.toBe('denied');
    await adapter.startListening({ locale: 'en-US', onReady: jest.fn(), onResult: jest.fn(), onError });
    expect(onError).toHaveBeenCalledWith('not-allowed');
    expect(getUserMedia).not.toHaveBeenCalled();
    expect(Module.start).not.toHaveBeenCalled();
  });
});

describe('ExpoRecognitionAdapter.isAvailable', () => {
  it('returns whatever the module reports', async () => {
    Module.isRecognitionAvailable.mockReturnValue(true);
    expect(await new ExpoRecognitionAdapter().isAvailable()).toBe(true);
    Module.isRecognitionAvailable.mockReturnValue(false);
    expect(await new ExpoRecognitionAdapter().isAvailable()).toBe(false);
  });

  it('returns false when the underlying call throws', async () => {
    Module.isRecognitionAvailable.mockImplementation(() => {
      throw new Error('not supported');
    });
    expect(await new ExpoRecognitionAdapter().isAvailable()).toBe(false);
  });
});

describe('ExpoRecognitionAdapter.requestPermissionsIfNeeded', () => {
  it('returns granted when the module reports granted', async () => {
    Module.requestPermissionsAsync.mockResolvedValue({ granted: true });
    expect(await new ExpoRecognitionAdapter().requestPermissionsIfNeeded()).toBe('granted');
  });

  it('returns denied when the module reports denied', async () => {
    Module.requestPermissionsAsync.mockResolvedValue({ granted: false });
    expect(await new ExpoRecognitionAdapter().requestPermissionsIfNeeded()).toBe('denied');
  });

  it('returns unavailable when the module throws', async () => {
    Module.requestPermissionsAsync.mockRejectedValue(new Error('boom'));
    expect(await new ExpoRecognitionAdapter().requestPermissionsIfNeeded()).toBe('unavailable');
  });
});

describe('ExpoRecognitionAdapter.startListening', () => {
  it('starts the module with the requested locale and forwards results', async () => {
    const adapter = new ExpoRecognitionAdapter();
    const onResult = jest.fn();
    const onError = jest.fn();

    await adapter.startListening({ locale: 'en-US', onReady: jest.fn(), onResult, onError });

    expect(Module.start).toHaveBeenCalledWith({
      lang: 'en-US',
      continuous: true,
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

    emit('result', {
      isFinal: true,
      results: [{ transcript: 'next', confidence: 0.9, segments: [] }],
    });

    expect(onResult).toHaveBeenCalledWith({ transcript: 'next', isFinal: true });
  });

  it('uses non-continuous iOS sessions so final results arrive before restart', async () => {
    setPlatform('ios');
    const adapter = new ExpoRecognitionAdapter();

    await adapter.startListening({ locale: 'en-US', onReady: jest.fn(), onResult: jest.fn(), onError: jest.fn() });

    expect(Module.start).toHaveBeenCalledWith(expect.objectContaining({
      continuous: false,
      interimResults: true,
    }));
  });

  it('uses non-continuous sessions on Android versions without segmented recognition', async () => {
    setPlatform('android', 32);
    const adapter = new ExpoRecognitionAdapter();

    await adapter.startListening({ locale: 'en-US', onReady: jest.fn(), onResult: jest.fn(), onError: jest.fn() });

    expect(Module.start).toHaveBeenCalledWith(expect.objectContaining({
      continuous: false,
      interimResults: true,
    }));
  });

  it('forwards error events', async () => {
    const adapter = new ExpoRecognitionAdapter();
    const onError = jest.fn();
    await adapter.startListening({ locale: 'en-US', onReady: jest.fn(), onResult: jest.fn(), onError });

    emit('error', { error: 'not-allowed', message: 'mic denied' });

    expect(onError).toHaveBeenCalledWith('not-allowed');
  });

  it('treats an unexpected end event as recoverable', async () => {
    const adapter = new ExpoRecognitionAdapter();
    const onError = jest.fn();
    await adapter.startListening({ locale: 'en-US', onReady: jest.fn(), onResult: jest.fn(), onError });

    emit('end', null);

    expect(onError).toHaveBeenCalledWith('aborted');
  });

  it('treats Android nomatch events as recoverable recognition misses', async () => {
    const adapter = new ExpoRecognitionAdapter();
    const onError = jest.fn();
    await adapter.startListening({ locale: 'en-US', onReady: jest.fn(), onResult: jest.fn(), onError });

    emit('nomatch', null);

    expect(onError).toHaveBeenCalledWith('no-match');
  });

  it('removes its listeners and stops the module on stopListening', async () => {
    const adapter = new ExpoRecognitionAdapter();
    const onResult = jest.fn();
    const onError = jest.fn();
    await adapter.startListening({ locale: 'en-US', onReady: jest.fn(), onResult, onError });

    await adapter.stopListening();

    expect(Module.stop).toHaveBeenCalled();
    emit('result', {
      isFinal: true,
      results: [{ transcript: 'next', confidence: 0.9, segments: [] }],
    });
    emit('end', null);
    expect(onResult).not.toHaveBeenCalled();
    expect(onError).not.toHaveBeenCalled();
  });

  it('stopping an old recognizer does not interrupt the new run’s commands', async () => {
    const first = new ExpoRecognitionAdapter();
    const next = new ExpoRecognitionAdapter();
    const oldResult = jest.fn();
    const newResult = jest.fn();
    const options = { locale: 'en-US', onReady: jest.fn(), onError: jest.fn() };
    await first.startListening({ ...options, onResult: oldResult });
    await next.startListening({ ...options, onResult: newResult });
    await first.stopListening();
    expect(Module.stop).not.toHaveBeenCalled();
    emit('result', { isFinal: true, results: [{ transcript: 'next' }] });
    expect(oldResult).not.toHaveBeenCalled();
    expect(newResult).toHaveBeenCalledWith({ isFinal: true, transcript: 'next' });
    await next.stopListening();
  });
});

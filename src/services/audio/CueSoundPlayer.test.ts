import { createAudioPlayer } from 'expo-audio';
import { Platform } from 'react-native';

import { CueSoundPlayer } from './CueSoundPlayer';

jest.mock('expo-audio', () => ({
  __esModule: true,
  createAudioPlayer: jest.fn(),
}));

const mockedCreateAudioPlayer = createAudioPlayer as jest.MockedFunction<
  typeof createAudioPlayer
>;

type Status = { playing: boolean; didJustFinish: boolean };
type StatusListener = (status: Status) => void;

function audioPlayer() {
  const listeners: StatusListener[] = [];
  const report = (status: Status) => listeners.forEach((listener) => listener(status));
  return {
    play: jest.fn(),
    release: jest.fn(),
    remove: jest.fn(),
    addListener: jest.fn((_event: string, listener: StatusListener) => {
      listeners.push(listener);
      return { remove: jest.fn() };
    }),
    start: () => report({ playing: true, didJustFinish: false }),
    finish: () => report({ playing: false, didJustFinish: true }),
  };
}

function createdPlayers() {
  return mockedCreateAudioPlayer.mock.results.map(
    (result) => result.value as ReturnType<typeof audioPlayer>,
  );
}

// Every player a test makes is released after it, with its cues' watchdogs.
const made: CueSoundPlayer[] = [];
function newCues() {
  const cues = new CueSoundPlayer();
  made.push(cues);
  return cues;
}
afterEach(() => {
  made.splice(0).forEach((cues) => cues.release());
});

describe('CueSoundPlayer', () => {
  beforeEach(() => {
    mockedCreateAudioPlayer.mockReset();
    mockedCreateAudioPlayer.mockImplementation(() => audioPlayer() as never);
  });

  it.each(['finish', 'cancel', 'timeout', 'failure', 'exit'] as const)('asks Expo to remove and release the Android tick player exactly once on %s', (ending) => {
    const originalOS = Platform.OS;
    Platform.OS = 'android';
    jest.useFakeTimers();
    const cues = newCues();
    try {
      cues.setFamily('chime');
      const tick = cues.prepareTick()!;
      const [player] = createdPlayers();
      if (ending === 'failure') player.play.mockImplementationOnce(() => { throw new Error('playback failed'); });
      if (ending !== 'cancel') tick.play();
      if (ending === 'finish') player.finish();
      if (ending === 'cancel') tick.cancel();
      if (ending === 'timeout') jest.advanceTimersByTime(3_000);
      if (ending === 'exit') cues.release();
      expect(player.remove).toHaveBeenCalledTimes(1);
      expect(player.release).toHaveBeenCalledTimes(1);
      tick.cancel();
      player.finish();
      cues.release();
      expect(player.remove).toHaveBeenCalledTimes(1);
      expect(player.release).toHaveBeenCalledTimes(1);
    } finally {
      cues.release();
      jest.useRealTimers();
      Platform.OS = originalOS;
    }
  });

  it('plays the requested cue from the chosen family', async () => {
    const cues = newCues();
    cues.setFamily('wood');

    await expect(cues.play('previous')).resolves.toBe(true);

    expect(mockedCreateAudioPlayer).toHaveBeenCalledWith(
      require('../../../assets/audio/cues/wood-previous.wav'),
    );
    expect(createdPlayers()[0].play).toHaveBeenCalledTimes(1);
  });

  it('releases the silent Android warm-up player and uses a new player for each cue', async () => {
    const cues = newCues();
    cues.setFamily('chime');
    const originalOS = Platform.OS;
    try {
      Platform.OS = 'android';
      cues.warmPlaybackEngine();
    } finally {
      Platform.OS = originalOS;
    }

    const [warmup] = createdPlayers();
    expect(mockedCreateAudioPlayer).toHaveBeenNthCalledWith(1);
    expect(warmup.play).not.toHaveBeenCalled();
    expect(warmup.remove).toHaveBeenCalledTimes(1);
    expect(warmup.release).toHaveBeenCalledTimes(1);

    await cues.play('next');
    await cues.play('next');

    const [, first, second] = createdPlayers();
    expect(createdPlayers()).toHaveLength(3);
    expect(second).not.toBe(first);
    expect(second.play).toHaveBeenCalledTimes(1);
  });

  it('lets go of a cue’s watchdog once it has finished', async () => {
    jest.useFakeTimers();
    try {
      const cues = newCues();
      cues.setFamily('ping');
      await cues.play('repeat');

      createdPlayers()[0].finish();

      expect(jest.getTimerCount()).toBe(0);
    } finally {
      jest.useRealTimers();
    }
  });

  it('frees a cue’s player once it has finished', async () => {
    const cues = newCues();
    cues.setFamily('ping');

    await cues.play('repeat');
    const [player] = createdPlayers();
    expect(player.release).not.toHaveBeenCalled();
    player.finish();

    expect(player.release).toHaveBeenCalledTimes(1);
  });

  it('cuts off a cue that is still sounding when the next one starts', async () => {
    const cues = newCues();
    cues.setFamily('ping');

    await cues.play('next');
    await cues.play('previous');

    const [first, second] = createdPlayers();
    expect(first.release).toHaveBeenCalledTimes(1);
    expect(second.release).not.toHaveBeenCalled();
  });

  it('plays a countdown tick and a step sound without interrupting either', async () => {
    const cues = newCues();
    cues.setFamily('chime');
    await cues.play('repeat');
    const tick = cues.prepareTick();
    const [repeat, countdown] = createdPlayers();
    expect(countdown.play).not.toHaveBeenCalled();

    tick?.play();
    expect(countdown.play).toHaveBeenCalledTimes(1);
    expect(repeat.release).not.toHaveBeenCalled();

    await cues.play('next');
    expect(countdown.release).not.toHaveBeenCalled();
    expect(repeat.release).toHaveBeenCalledTimes(1);
  });

  it('switching to Quiet stops the sounding tick and leaves the following seconds silent', () => {
    const cues = newCues();
    cues.setFamily('wood');
    const tick = cues.prepareTick();
    tick?.play();
    const [player] = createdPlayers();

    cues.setFamily('quiet');

    expect(player.release).toHaveBeenCalledTimes(1);
    expect(cues.prepareTick()).toBeNull();
  });

  it('keeps Quiet silent and stops a cue that is sounding', async () => {
    const cues = newCues();
    cues.setFamily('ping');
    await cues.play('next');

    cues.setFamily('quiet');
    await expect(cues.play('complete')).resolves.toBe(false);

    expect(createdPlayers()).toHaveLength(1);
    expect(createdPlayers()[0].release).toHaveBeenCalledTimes(1);
  });

  it('plays nothing once released', async () => {
    const cues = newCues();
    cues.setFamily('chime');
    await cues.play('next');

    cues.release();

    await expect(cues.play('next')).resolves.toBe(false);
    expect(createdPlayers()[0].release).toHaveBeenCalledTimes(1);
  });

  describe('logs', () => {
    let info: jest.SpyInstance;
    let warn: jest.SpyInstance;
    const logged = () => [...info.mock.calls, ...warn.mock.calls].map(([line]) => line);
    beforeEach(() => {
      info = jest.spyOn(console, 'info').mockImplementation(() => {});
      warn = jest.spyOn(console, 'warn').mockImplementation(() => {});
    });
    afterEach(() => {
      jest.useRealTimers();
      jest.restoreAllMocks();
    });

    it('each cue as the player reports it: playing, then finished', async () => {
      const cues = newCues();
      cues.setFamily('chime');
      await cues.play('next');
      const [player] = createdPlayers();

      player.start();
      player.start();
      player.finish();

      expect(logged()).toEqual(['[cue] next requested', '[cue] next playing', '[cue] next finished']);
    });

    it('a cue that never reports its end as timed out', async () => {
      jest.useFakeTimers();
      const cues = newCues();
      cues.setFamily('wood');
      await cues.play('repeat');

      jest.advanceTimersByTime(3000);

      expect(logged()).toEqual(['[cue] repeat requested', '[cue] repeat timed out']);
    });

    it('a cue that fails to play as failed', async () => {
      const cues = newCues();
      cues.setFamily('chime');
      mockedCreateAudioPlayer.mockImplementationOnce(() => {
        throw new Error('audio unavailable');
      });

      await cues.play('previous');

      expect(logged()).toEqual(['[cue] previous failed']);
    });
  });

  it('swallows audio failures so run controls remain usable', async () => {
    const cues = newCues();
    cues.setFamily('chime');
    mockedCreateAudioPlayer.mockImplementationOnce(() => {
      throw new Error('audio unavailable');
    });
    await expect(cues.play('next')).resolves.toBe(false);

    const failing = audioPlayer();
    failing.play.mockImplementation(() => {
      throw new Error('playback failed');
    });
    mockedCreateAudioPlayer.mockImplementationOnce(() => failing as never);
    await expect(cues.play('next')).resolves.toBe(false);
    expect(failing.release).toHaveBeenCalledTimes(1);
  });
});

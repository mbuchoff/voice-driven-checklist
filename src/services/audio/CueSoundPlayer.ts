import { createAudioPlayer, type AudioPlayer } from 'expo-audio';
import { Platform } from 'react-native';

import type { SoundPreference } from '@/src/features/settings/preferences';

import type { CueAction, PreparedTick } from './cues';
export { CUE_ACTIONS, SOUND_OPTIONS, type CueAction } from './cues';

const SOURCES: Record<Exclude<SoundPreference, 'quiet'>, Record<CueAction, number>> = {
  chime: {
    tick: require('../../../assets/audio/cues/chime-tick.wav'),
    next: require('../../../assets/audio/cues/chime-next.wav'),
    previous: require('../../../assets/audio/cues/chime-previous.wav'),
    repeat: require('../../../assets/audio/cues/chime-repeat.wav'),
    complete: require('../../../assets/audio/cues/chime-complete.wav'),
  },
  wood: {
    tick: require('../../../assets/audio/cues/wood-tick.wav'),
    next: require('../../../assets/audio/cues/wood-next.wav'),
    previous: require('../../../assets/audio/cues/wood-previous.wav'),
    repeat: require('../../../assets/audio/cues/wood-repeat.wav'),
    complete: require('../../../assets/audio/cues/wood-complete.wav'),
  },
  ping: {
    tick: require('../../../assets/audio/cues/ping-tick.wav'),
    next: require('../../../assets/audio/cues/ping-next.wav'),
    previous: require('../../../assets/audio/cues/ping-previous.wav'),
    repeat: require('../../../assets/audio/cues/ping-repeat.wav'),
    complete: require('../../../assets/audio/cues/ping-complete.wav'),
  },
};

// A cue that never reports its end is freed after this long anyway.
const CUE_MAX_MS = 3000;

function releasePlayer(player: AudioPlayer): void {
  try {
    // Android's native module holds a registry entry separate from the shared object.
    if (Platform.OS === 'android') player.remove();
  } finally {
    player.release();
  }
}

export class CueSoundPlayer {
  private static playbackEngineReady = false;
  private family: SoundPreference | null = null;
  // Each sounding cue's player, with the watchdog that frees it if it never
  // reports its end.
  private sounding = new Map<AudioPlayer, { action: CueAction; timer: ReturnType<typeof setTimeout> }>();

  /** The sound family cues play from (Quiet plays none). */
  setFamily(family: SoundPreference): void {
    if (this.family === family) return;
    this.stopSounding();
    this.family = family;
  }

  /** Load Android's playback engine before the run draws its first timer. */
  warmPlaybackEngine(): void {
    if (!this.family || this.family === 'quiet' || CueSoundPlayer.playbackEngineReady) return;
    try {
      // A player without a source initializes Media3 without opening an audio
      // track. Each scheduled tick still prepares its own source and player.
      const player = createAudioPlayer();
      releasePlayer(player);
      CueSoundPlayer.playbackEngineReady = true;
    } catch {
      // An unavailable audio engine must not prevent the run from opening.
    }
  }

  // Every cue gets a new player. A player prepared earlier keeps the audio
  // track it made then, and after the phone locks that track can be gone:
  // the first play after the lock then sounds like nothing at all.
  //
  // Each cue's result is logged as the player reports it (requested,
  // playing, finished, timed out or failed), so a silent cue shows up.
  async play(action: Exclude<CueAction, 'tick'>): Promise<boolean> {
    this.stopSounding('cue');
    const player = this.prepare(action);
    return player ? this.start(player, action) : false;
  }

  /** A fresh player close to its deadline can still play after the phone locks. */
  prepareTick(): PreparedTick | null {
    this.stopSounding('tick');
    const player = this.prepare('tick');
    if (!player) return null;
    return {
      play: () => { this.start(player, 'tick'); },
      cancel: () => this.free(player),
    };
  }

  private prepare(action: CueAction): AudioPlayer | null {
    const family = this.family;
    if (!family || family === 'quiet') return null;
    let player: AudioPlayer | null = null;
    try {
      const created = createAudioPlayer(SOURCES[family][action]);
      player = created;
      const timer = setTimeout(() => {
        console.warn(`[cue] ${action} timed out`);
        this.free(created);
      }, CUE_MAX_MS);
      this.sounding.set(created, { action, timer });
      let playing = false;
      created.addListener('playbackStatusUpdate', (status) => {
        if (status.playing && !playing) {
          playing = true;
          console.info(`[cue] ${action} playing`);
        }
        if (status.didJustFinish && this.sounding.has(created)) {
          console.info(`[cue] ${action} finished`);
          this.free(created);
        }
      });
      return created;
    } catch {
      console.warn(`[cue] ${action} failed`);
      if (player) this.free(player);
      return null;
    }
  }

  private start(player: AudioPlayer, action: CueAction): boolean {
    if (!this.sounding.has(player)) return false;
    try {
      player.play();
      console.info(`[cue] ${action} requested`);
      return true;
    } catch {
      // A cue must never prevent navigation, speech, or completion.
      console.warn(`[cue] ${action} failed`);
      this.free(player);
      return false;
    }
  }

  release(): void {
    this.stopSounding();
    this.family = null;
  }

  private stopSounding(group?: 'tick' | 'cue'): void {
    for (const [player, { action }] of this.sounding) {
      if (!group || (group === 'tick') === (action === 'tick')) this.free(player);
    }
  }

  private free(player: AudioPlayer): void {
    const playing = this.sounding.get(player);
    if (!playing) return;
    clearTimeout(playing.timer);
    this.sounding.delete(player);
    try {
      releasePlayer(player);
    } catch {
      // Releasing audio is best effort during navigation and app teardown.
    }
  }
}

import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

function readTick(family: string) {
  const wav = readFileSync(resolve(__dirname, `../../../assets/audio/cues/${family}-tick.wav`));
  const sampleRate = wav.readUInt32LE(24);
  const samples = Array.from({ length: wav.readUInt32LE(40) / 2 }, (_, i) =>
    wav.readInt16LE(44 + i * 2) / 32768,
  );
  return { sampleRate, samples };
}

function peak(samples: number[]) {
  return Math.max(...samples.map(Math.abs));
}

function bandRms({ sampleRate, samples }: ReturnType<typeof readTick>, lowHz: number, highHz: number) {
  const binWidth = sampleRate / samples.length;
  let energy = 0;
  // Evaluate the DFT bins in this band with the Goertzel recurrence.
  for (let bin = Math.ceil(lowHz / binWidth); bin <= Math.floor(highHz / binWidth); bin += 1) {
    const coefficient = 2 * Math.cos((2 * Math.PI * bin) / samples.length);
    let previous = 0;
    let beforePrevious = 0;
    for (const sample of samples) {
      const next = sample + coefficient * previous - beforePrevious;
      beforePrevious = previous;
      previous = next;
    }
    energy += previous ** 2 + beforePrevious ** 2 - coefficient * previous * beforePrevious;
  }
  return Math.sqrt(2 * energy) / samples.length;
}

const families = [
  ['Soft Chime', 'chime', 0.09],
  ['Wooden Tap', 'wood', 0.145],
  ['Bright Ping', 'ping', 0.085],
] as const;

describe('countdown tick audio', () => {
  it.each(families)('%s fades in and out and is silent after its short note', (_label, family, duration) => {
    const { sampleRate, samples } = readTick(family);
    const endOfNote = Math.floor(duration * sampleRate);

    expect(samples[0]).toBe(0);
    expect(peak(samples.slice(0, Math.floor(sampleRate / 4000)))).toBeLessThan(0.01);
    expect(peak(samples.slice(0, Math.floor(sampleRate / 100)))).toBeGreaterThan(0.75);
    expect(peak(samples.slice(endOfNote - Math.floor(sampleRate / 1000), endOfNote))).toBeLessThan(0.001);
    expect(peak(samples.slice(endOfNote))).toBe(0);
  });

  it.each(families)('%s supplies at least 250 ms of PCM and finishes within half a second', (_label, family) => {
    const { sampleRate, samples } = readTick(family);
    // The tested streaming AudioTrack started with capacity for 250 ms of PCM.
    expect(samples.length / sampleRate).toBeGreaterThanOrEqual(0.25);
    expect(samples.length / sampleRate).toBeLessThan(0.5);
  });

  it.each(families)('%s peaks between 80 and 90 percent of full scale', (_label, family) => {
    const level = peak(readTick(family).samples);
    expect(level).toBeGreaterThanOrEqual(0.8);
    expect(level).toBeLessThanOrEqual(0.9);
  });

  it('matches the three tick RMS levels within 1 dB over their first 100 ms in the 400 Hz to 4 kHz band', () => {
    const levels = families.map(([, family]) => {
      const { sampleRate, samples } = readTick(family);
      const frames = Math.round(sampleRate / 10);
      const window = Array.from({ length: frames }, (_, i) => samples[i] ?? 0);
      return bandRms({ sampleRate, samples: window }, 400, 4000);
    });
    expect(Math.min(...levels)).toBeGreaterThan(0.30);
    expect(20 * Math.log10(Math.max(...levels) / Math.min(...levels))).toBeLessThan(1);
  });
});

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

describe('countdown tick audio', () => {
  it.each([
    ['Soft Chime', 'chime', 0.08],
    ['Wooden Tap', 'wood', 0.06],
    ['Bright Ping', 'ping', 0.07],
  ])('%s retains its tick length, fades in and out, and stays below clipping', (_label, family, seconds) => {
    const { sampleRate, samples } = readTick(family);
    const endOfNote = Math.floor(seconds * sampleRate);

    expect(samples.length / sampleRate).toBeCloseTo(seconds + 0.02, 4);
    expect(samples[0]).toBe(0);
    expect(peak(samples.slice(0, Math.floor(sampleRate / 4000)))).toBeLessThan(0.01);
    expect(peak(samples.slice(endOfNote - Math.floor(sampleRate / 1000), endOfNote))).toBeLessThan(0.001);
    expect(peak(samples.slice(endOfNote))).toBe(0);
    expect(peak(samples)).toBeLessThan(0.98);
  });

  // Band RMS measured on the original shipped assets before raising the levels.
  it.each([
    ['Soft Chime', 'chime', 0.013142],
    ['Bright Ping', 'ping', 0.009363],
  ])('%s has four times its original RMS level in the 400 Hz to 4 kHz band', (_label, family, baseline) => {
    expect(bandRms(readTick(family), 400, 4000) / baseline).toBeCloseTo(4, 1);
  });

  it('Wooden Tap has four times its original RMS level around its 165 Hz note', () => {
    const originalLowNoteRms = 0.012465;
    expect(bandRms(readTick('wood'), 130, 200) / originalLowNoteRms).toBeCloseTo(4, 1);
  });

  it('Wooden Tap’s RMS level in the 400 Hz to 4 kHz band falls between Soft Chime and Bright Ping', () => {
    const chimeBand = bandRms(readTick('chime'), 400, 4000);
    const pingBand = bandRms(readTick('ping'), 400, 4000);
    const woodBand = bandRms(readTick('wood'), 400, 4000);

    expect(woodBand).toBeGreaterThan(Math.min(chimeBand, pingBand));
    expect(woodBand).toBeLessThan(Math.max(chimeBand, pingBand));
  });
});

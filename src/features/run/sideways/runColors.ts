/** The sideways run screen's colours (Run Round 14), light and dark. */
export type RunColors = {
  background1: string;
  background2: string;
  background3: string;
  text: string;
  muted: string;
  surface: string;
  border: string;
  accent: string;
  track: string;
  onAccent: string;
  ringCenter: string;
  card: string;
  ring: string;
  /** The mic's resting circle. */
  micTint: string;
};

const RING = '#2f6b57';

export const RUN_COLORS: Record<'light' | 'dark', RunColors> = {
  light: {
    background1: '#f7f1e7',
    background2: '#edf1e9',
    background3: '#e2ebe3',
    text: '#17382e',
    muted: 'rgba(23,56,46,0.57)',
    surface: 'rgba(255,253,249,0.72)',
    border: 'rgba(23,56,46,0.13)',
    accent: '#e97755',
    track: 'rgba(23,56,46,0.12)',
    onAccent: '#17382e',
    ringCenter: '#fffaf3',
    card: 'rgba(255,252,246,0.78)',
    ring: RING,
    micTint: 'rgba(239,145,111,0.18)',
  },
  dark: {
    background1: '#214d3e',
    background2: '#15352c',
    background3: '#0e281f',
    text: '#f8f4eb',
    muted: 'rgba(248,244,235,0.56)',
    surface: 'rgba(255,255,255,0.06)',
    border: 'rgba(255,255,255,0.15)',
    accent: '#f18f70',
    track: 'rgba(255,255,255,0.14)',
    onAccent: '#17382e',
    ringCenter: '#193f34',
    card: 'rgba(255,255,255,0.06)',
    ring: RING,
    micTint: 'rgba(239,145,111,0.18)',
  },
};

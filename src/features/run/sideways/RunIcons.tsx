import Svg, { Path, Rect } from 'react-native-svg';

/**
 * The run screen's icons, drawn as in the run prototype (24-unit boxes): its
 * arrows, mic and check differ from the app's Icon set, which the rest of the
 * app keeps.
 */
export type RunIconName = 'left' | 'right' | 'mic' | 'micOff' | 'pause' | 'play' | 'check';

export function RunIcon({ name, size, color, strokeWidth }: { name: RunIconName; size: number; color: string; strokeWidth?: number }) {
  const stroke = { fill: 'none', stroke: color, strokeLinecap: 'round', strokeLinejoin: 'round' } as const;
  return (
    <Svg width={size} height={size} viewBox="0 0 24 24" pointerEvents="none">
      {name === 'left' ? <Path d="M19 12H5M11 6l-6 6 6 6" {...stroke} strokeWidth={strokeWidth ?? 2.4} /> : null}
      {name === 'right' ? <Path d="M5 12h14M13 6l6 6-6 6" {...stroke} strokeWidth={strokeWidth ?? 2.4} /> : null}
      {name === 'mic' || name === 'micOff' ? (
        <>
          <Rect x={9} y={3} width={6} height={11} rx={3} {...stroke} strokeWidth={2.2} />
          <Path d="M5 11a7 7 0 0 0 14 0M12 18v3" {...stroke} strokeWidth={2.2} />
          {name === 'micOff' ? <Path d="M4 3.5l16 17" {...stroke} strokeWidth={2.2} /> : null}
        </>
      ) : null}
      {name === 'pause' ? (
        <>
          <Rect x={6} y={5} width={4.2} height={14} rx={1.4} fill={color} />
          <Rect x={13.8} y={5} width={4.2} height={14} rx={1.4} fill={color} />
        </>
      ) : null}
      {name === 'play' ? <Path d="M8 5.6v12.8a1 1 0 0 0 1.5.86l10.2-6.4a1 1 0 0 0 0-1.72L9.5 4.74A1 1 0 0 0 8 5.6z" fill={color} /> : null}
      {name === 'check' ? <Path d="M5 12.5l4.5 4.5L19 7.5" {...stroke} strokeWidth={strokeWidth ?? 3.2} /> : null}
    </Svg>
  );
}

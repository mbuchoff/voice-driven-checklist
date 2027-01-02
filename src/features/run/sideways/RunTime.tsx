import type { SharedValue } from 'react-native-reanimated';

import RunTimeCanvas from './RunTimeCanvas';
import type { Rect } from './runLayout';
import type { TimeDrawing } from './timeDrawing';

export type RunTimeProps = {
  drawing: TimeDrawing;
  front: Readonly<SharedValue<boolean>>;
  width: number;
  height: number;
  timerArea: Rect;
  /** The horizontal anchor shared by every step's timer and ring. */
  centerX: number;
  /** Pixels per glyph unit the digits' images are drawn at (enough for the biggest time). */
  glyphPixels: number;
};

/** The time and its arc (Skia). */
export function RunTime(props: RunTimeProps) {
  return <RunTimeCanvas {...props} fontSource={require('../../../../assets/fonts/RobotoFlexTime.ttf')} />;
}

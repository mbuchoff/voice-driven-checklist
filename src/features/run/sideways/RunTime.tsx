import RunTimeCanvas from './RunTimeCanvas';
import type { TimeDrawing } from './timeDrawing';

export type RunTimeProps = { drawing: TimeDrawing; width: number; height: number };

/** The time and its arc (Skia). */
export function RunTime(props: RunTimeProps) {
  return <RunTimeCanvas {...props} fontSource={require('../../../../assets/fonts/RobotoFlexTime.ttf')} />;
}

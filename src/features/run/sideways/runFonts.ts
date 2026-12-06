import { useFonts } from 'expo-font';

/**
 * Roboto Flex at the weights the run screen uses (built by
 * scripts/build-roboto-flex.py). Each is its own family, so set `fontFamily`
 * and leave `fontWeight` alone.
 */
export const RUN_FONT = {
  text400: 'RobotoFlexText400',
  text700: 'RobotoFlexText700',
  text750: 'RobotoFlexText750',
  text800: 'RobotoFlexText800',
  text820: 'RobotoFlexText820',
  text900: 'RobotoFlexText900',
  display700: 'RobotoFlexDisplay700',
  display760: 'RobotoFlexDisplay760',
} as const;

export function useRunFonts(): boolean {
  const [loaded, error] = useFonts({
    [RUN_FONT.text400]: require('../../../../assets/fonts/RobotoFlexText400.ttf'),
    [RUN_FONT.text700]: require('../../../../assets/fonts/RobotoFlexText700.ttf'),
    [RUN_FONT.text750]: require('../../../../assets/fonts/RobotoFlexText750.ttf'),
    [RUN_FONT.text800]: require('../../../../assets/fonts/RobotoFlexText800.ttf'),
    [RUN_FONT.text820]: require('../../../../assets/fonts/RobotoFlexText820.ttf'),
    [RUN_FONT.text900]: require('../../../../assets/fonts/RobotoFlexText900.ttf'),
    [RUN_FONT.display700]: require('../../../../assets/fonts/RobotoFlexDisplay700.ttf'),
    [RUN_FONT.display760]: require('../../../../assets/fonts/RobotoFlexDisplay760.ttf'),
  });
  // A font that fails to load falls back to the system font rather than holding up the run.
  return loaded || !!error;
}

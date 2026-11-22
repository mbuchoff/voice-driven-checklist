import { useEffect, useRef, useState } from 'react';
import { Text, View } from 'react-native';

export type TextStyleKey = { fontFamily: string; fontSize: number; letterSpacing: number };

export const measureKey = (text: string, style: TextStyleKey) =>
  `${style.fontFamily}|${style.fontSize}|${style.letterSpacing}|${text}`;

/**
 * Measures text widths off screen, so the run screen can lay out a step's
 * words itself (balanced lines, word-by-word flights). Calls back once every
 * requested width is known, and again when new text is asked for.
 */
export function TextMeasurer({
  texts,
  onMeasured,
}: {
  texts: { text: string; style: TextStyleKey }[];
  onMeasured: (widths: Record<string, number>) => void;
}) {
  const widths = useRef<Record<string, number>>({});
  const [, setVersion] = useState(0);
  const unique = new Map<string, { text: string; style: TextStyleKey }>();
  texts.forEach((entry) => unique.set(measureKey(entry.text, entry.style), entry));
  const pending = [...unique.keys()].filter((key) => widths.current[key] == null);
  const onMeasuredRef = useRef(onMeasured);
  onMeasuredRef.current = onMeasured;
  const allKeys = [...unique.keys()].join('\n');

  useEffect(() => {
    if (pending.length === 0) onMeasuredRef.current({ ...widths.current });
    // Report when the set of texts is complete.
  }, [allKeys, pending.length]);

  if (pending.length === 0) return null;
  return (
    <View
      pointerEvents="none"
      importantForAccessibility="no-hide-descendants"
      accessibilityElementsHidden
      style={{ position: 'absolute', left: -100000, top: 0, opacity: 0 }}
    >
      {pending.map((key) => {
        const { text, style } = unique.get(key)!;
        return (
          <View key={key} style={{ position: 'absolute', left: 0, top: 0, flexDirection: 'row' }}>
            <Text
              numberOfLines={1}
              style={{ ...style, includeFontPadding: false }}
              onLayout={(event) => {
                widths.current[key] = event.nativeEvent.layout.width;
                setVersion((v) => v + 1);
              }}
            >
              {text}
            </Text>
          </View>
        );
      })}
    </View>
  );
}

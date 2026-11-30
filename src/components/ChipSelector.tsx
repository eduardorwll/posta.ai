import React from 'react';
import { StyleSheet, View } from 'react-native';

import { Chip } from '@/components/ui/primitives';

interface ChipSelectorProps<T extends string> {
  options: Record<T, string>;
  value: T;
  onChange: (value: T) => void;
}

export function ChipSelector<T extends string>({
  options,
  value,
  onChange,
}: ChipSelectorProps<T>) {
  return (
    <View style={styles.container} accessibilityRole="radiogroup">
      {(Object.keys(options) as T[]).map((key) => (
        <Chip
          key={key}
          label={options[key]}
          selected={key === value}
          onPress={() => {
            if (key !== value) onChange(key);
          }}
        />
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  container: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
  },
});

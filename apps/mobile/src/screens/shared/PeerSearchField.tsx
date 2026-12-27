import { Feather } from '@expo/vector-icons';
import React from 'react';
import { Pressable, StyleSheet, TextInput, View } from 'react-native';

type Props = {
  value: string;
  onChangeText: (value: string) => void;
  compact?: boolean;
};

export default function PeerSearchField({ value, onChangeText, compact }: Props) {
  return (
    <View style={[styles.field, compact && styles.compactField]}>
      {!value && <Feather name="search" size={compact ? 17 : 22} color="#666666" />}
      <TextInput
        accessibilityLabel="Search peers by name, school, or company"
        placeholder={compact ? 'Search' : 'Name, school, or company'}
        placeholderTextColor="#666666"
        value={value}
        onChangeText={onChangeText}
        style={[styles.input, compact && styles.compactInput]}
        autoCapitalize="none"
        autoCorrect={false}
        returnKeyType="search"
      />
      {!!value && (
        <Pressable accessibilityRole="button" accessibilityLabel="Clear search" hitSlop={6} onPress={() => onChangeText('')}>
          <Feather name="x" size={compact ? 17 : 22} color="#666666" />
        </Pressable>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  field: {
    flex: 1,
    minHeight: 48,
    borderRadius: 24,
    backgroundColor: '#DCDCDC',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    gap: 6,
  },
  input: {
    flex: 1,
    alignSelf: 'stretch',
    color: '#2E2E2E',
    fontSize: 17,
    paddingVertical: 10,
    textAlignVertical: 'center',
  },
  compactField: {
    minHeight: 36,
    minWidth: 86,
    paddingHorizontal: 7,
    gap: 4,
  },
  compactInput: {
    fontSize: 14,
    paddingVertical: 4,
  },
});

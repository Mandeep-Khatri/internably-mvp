import React from 'react';
import { Image, StyleSheet, View } from 'react-native';

const artwork = require('../../../assets/splash-logo.png');
const sourceSize = { width: 1023, height: 913 };
const logoBounds = { x: 115, y: 361, width: 818, height: 280 };
const frame = { width: 220, height: 64 };
const artworkScale = 58 / logoBounds.height;

export default function SplashScreen() {
  return (
    <View style={styles.root}>
      <View style={styles.logoFrame}>
        <Image source={artwork} style={styles.artwork} resizeMode="contain" accessible accessibilityLabel="Internably" />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: '#000000',
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoFrame: {
    ...frame,
    transform: [{ scale: 0.9 }],
    overflow: 'hidden',
  },
  artwork: {
    position: 'absolute',
    width: sourceSize.width * artworkScale,
    height: sourceSize.height * artworkScale,
    // Center the visible lockup rather than the source image's black padding.
    left: frame.width / 2 - (logoBounds.x + logoBounds.width / 2) * artworkScale,
    top: frame.height / 2 - (logoBounds.y + logoBounds.height / 2) * artworkScale,
  },
});

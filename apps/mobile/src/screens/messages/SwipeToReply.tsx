import { Feather } from '@expo/vector-icons';
import { colors } from '@internably/ui/src';
import { useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { Animated, PanResponder, StyleSheet, View } from 'react-native';
import { isReplySwipe } from './message-replies';

const SWIPE_START = 12;
const SWIPE_REPLY = 54;
const MAX_TRANSLATION = 65;

export default function SwipeToReply({ children, onReply }: PropsWithChildren<{ onReply?: () => void }>) {
  const [translate] = useState(() => new Animated.Value(0));
  const reply = useRef(onReply);
  reply.current = onReply;
  const swipe = useMemo(() => {
    const reset = () => Animated.spring(translate, { toValue: 0, useNativeDriver: true, speed: 22, bounciness: 0 }).start();
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, { dx, dy, numberActiveTouches }) =>
        Boolean(reply.current && numberActiveTouches === 1 && isReplySwipe(dx, dy, SWIPE_START)),
      onPanResponderGrant: () => translate.stopAnimation(),
      onPanResponderMove: (_, { dx }) => translate.setValue(Math.max(-MAX_TRANSLATION, Math.min(dx, MAX_TRANSLATION))),
      onPanResponderRelease: (_, { dx, dy }) => {
        reset();
        if (isReplySwipe(dx, dy, SWIPE_REPLY)) reply.current?.();
      },
      onPanResponderTerminate: reset,
    });
  }, [translate]);
  const revealLeft = translate.interpolate({ inputRange: [0, SWIPE_REPLY], outputRange: [0, 1], extrapolate: 'clamp' });
  const revealRight = translate.interpolate({ inputRange: [-SWIPE_REPLY, 0], outputRange: [1, 0], extrapolate: 'clamp' });

  return (
    <View style={styles.frame} {...swipe.panHandlers}>
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, styles.indicators]}>
        <Animated.View style={{ opacity: revealLeft }}><Feather name="corner-up-left" size={18} color={colors.primary} /></Animated.View>
        <Animated.View style={{ opacity: revealRight }}><Feather name="corner-up-left" size={18} color={colors.primary} /></Animated.View>
      </View>
      <Animated.View style={{ transform: [{ translateX: translate }] }}>{children}</Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { maxWidth: '100%' },
  indicators: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingHorizontal: 4 },
});

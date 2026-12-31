import { Feather } from '@expo/vector-icons';
import { colors } from '@internably/ui/src';
import { useCallback, useMemo, useRef, type PropsWithChildren } from 'react';
import { StyleSheet, View } from 'react-native';
import { Gesture, GestureDetector } from 'react-native-gesture-handler';
import Animated, { useAnimatedStyle, useSharedValue, withSpring } from 'react-native-reanimated';
import { scheduleOnRN } from 'react-native-worklets';
import { completesReplySwipe, replySwipeIntent, REPLY_SWIPE_DISTANCE, type ReplySwipeDirection } from './message-replies';

const MAX_TRANSLATION = 65;

type Props = PropsWithChildren<{
  direction: ReplySwipeDirection;
  scrollGesture: ReturnType<typeof Gesture.Native>;
  onReply?: () => void;
}>;

export default function SwipeToReply({ children, direction, scrollGesture, onReply }: Props) {
  const translate = useSharedValue(0);
  const origin = useSharedValue<{ x: number; y: number } | null>(null);
  const swiping = useSharedValue(false);
  const releasedPastThreshold = useSharedValue(false);
  const reply = useRef(onReply);
  reply.current = onReply;
  const startReply = useCallback(() => reply.current?.(), []);
  const enabled = Boolean(onReply);
  const movesRight = direction === 'right';
  const sign = movesRight ? 1 : -1;

  const swipe = useMemo(() => Gesture.Pan()
    .enabled(enabled)
    .manualActivation(true)
    .maxPointers(1)
    .blocksExternalGesture(scrollGesture)
    .onTouchesDown(({ allTouches, numberOfTouches }, manager) => {
      'worklet';
      const touch = allTouches[0];
      if (numberOfTouches !== 1 || !touch) {
        manager.fail();
        return;
      }
      origin.value = { x: touch.absoluteX, y: touch.absoluteY };
    })
    .onTouchesMove(({ allTouches }, manager) => {
      'worklet';
      const start = origin.value;
      const touch = allTouches[0];
      if (!start || !touch) return;

      // Window coordinates keep the first movement and stay stable as the bubble moves.
      const dx = touch.absoluteX - start.x;
      const dy = touch.absoluteY - start.y;
      if (!swiping.value) {
        const intent = replySwipeIntent(dx, dy, direction);
        if (intent === 'fail') manager.fail();
        if (intent !== 'reply') return;
        swiping.value = true;
        manager.activate();
      }
      translate.value = sign * Math.max(0, Math.min(sign * dx, MAX_TRANSLATION));
    })
    .onTouchesUp(({ changedTouches }) => {
      'worklet';
      const start = origin.value;
      const touch = changedTouches[0];
      releasedPastThreshold.value = !!start && !!touch && completesReplySwipe(
        touch.absoluteX - start.x, touch.absoluteY - start.y, direction,
      );
    })
    .onFinalize((_, success) => {
      'worklet';
      if (success && swiping.value && releasedPastThreshold.value) scheduleOnRN(startReply);
      translate.value = withSpring(0, { damping: 28, stiffness: 330, overshootClamping: true });
      origin.value = null;
      swiping.value = false;
      releasedPastThreshold.value = false;
    }), [direction, enabled, origin, releasedPastThreshold, scrollGesture, sign, startReply, swiping, translate]);

  const bubbleStyle = useAnimatedStyle(() => ({ transform: [{ translateX: translate.value }] }));
  const arrowStyle = useAnimatedStyle(() => ({ opacity: Math.min(1, Math.abs(translate.value) / REPLY_SWIPE_DISTANCE) }));

  return (
    <GestureDetector gesture={swipe} touchAction="pan-y">
      <View style={styles.frame} collapsable={false}>
        <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, styles.indicators]}>
          <Animated.View style={[arrowStyle, { alignSelf: movesRight ? 'flex-start' : 'flex-end' }]}>
            <Feather name="corner-up-left" size={18} color={colors.primary} />
          </Animated.View>
        </View>
        <Animated.View style={bubbleStyle}>{children}</Animated.View>
      </View>
    </GestureDetector>
  );
}

const styles = StyleSheet.create({
  frame: { maxWidth: '100%' },
  indicators: { justifyContent: 'center', paddingHorizontal: 4 },
});

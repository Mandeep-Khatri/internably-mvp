import { Feather } from '@expo/vector-icons';
import { colors } from '@internably/ui/src';
import { useMemo, useRef, useState, type PropsWithChildren } from 'react';
import { Animated, PanResponder, StyleSheet, View } from 'react-native';
import { completesReplySwipe, isReplySwipe, REPLY_SWIPE_DISTANCE, type ReplySwipeDirection } from './message-replies';

const SWIPE_START = 8;
const MAX_TRANSLATION = 65;

type Props = PropsWithChildren<{ direction: ReplySwipeDirection; onReply?: () => void }>;

export default function SwipeToReply({ children, direction, onReply }: Props) {
  const [translate] = useState(() => new Animated.Value(0));
  const reply = useRef(onReply);
  reply.current = onReply;
  const swipe = useMemo(() => {
    let initial = { dx: 0, dy: 0 };
    const sign = direction === 'right' ? 1 : -1;
    const move = (dx: number) => translate.setValue(sign * Math.max(0, Math.min(sign * dx, MAX_TRANSLATION)));
    const reset = () => {
      initial = { dx: 0, dy: 0 };
      Animated.spring(translate, { toValue: 0, useNativeDriver: true, speed: 22, bounciness: 0 }).start();
    };
    return PanResponder.create({
      onMoveShouldSetPanResponderCapture: (_, { dx, dy, numberActiveTouches }) => {
        if (!reply.current || numberActiveTouches !== 1 || !isReplySwipe(dx, dy, SWIPE_START, direction)) return false;
        // PanResponder zeros its displacement when it grants control.
        initial = { dx, dy };
        return true;
      },
      onPanResponderGrant: () => {
        translate.stopAnimation();
        move(initial.dx);
      },
      onPanResponderMove: (_, { dx }) => move(initial.dx + dx),
      onPanResponderRelease: (_, rest) => {
        const shouldReply = completesReplySwipe(initial, rest, direction);
        reset();
        if (shouldReply) reply.current?.();
      },
      onPanResponderTerminate: reset,
      onPanResponderReject: reset,
    });
  }, [direction, translate]);
  const movesRight = direction === 'right';
  const reveal = translate.interpolate({
    inputRange: movesRight ? [0, REPLY_SWIPE_DISTANCE] : [-REPLY_SWIPE_DISTANCE, 0],
    outputRange: movesRight ? [0, 1] : [1, 0],
    extrapolate: 'clamp',
  });

  return (
    <View style={styles.frame} {...swipe.panHandlers}>
      <View pointerEvents="none" accessibilityElementsHidden importantForAccessibility="no-hide-descendants" style={[StyleSheet.absoluteFill, styles.indicators]}>
        <Animated.View style={{ opacity: reveal, alignSelf: movesRight ? 'flex-start' : 'flex-end' }}>
          <Feather name="corner-up-left" size={18} color={colors.primary} />
        </Animated.View>
      </View>
      <Animated.View style={{ transform: [{ translateX: translate }] }}>{children}</Animated.View>
    </View>
  );
}

const styles = StyleSheet.create({
  frame: { maxWidth: '100%' },
  indicators: { justifyContent: 'center', paddingHorizontal: 4 },
});

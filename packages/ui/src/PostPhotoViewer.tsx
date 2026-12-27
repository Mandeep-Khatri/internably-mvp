import React from 'react';
import { Animated, Image, Modal, PanResponder, Platform, Pressable, ScrollView, StatusBar, StyleSheet, Text, View, type GestureResponderEvent, type ImageLoadEvent } from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { fitPostPhoto, type PhotoSize } from './post-photo-layout';
import { INITIAL_POST_PHOTO_ZOOM, MAX_POST_PHOTO_ZOOM, movePostPhoto } from './post-photo-zoom';
import { colors, radius, spacing } from './theme';

type ImageProps = { uri: string; label: string; size: PhotoSize; onLoad: (event: ImageLoadEvent) => void; onError: () => void };

function touchFrame({ nativeEvent }: GestureResponderEvent) {
  const [first, second] = nativeEvent.touches;
  if (!first) return null;
  if (!second) return { x: first.locationX, y: first.locationY, distance: 0, fingers: 1 };
  return {
    x: (first.locationX + second.locationX) / 2,
    y: (first.locationY + second.locationY) / 2,
    distance: Math.hypot(first.locationX - second.locationX, first.locationY - second.locationY),
    fingers: nativeEvent.touches.length,
  };
}

function TouchZoomPhoto({ uri, label, size, viewport, onLoad, onError }: ImageProps & { viewport: PhotoSize }) {
  const [values] = React.useState(() => ({ scale: new Animated.Value(1), x: new Animated.Value(0), y: new Animated.Value(0) }));
  const zoom = React.useRef(INITIAL_POST_PHOTO_ZOOM);
  const previous = React.useRef<ReturnType<typeof touchFrame>>(null);
  const responder = React.useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onPanResponderGrant: (event) => { previous.current = touchFrame(event); },
    onPanResponderStart: (event) => { previous.current = touchFrame(event); },
    onPanResponderEnd: (event) => { previous.current = touchFrame(event); },
    onPanResponderMove: (event) => {
      const current = touchFrame(event);
      if (current && previous.current) {
        zoom.current = movePostPhoto(zoom.current, previous.current, current, viewport, size);
        values.scale.setValue(zoom.current.scale);
        values.x.setValue(zoom.current.x);
        values.y.setValue(zoom.current.y);
      }
      previous.current = current;
    },
    onPanResponderRelease: () => { previous.current = null; },
    onPanResponderTerminate: () => { previous.current = null; },
  }), [size, values, viewport]);

  return (
    <View style={styles.touchViewport} {...responder.panHandlers}>
      <View pointerEvents="none">
        <Animated.Image
          accessibilityLabel={label}
          resizeMode="contain"
          source={{ uri }}
          style={[size, { transform: [{ translateX: values.x }, { translateY: values.y }, { scale: values.scale }] }]}
          onLoad={onLoad}
          onError={onError}
        />
      </View>
    </View>
  );
}

export function PostPhotoViewer({ uri, label = 'Post photo', initialSize, onClose }: {
  uri: string;
  label?: string;
  initialSize?: PhotoSize;
  onClose: () => void;
}) {
  const [viewport, setViewport] = React.useState<PhotoSize>();
  const [photo, setPhoto] = React.useState(initialSize);
  const [loadFailed, setLoadFailed] = React.useState(false);
  const size = viewport && ((photo && fitPostPhoto(photo, viewport.width, viewport.height)) ?? viewport);
  const onLoad = ({ nativeEvent }: ImageLoadEvent) => setPhoto((previous) => previous ?? nativeEvent.source);
  const onError = () => setLoadFailed(true);

  return (
    <Modal visible animationType="fade" presentationStyle="fullScreen" onRequestClose={onClose}>
      <SafeAreaProvider style={styles.screen}>
        <StatusBar barStyle="light-content" />
        <SafeAreaView style={styles.screen} accessibilityViewIsModal>
          <View style={styles.toolbar}>
            <Pressable accessibilityRole="button" accessibilityLabel="Close photo" onPress={onClose} style={styles.close}>
              <Text style={styles.closeText}>×</Text>
            </Pressable>
          </View>
          <View style={styles.viewport} onLayout={({ nativeEvent: { layout } }) => {
            if (layout.width > 0 && layout.height > 0) setViewport({ width: layout.width, height: layout.height });
          }}>
            {loadFailed ? (
              <Text accessibilityRole="alert" style={styles.error}>Couldn’t load this photo.</Text>
            ) : viewport && size && (
              Platform.OS === 'ios' ? (
                <ScrollView
                  key={`${viewport.width}×${viewport.height}`}
                  style={styles.viewport}
                  contentContainerStyle={size}
                  contentInsetAdjustmentBehavior="never"
                  centerContent
                  minimumZoomScale={1}
                  maximumZoomScale={MAX_POST_PHOTO_ZOOM}
                  showsHorizontalScrollIndicator={false}
                  showsVerticalScrollIndicator={false}
                >
                  <Image accessibilityLabel={label} source={{ uri }} style={size} resizeMode="contain" onLoad={onLoad} onError={onError} />
                </ScrollView>
              ) : (
                <TouchZoomPhoto key={`${viewport.width}×${viewport.height}`} uri={uri} label={label}
                  viewport={viewport} size={size} onLoad={onLoad} onError={onError} />
              )
            )}
          </View>
        </SafeAreaView>
      </SafeAreaProvider>
    </Modal>
  );
}

const styles = StyleSheet.create({
  screen: { flex: 1, backgroundColor: colors.dark },
  toolbar: { paddingHorizontal: spacing.md, paddingTop: spacing.xs, alignItems: 'flex-end' },
  close: { height: 44, width: 44, borderRadius: radius.pill, backgroundColor: '#303030', alignItems: 'center', justifyContent: 'center' },
  closeText: { color: colors.surface, fontSize: 28, lineHeight: 34, fontWeight: '600' },
  viewport: { flex: 1 },
  touchViewport: { flex: 1, alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  error: { margin: spacing.lg, color: colors.surface, textAlign: 'center' },
});

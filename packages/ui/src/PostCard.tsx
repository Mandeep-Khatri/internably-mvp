import React from 'react';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { Avatar } from './Avatar';
import { PostPhotoViewer } from './PostPhotoViewer';
import { FEED_PHOTO_MAX_HEIGHT, fitPostPhoto, type PhotoSize } from './post-photo-layout';
import { colors, radius, shadows, spacing, typography } from './theme';

export type PostCardProps = {
  variant?: 'card' | 'feed';
  authorName: string;
  subtitle?: string;
  timestamp?: string;
  avatarUrl?: string | null;
  content: string;
  imageUrl?: string | null;
  photoDisplay?: 'preview' | 'full';
  likes?: number;
  comments?: number;
  liked?: boolean;
  likeDisabled?: boolean;
  onLike?: () => void;
  onComment?: () => void;
  onShare?: () => void;
  onReport?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onPressAuthor?: () => void;
  onPressPost?: () => void;
};

function isLikelyImageUrl(uri?: string | null) {
  if (!uri) return false;
  if (!/^https?:\/\//i.test(uri)) return false;
  return /(\.png|\.jpg|\.jpeg|\.webp|\.gif)$/i.test(uri.split('?')[0]);
}

function PostPhoto({ uri, display }: { uri: string; display: 'preview' | 'full' }) {
  const [availableWidth, setAvailableWidth] = React.useState(0);
  const [sourceSize, setSourceSize] = React.useState<PhotoSize>();
  const [viewerOpen, setViewerOpen] = React.useState(false);
  const size = sourceSize && fitPostPhoto(
    sourceSize,
    availableWidth,
    display === 'preview' ? FEED_PHOTO_MAX_HEIGHT : undefined,
  );

  return (
    <View
      style={styles.photoFrame}
      onLayout={({ nativeEvent }) => setAvailableWidth(nativeEvent.layout.width)}
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="View full-screen photo"
        onPress={() => setViewerOpen(true)}
        style={size ?? styles.photoPlaceholder}
      >
        <Image
          source={{ uri }}
          resizeMode="contain"
          style={styles.postImage}
          onLoad={({ nativeEvent }) => setSourceSize(nativeEvent.source)}
        />
      </Pressable>
      {viewerOpen && <PostPhotoViewer uri={uri} initialSize={sourceSize} onClose={() => setViewerOpen(false)} />}
    </View>
  );
}

export const PostCard = React.memo(function PostCard({
  variant = 'card',
  authorName,
  subtitle,
  timestamp,
  avatarUrl,
  content,
  imageUrl,
  photoDisplay = 'preview',
  likes = 0,
  comments = 0,
  liked = false,
  likeDisabled = false,
  onLike,
  onComment,
  onShare,
  onReport,
  onEdit,
  onDelete,
  onPressAuthor,
  onPressPost,
}: PostCardProps) {
  const [optionsOpen, setOptionsOpen] = React.useState(false);
  const hasOptions = Boolean(onEdit || onDelete || onReport);
  const photoUri = isLikelyImageUrl(imageUrl) ? imageUrl : undefined;
  const hasCaption = Boolean(content.trim());
  const HeaderWrapper = onPressAuthor ? Pressable : View;

  return (
    <View style={variant === 'feed' ? styles.feedPost : styles.card}>
      <View style={styles.headerRow}>
        <HeaderWrapper style={styles.authorRow} onPress={onPressAuthor}>
          <Avatar name={authorName} uri={avatarUrl} size={46} />
          <View style={styles.nameCol}>
            <Text style={styles.nameText}>{authorName}</Text>
            {!!subtitle && <Text style={styles.subText}>{subtitle}</Text>}
          </View>
        </HeaderWrapper>
        {!!timestamp && <Text style={styles.timeText}>{timestamp}</Text>}
        {hasOptions && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`Post options for ${authorName}`}
            accessibilityState={{ expanded: optionsOpen }}
            onPress={() => setOptionsOpen((open) => !open)}
            style={styles.optionsButton}
          >
            <Text style={styles.optionsIcon}>⋯</Text>
          </Pressable>
        )}
      </View>

      {optionsOpen && hasOptions && (
        <View style={styles.optionsMenu}>
          {[
            { label: 'Edit post', action: onEdit, destructive: false },
            { label: 'Delete post', action: onDelete, destructive: true },
            { label: 'Report', action: onReport, destructive: true },
          ].map(({ label, action, destructive }) => action && (
            <Pressable
              key={label}
              accessibilityRole="button"
              style={styles.option}
              onPress={() => {
                setOptionsOpen(false);
                action();
              }}
            >
              <Text style={destructive ? styles.reportText : styles.actionText}>{label}</Text>
            </Pressable>
          ))}
        </View>
      )}

      {hasCaption && (onPressPost ? (
        <Pressable onPress={onPressPost} accessibilityRole="button" accessibilityHint="Opens the post">
          <Text style={styles.contentText}>{content}</Text>
        </Pressable>
      ) : <Text style={styles.contentText}>{content}</Text>)}
      {!!photoUri && <PostPhoto key={photoUri} uri={photoUri} display={photoDisplay} />}
      {!hasCaption && !!photoUri && !!onPressPost && (
        <Pressable onPress={onPressPost} accessibilityRole="button" style={styles.viewPost}>
          <Text style={styles.viewPostText}>View post</Text>
        </Pressable>
      )}

      <View style={styles.metricsRow}>
        <Text style={styles.metricText}>{likes.toLocaleString()} likes</Text>
        <Text style={styles.metricText}>{comments.toLocaleString()} comments</Text>
      </View>

      <View style={styles.actionsRow}>
        <Pressable
          disabled={!onLike || likeDisabled}
          onPress={onLike}
          style={[styles.actionBtn, liked && styles.likedBtn, likeDisabled && styles.disabledAction]}
        >
          <Text style={[styles.actionText, liked && styles.likedText]}>Like</Text>
        </Pressable>
        <Pressable disabled={!onComment} onPress={onComment} style={styles.actionBtn}>
          <Text style={styles.actionText}>Comment</Text>
        </Pressable>
        <Pressable disabled={!onShare} onPress={onShare} style={styles.actionBtn}>
          <Text style={styles.actionText}>Share</Text>
        </Pressable>
      </View>
    </View>
  );
});

const styles = StyleSheet.create({
  card: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.lg,
    padding: spacing.md,
    marginBottom: spacing.md,
    ...shadows.card,
  },
  feedPost: {
    backgroundColor: colors.background,
    paddingHorizontal: spacing.lg,
    paddingVertical: spacing.md,
  },
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginBottom: spacing.sm,
  },
  authorRow: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
  },
  nameCol: {
    flex: 1,
    marginLeft: spacing.sm,
  },
  nameText: {
    color: colors.text,
    ...typography.body,
    fontWeight: '600',
  },
  subText: {
    color: colors.muted,
    ...typography.secondary,
    marginTop: 1,
  },
  timeText: {
    color: colors.muted,
    ...typography.caption,
  },
  optionsButton: {
    width: 44,
    height: 44,
    alignItems: 'center',
    justifyContent: 'center',
  },
  optionsIcon: {
    color: colors.text,
    fontSize: 24,
  },
  optionsMenu: {
    alignSelf: 'flex-end',
    minWidth: 148,
    backgroundColor: colors.surface,
    borderColor: colors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    marginBottom: spacing.sm,
  },
  option: {
    minHeight: 44,
    justifyContent: 'center',
    paddingHorizontal: spacing.md,
  },
  contentText: {
    color: colors.text,
    ...typography.body,
  },
  photoFrame: {
    width: '100%',
    alignItems: 'center',
    marginTop: spacing.sm,
  },
  postImage: {
    width: '100%',
    height: '100%',
    borderRadius: radius.md,
    backgroundColor: colors.border,
  },
  photoPlaceholder: {
    width: '100%',
    height: 220,
  },
  viewPost: {
    alignSelf: 'flex-start',
    minHeight: 44,
    justifyContent: 'center',
  },
  viewPostText: {
    ...typography.secondary,
    color: colors.primary,
    fontWeight: '600',
  },
  metricsRow: {
    marginTop: spacing.sm,
    flexDirection: 'row',
    justifyContent: 'space-between',
  },
  metricText: {
    color: colors.muted,
    ...typography.caption,
  },
  actionsRow: {
    marginTop: spacing.sm,
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: colors.border,
    paddingTop: spacing.sm,
  },
  actionBtn: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 4,
  },
  actionText: {
    color: colors.text,
    ...typography.secondary,
    fontWeight: '600',
  },
  reportText: {
    color: '#B42318',
    ...typography.secondary,
    fontWeight: '600',
  },
  likedBtn: {
    backgroundColor: '#E7F6EA',
    borderRadius: radius.pill,
  },
  likedText: {
    color: colors.primary,
  },
  disabledAction: {
    opacity: 0.55,
  },
});

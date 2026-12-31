import React from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Image, Modal, Platform, Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { Avatar } from './Avatar';
import { LinkedText } from './LinkedText';
import { PostPhotoViewer } from './PostPhotoViewer';
import { FEED_PHOTO_MAX_HEIGHT, fitPostPhoto, type PhotoSize } from './post-photo-layout';
import { splitMentionText, type MentionTag } from './linked-text';
import { colors, radius, shadows, spacing, typography } from './theme';

export type PostCardProps = {
  variant?: 'card' | 'feed';
  authorName: string;
  subtitle?: string;
  timestamp?: string;
  avatarUrl?: string | null;
  content: string;
  mentions?: MentionTag[];
  imageUrl?: string | null;
  photoDisplay?: 'preview' | 'full';
  likes?: number;
  comments?: number;
  liked?: boolean;
  likeDisabled?: boolean;
  onLike?: () => void;
  reactionControl?: React.ReactNode;
  onComment?: () => void;
  onShare?: () => void;
  onReport?: () => void;
  onEdit?: () => void;
  onDelete?: () => void;
  onPressAuthor?: () => void;
  onPressPost?: () => void;
  onPressMention?: (userId: string) => void;
};

const OPTION_ROW_HEIGHT = 44;
const OPTIONS_MENU_WIDTH = 160;
const ACTION_ICON_SIZE = 22;

export function PostLikeButton({
  likes = 0, liked = false, likeDisabled = false, onLike, onPressCount,
}: Pick<PostCardProps, 'likes' | 'liked' | 'likeDisabled' | 'onLike'> & { onPressCount?: () => void }) {
  const likeCount = likes.toLocaleString();
  const disabled = !onLike || likeDisabled;
  const action = liked ? 'Unlike' : 'Like';
  const heart = <Ionicons name={liked ? 'heart' : 'heart-outline'} size={ACTION_ICON_SIZE} color={liked ? colors.primary : colors.muted} />;
  if (onPressCount) {
    return (
      <View style={styles.actionBtn}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`${action} post`}
          accessibilityState={{ selected: liked, disabled }}
          disabled={disabled}
          onPress={onLike}
          style={[styles.likeTarget, styles.likeIconTarget, disabled && styles.disabledAction]}
        >
          {heart}
        </Pressable>
        <Pressable accessibilityRole="button" accessibilityLabel={`View ${likeCount} ${likes === 1 ? 'reaction' : 'reactions'}`}
          onPress={onPressCount} style={[styles.likeTarget, styles.likeCountTarget]}>
          <Text style={styles.actionCount}>{likeCount}</Text>
        </Pressable>
      </View>
    );
  }
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={`${action} post, ${likeCount} ${likes === 1 ? 'like' : 'likes'}`}
      accessibilityState={{ selected: liked, disabled }}
      disabled={disabled}
      onPress={onLike}
      style={[styles.actionBtn, disabled && styles.disabledAction]}
    >
      {heart}
      <Text style={styles.actionCount}>{likeCount}</Text>
    </Pressable>
  );
}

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
  mentions,
  imageUrl,
  photoDisplay = 'preview',
  likes = 0,
  comments = 0,
  liked = false,
  likeDisabled = false,
  onLike,
  reactionControl,
  onComment,
  onShare,
  onReport,
  onEdit,
  onDelete,
  onPressAuthor,
  onPressPost,
  onPressMention,
}: PostCardProps) {
  const optionsButton = React.useRef<View>(null);
  const actionAfterDismiss = React.useRef<(() => void) | null>(null);
  const [menuAnchor, setMenuAnchor] = React.useState<{ right: number; top: number; bottom: number } | null>(null);
  const { width, height } = useWindowDimensions();
  const options = [
    { label: 'Edit post', action: onEdit, destructive: false },
    { label: 'Delete post', action: onDelete, destructive: true },
    { label: 'Report', action: onReport, destructive: true },
  ].filter(({ action }) => action);
  const optionsOpen = menuAnchor !== null && options.length > 0;
  const photoUri = isLikelyImageUrl(imageUrl) ? imageUrl : undefined;
  const hasCaption = Boolean(content.trim());
  const captionParts = React.useMemo(() => splitMentionText(content, mentions), [content, mentions]);
  const hasLinks = captionParts.some(({ url, userId }) => Boolean(url || userId));
  const hasPlainText = captionParts.some(({ text, url, userId }) => !url && !userId && Boolean(text.trim()));
  const HeaderWrapper = onPressAuthor ? Pressable : View;
  const commentCount = comments.toLocaleString();

  function openOptions() {
    optionsButton.current?.measureInWindow((x, y, buttonWidth, buttonHeight) => {
      setMenuAnchor({ right: x + buttonWidth, top: y, bottom: y + buttonHeight });
    });
  }

  function dismissOptions() {
    setMenuAnchor(null);
  }

  function selectOption(action: () => void) {
    if (Platform.OS === 'ios') {
      // Edit, delete, and report may each present their own modal or alert.
      actionAfterDismiss.current = action;
      dismissOptions();
    } else {
      dismissOptions();
      action();
    }
  }

  function runDismissedAction() {
    const action = actionAfterDismiss.current;
    actionAfterDismiss.current = null;
    action?.();
  }

  const menuWidth = Math.min(OPTIONS_MENU_WIDTH, width - 2 * spacing.sm);
  const menuHeight = options.length * OPTION_ROW_HEIGHT + 2 * StyleSheet.hairlineWidth;
  const belowAnchor = (menuAnchor?.bottom ?? 0) + spacing.xs;
  const preferredTop = belowAnchor + menuHeight <= height - spacing.sm
    ? belowAnchor
    : (menuAnchor?.top ?? 0) - menuHeight - spacing.xs;
  const menuTop = Math.max(spacing.sm, preferredTop);
  const menuLeft = Math.max(spacing.sm, Math.min((menuAnchor?.right ?? 0) - menuWidth, width - menuWidth - spacing.sm));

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
        {options.length > 0 && (
          <Pressable
            ref={optionsButton}
            accessibilityRole="button"
            accessibilityLabel={`Post options for ${authorName}`}
            accessibilityState={{ expanded: optionsOpen }}
            onPress={openOptions}
            style={styles.optionsButton}
          >
            <Text style={styles.optionsIcon}>⋯</Text>
          </Pressable>
        )}
      </View>

      {options.length > 0 && (
        <Modal transparent visible={optionsOpen} onRequestClose={dismissOptions} onDismiss={runDismissedAction}>
          <View style={StyleSheet.absoluteFill} accessibilityViewIsModal>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close post options"
              style={StyleSheet.absoluteFill}
              onPress={dismissOptions}
            />
            <View style={[styles.optionsMenu, { top: menuTop, left: menuLeft, width: menuWidth }]}>
              {options.map(({ label, action, destructive }) => action && (
                <Pressable key={label} accessibilityRole="button" style={styles.option} onPress={() => selectOption(action)}>
                  <Text style={destructive ? styles.reportText : styles.actionText}>{label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        </Modal>
      )}

      {hasLinks ? (
        <LinkedText parts={captionParts} style={styles.contentText} onPressText={onPressPost} onPressMention={onPressMention} />
      ) : hasCaption && (onPressPost ? (
        <Pressable onPress={onPressPost} accessibilityRole="button" accessibilityHint="Opens the post">
          <Text style={styles.contentText}>{content}</Text>
        </Pressable>
      ) : <Text style={styles.contentText}>{content}</Text>)}
      {!!photoUri && <PostPhoto key={photoUri} uri={photoUri} display={photoDisplay} />}
      {!!onPressPost && ((!hasCaption && !!photoUri) || (hasLinks && !hasPlainText)) && (
        <Pressable onPress={onPressPost} accessibilityRole="button" style={styles.viewPost}>
          <Text style={styles.viewPostText}>View post</Text>
        </Pressable>
      )}

      <View style={styles.actionsRow}>
        {reactionControl ?? <PostLikeButton likes={likes} liked={liked} likeDisabled={likeDisabled} onLike={onLike} />}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`View comments, ${commentCount} ${comments === 1 ? 'comment' : 'comments'}`}
          disabled={!onComment}
          onPress={onComment}
          style={[styles.actionBtn, !onComment && styles.disabledAction]}
        >
          <Ionicons name="chatbubble-outline" size={ACTION_ICON_SIZE} color={colors.muted} />
          <Text style={styles.actionCount}>{commentCount}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Share post"
          disabled={!onShare}
          onPress={onShare}
          style={[styles.actionBtn, !onShare && styles.disabledAction]}
        >
          <Ionicons name="share-outline" size={ACTION_ICON_SIZE} color={colors.muted} />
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
    position: 'absolute',
    backgroundColor: colors.card,
    borderColor: colors.border,
    borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md,
    ...shadows.card,
  },
  option: {
    minHeight: OPTION_ROW_HEIGHT,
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
  actionCount: {
    color: colors.muted,
    ...typography.secondary,
  },
  actionsRow: {
    marginTop: spacing.sm,
    flexDirection: 'row',
    borderTopWidth: 1,
    borderTopColor: colors.border,
  },
  actionBtn: {
    flex: 1,
    minHeight: 44,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  likeTarget: { minHeight: 44, minWidth: 34, justifyContent: 'center' },
  likeIconTarget: { alignItems: 'flex-end' },
  likeCountTarget: { alignItems: 'flex-start' },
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
  disabledAction: {
    opacity: 0.55,
  },
});

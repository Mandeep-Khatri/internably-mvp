import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import React, { useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Linking, Platform, Pressable, RefreshControl, Share, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { PostCard, colors, radius, spacing, typography } from '@internably/ui/src';
import { ResourcesApi, type PostSummary } from '@/api/resources';
import { signOut } from '@/api/sign-out';
import { profileDisplayName } from '@/lib/profile-fields';
import ProfileContent, { profileColors, type DisplayProfile } from './ProfileContent';
import ScreenContainer from '../shared/ScreenContainer';
import { InternablyHeaderWordmark } from '../shared/InternablyLogo';
import PeerSearchField from '../shared/PeerSearchField';
import PeerSearchResults from '../shared/PeerSearchResults';
import SharePostModal from '../shared/SharePostModal';
import CommentsSheet from '../feed/CommentsSheet';
import CreatePostModal from '../feed/CreatePostModal';
import PostReactionControl from '../feed/PostReactionControl';
import { myPostsKey } from '../feed/post-cache';
import { usePostActions } from '../feed/usePostActions';
import { File } from 'expo-file-system';
import { fetch } from 'expo/fetch';

type MeResponse = {
  id: string;
  username?: string | null;
  createdAt?: string | null;
  profile?: (DisplayProfile & { hometown?: string | null }) | null;
};

const logoutColor = '#B42318';

export default function ProfileScreen() {
  const { fontScale } = useWindowDimensions();
  const [search, setSearch] = useState('');
  const trimmedSearch = search.trim();
  const [localAvatarUri, setLocalAvatarUri] = useState<string | null>(null);
  const [localBannerUri, setLocalBannerUri] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [uploading, setUploading] = useState<'avatar' | 'banner' | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const [commentsPostId, setCommentsPostId] = useState<string | null>(null);
  const [postToShare, setPostToShare] = useState<PostSummary | null>(null);
  const meQuery = useQuery<MeResponse>({ queryKey: ['me'], queryFn: ResourcesApi.usersMe });
  const connectionsQuery = useQuery<any[]>({ queryKey: ['connections'], queryFn: ResourcesApi.connections });
  const viewer = meQuery.data;
  const myPosts = useInfiniteQuery({
    queryKey: [...myPostsKey, viewer?.id],
    queryFn: ({ pageParam, signal }) => ResourcesApi.myPosts(pageParam, signal),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (lastPage) => lastPage.nextCursor ?? undefined,
    enabled: Boolean(viewer?.id),
  });
  const postActions = usePostActions(viewer?.id);

  const profile = meQuery.data?.profile;
  const name = profileDisplayName(profile, meQuery.data?.username);
  const stackButtons = fontScale > 1.35;
  const hasPeerCount = !!connectionsQuery.data;
  const connectionsCount = connectionsQuery.data?.length ?? 0;
  const peerCountLabel = connectionsCount > 500 ? '500+ peers' : `${connectionsCount} ${connectionsCount === 1 ? 'peer' : 'peers'}`;

  async function refreshProfile() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const [result] = await Promise.all([
        meQuery.refetch({ cancelRefetch: false }),
        connectionsQuery.refetch({ cancelRefetch: false }),
        ...(viewer ? [myPosts.refetch({ cancelRefetch: false })] : []),
      ]);
      if (result.isSuccess && !uploading) {
        // Use the refreshed URLs unless a new local preview appeared during the request.
        setLocalAvatarUri((current) => current === localAvatarUri ? null : current);
        setLocalBannerUri((current) => current === localBannerUri ? null : current);
      }
    } finally {
      setRefreshing(false);
    }
  }

  async function handleLogout() {
    await signOut();
    router.replace('/(auth)/sign-in');
  }

  async function shareProfile() {
    const account = meQuery.data;
    if (!account?.id) return;

    const url = `internably://profile/${encodeURIComponent(account.id)}`;
    const username = account.username?.trim();
    const handle = username && name !== username ? ` (@${username})` : '';
    const message = name ? `${name}${handle} on Internably` : 'View profile on Internably';
    try {
      await Share.share(Platform.OS === 'ios' ? { message, url } : { message: `${message}\n${url}` });
    } catch {
      Alert.alert('Couldn’t share your profile', 'Please try again.');
    }
  }

  function inferMimeType(uri: string) {
    const ext = uri.split('.').pop()?.toLowerCase();
    if (ext === 'png') return 'image/png';
    if (ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
    if (ext === 'heic') return 'image/heic';
    return 'image/jpeg';
  }

  async function uploadProfileImage(kind: 'avatar' | 'banner', uri: string) {
    const fileName = uri.split('/').pop() || `${kind}.jpg`;
    const mimeType = inferMimeType(uri);

    const data = await ResourcesApi.mediaUploadUrl({
      fileName,
      mimeType,
      kind,
    });

    if (data.provider !== 'cloudinary') {
      throw new Error('Media provider not configured for cloudinary.');
    }

    const form = new FormData();
    Object.entries(data.fields ?? {}).forEach(([key, value]) => {
      form.append(key, String(value));
    });
    form.append('file', new File(uri));

    const uploadRes = await fetch(data.uploadUrl, {
      method: 'POST',
      body: form,
    });
    const uploadJson = await uploadRes.json();
    if (!uploadRes.ok) {
      throw new Error(uploadJson?.error?.message || 'Cloudinary upload failed');
    }
    const finalUrl = uploadJson.secure_url || uploadJson.url || data.publicUrl;

    await ResourcesApi.mediaConfirm({
      url: finalUrl,
      mimeType,
      kind,
    });

    await ResourcesApi.updateMe({
      [kind === 'avatar' ? 'avatarUrl' : 'bannerUrl']: finalUrl,
    });

    return finalUrl as string;
  }

  async function pickImage(kind: 'avatar' | 'banner', onPicked: (uri: string) => void) {
    const permission = await ImagePicker.requestMediaLibraryPermissionsAsync();
    if (!permission.granted) {
      Alert.alert('Permission required', 'Please allow photo library access to update your profile.');
      return;
    }

    const result = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ImagePicker.MediaTypeOptions.Images,
      allowsEditing: true,
      quality: 0.9,
    });

    if (!result.canceled && result.assets.length > 0) {
      const uri = result.assets[0].uri;
      onPicked(uri);
      setUploading(kind);
      try {
        const uploadedUrl = await uploadProfileImage(kind, uri);
        if (kind === 'avatar') setLocalAvatarUri(uploadedUrl);
        if (kind === 'banner') setLocalBannerUri(uploadedUrl);
      } catch (error) {
        const maybeAxiosError = error as { response?: { data?: { message?: string | string[] } }; message?: string };
        const message = maybeAxiosError.response?.data?.message ?? maybeAxiosError.message;
        const text = Array.isArray(message) ? message.join(', ') : message ?? 'We could not upload your image.';
        Alert.alert('Upload failed', text);
      } finally {
        setUploading(null);
      }
    }
  }

  return (
    <ScreenContainer noPadding scroll={false}>
      <View style={styles.topNav}>
        <PeerSearchField value={search} onChangeText={setSearch} />

        <View style={styles.brandWrap}>
          <InternablyHeaderWordmark />
        </View>

        <View style={styles.actions}>
          <Pressable onPress={() => setMenuOpen((prev) => !prev)} style={styles.iconButton}>
            <Feather name="more-vertical" size={24} color="#111111" />
          </Pressable>
        </View>
      </View>

      {menuOpen && (
        <Pressable style={styles.menuBackdrop} onPress={() => setMenuOpen(false)}>
          <View style={styles.menu}>
            <Pressable
              onPress={() => {
                setMenuOpen(false);
                router.push('/profile/settings');
              }}
              style={styles.menuItem}
            >
              <Text style={styles.menuText}>Settings</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setMenuOpen(false);
                router.push('/profile/edit');
              }}
              style={styles.menuItem}
            >
              <Text style={styles.menuText}>Manage profile</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setMenuOpen(false);
                Linking.openURL('https://www.internably.com/privacy-policy');
              }}
              style={styles.menuItem}
            >
              <Text style={styles.menuText}>Privacy Policy</Text>
            </Pressable>
          </View>
        </Pressable>
      )}

      {trimmedSearch ? (
        <PeerSearchResults term={trimmedSearch} />
      ) : (
        <FlatList
          data={myPosts.data?.pages.flatMap((page) => page.items) ?? []}
          keyExtractor={(post) => post.id}
          renderItem={({ item }) => (
            <PostCard
              variant="feed"
              authorName={name}
              subtitle={profile?.headline ?? undefined}
              avatarUrl={localAvatarUri ?? profile?.avatarUrl}
              timestamp={item.createdAt ? new Date(item.createdAt).toLocaleDateString() : undefined}
              content={item.content}
              imageUrl={item.imageUrl}
              mentions={item.mentions}
              onPressMention={(id) => router.push({ pathname: '/profile/[id]', params: { id } })}
              reactionControl={<PostReactionControl post={item} />}
              comments={item._count?.comments ?? 0}
              onComment={() => setCommentsPostId(item.id)}
              onShare={() => setPostToShare(item)}
              onPressPost={() => router.push({ pathname: '/posts/[id]', params: { id: item.id } })}
              {...postActions.actionsFor(item)}
            />
          )}
          contentContainerStyle={styles.content}
          alwaysBounceVertical
          refreshControl={
            <RefreshControl refreshing={refreshing} onRefresh={refreshProfile} tintColor={colors.primary} colors={[colors.primary]} />
          }
          ListHeaderComponent={
            <>
              <ProfileContent
                profile={profile}
                username={meQuery.data?.username}
                avatarPreview={localAvatarUri}
                coverPreview={localBannerUri}
                hometown={profile?.hometown}
                joinedAt={meQuery.data?.createdAt}
                onAddUniversity={profile ? () => router.push('/profile/edit') : undefined}
                coverAction={
                  <Pressable
                    accessibilityRole="button"
                    accessibilityState={{ busy: uploading === 'banner', disabled: uploading !== null }}
                    disabled={uploading !== null}
                    onPress={() => pickImage('banner', setLocalBannerUri)}
                    style={styles.bannerEditButton}
                  >
                    {uploading === 'banner' ? <ActivityIndicator color={colors.surface} size="small" />
                      : <Feather name="image" size={15} color={colors.surface} />}
                    <Text style={styles.bannerEditText}>Edit Cover</Text>
                  </Pressable>
                }
                avatarAction={
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Edit profile photo"
                    accessibilityState={{ busy: uploading === 'avatar', disabled: uploading !== null }}
                    disabled={uploading !== null}
                    hitSlop={4}
                    onPress={() => pickImage('avatar', setLocalAvatarUri)}
                    style={styles.avatarEditButton}
                  >
                    {uploading === 'avatar' ? <ActivityIndicator color={profileColors.green} size="small" />
                      : <Feather name="camera" size={18} color={profileColors.green} />}
                  </Pressable>
                }
                peers={hasPeerCount && (
                  <Pressable accessibilityRole="link" accessibilityHint="Opens your peers list" onPress={() => router.push('/profile/peers')} style={styles.peerPill}>
                    <Feather name="users" size={17} color={profileColors.green} />
                    <Text style={styles.peerCount}>{peerCountLabel}</Text>
                  </Pressable>
                )}
                actions={
                  <View style={[styles.profileButtons, stackButtons && styles.stacked]}>
                    <Pressable accessibilityRole="button" onPress={() => router.push('/profile/edit')} style={[styles.profileButton, styles.editProfileButton, stackButtons && styles.stackedItem]}>
                      <Feather name="edit-2" size={18} color={colors.surface} />
                      <Text style={styles.editProfileText}>Edit Profile</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ disabled: !meQuery.data?.id }}
                      disabled={!meQuery.data?.id}
                      onPress={shareProfile}
                      style={[styles.profileButton, styles.shareProfileButton, stackButtons && styles.stackedItem, !meQuery.data?.id && styles.disabledButton]}
                    >
                      <Feather name="share" size={18} color={profileColors.green} />
                      <Text style={styles.shareProfileText}>Share Profile</Text>
                    </Pressable>
                  </View>
                }
              />
              <Pressable accessibilityRole="button" onPress={handleLogout} style={[styles.card, styles.logout]}>
                <Feather name="log-out" size={19} color={logoutColor} />
                <Text style={styles.logoutText}>Log out</Text>
              </Pressable>
              <Text accessibilityRole="header" style={styles.postsTitle}>My Posts</Text>
            </>
          }
          ListEmptyComponent={
            myPosts.isPending ? <ActivityIndicator accessibilityLabel="Loading your posts" color={colors.primary} style={styles.postsStatus} /> :
            myPosts.isError ? (
              <Pressable accessibilityRole="button" onPress={() => void myPosts.refetch()} style={styles.postsStatus}>
                <Text style={styles.postsMessage}>Couldn’t load your posts. Tap to retry.</Text>
              </Pressable>
            ) : !myPosts.hasNextPage ? (
              <Text style={[styles.postsMessage, styles.postsStatus]}>Your posts will appear here.</Text>
            ) : null
          }
          ListFooterComponent={
            myPosts.hasNextPage ? (
              <Pressable accessibilityRole="button" disabled={myPosts.isFetching} onPress={() => void myPosts.fetchNextPage()} style={styles.postsStatus}>
                {myPosts.isFetchingNextPage ? <ActivityIndicator accessibilityLabel="Loading more posts" color={colors.primary} /> : (
                  <Text style={styles.morePosts}>{myPosts.isFetchNextPageError ? 'Retry loading posts' : 'Load more posts'}</Text>
                )}
              </Pressable>
            ) : null
          }
        />
      )}
      {postActions.editingPost && (
        <CreatePostModal key={postActions.editingPost.id} visible author={viewer} editPost={postActions.editingPost} onClose={postActions.closeEditor} />
      )}
      {commentsPostId && (
        <CommentsSheet key={commentsPostId} postId={commentsPostId} author={viewer} onClose={() => setCommentsPostId(null)} />
      )}
      <SharePostModal visible={Boolean(postToShare)} post={postToShare} onClose={() => setPostToShare(null)} />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  topNav: {
    backgroundColor: colors.background,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderBottomWidth: 1,
    borderBottomColor: '#E2DDD2',
  },
  brandWrap: {
    width: 136,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  actions: {
    width: 40,
    flexDirection: 'row',
    justifyContent: 'flex-end',
    flexShrink: 0,
  },
  iconButton: {
    width: 40,
    height: 40,
    borderRadius: 20,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: 'transparent',
  },
  menuBackdrop: {
    position: 'absolute',
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    zIndex: 80,
  },
  menu: {
    position: 'absolute',
    top: 58,
    right: spacing.md,
    minWidth: 170,
    backgroundColor: '#FFFFFF',
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E0D6',
    paddingVertical: 6,
    shadowColor: '#000000',
    shadowOpacity: 0.08,
    shadowRadius: 10,
    shadowOffset: { width: 0, height: 6 },
    elevation: 4,
  },
  menuItem: {
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  menuText: {
    color: '#1A1A1A',
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '600',
  },
  content: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 620,
    paddingBottom: spacing.md,
  },
  postsTitle: { ...typography.sectionHeader, color: colors.text, paddingHorizontal: spacing.md, marginTop: spacing.md, marginBottom: spacing.sm },
  postsStatus: { padding: spacing.md },
  postsMessage: { ...typography.secondary, color: colors.muted },
  morePosts: { ...typography.secondary, textAlign: 'center', fontWeight: '700', color: colors.primary },
  bannerEditButton: {
    position: 'absolute',
    right: spacing.sm,
    bottom: spacing.sm,
    minHeight: 40,
    maxWidth: '50%',
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    borderWidth: 1,
    borderColor: '#FFFFFF99',
    backgroundColor: '#17201BD9',
    flexDirection: 'row',
    gap: spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bannerEditText: {
    flexShrink: 1,
    color: colors.surface,
    ...typography.caption,
    fontWeight: '700',
  },
  avatarEditButton: {
    marginLeft: -18,
    marginBottom: 4,
    width: 36,
    height: 36,
    borderRadius: 18,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: profileColors.border,
    alignItems: 'center',
    justifyContent: 'center',
  },
  peerPill: {
    alignSelf: 'flex-start',
    maxWidth: '100%',
    minHeight: 34,
    marginTop: 3,
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    backgroundColor: profileColors.peers,
    borderRadius: radius.pill,
  },
  peerCount: {
    flexShrink: 1,
    color: profileColors.green,
    ...typography.secondary,
    fontWeight: '700',
  },
  profileButtons: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  stacked: { flexDirection: 'column' },
  stackedItem: { flex: 0 },
  profileButton: {
    flex: 1,
    minWidth: 0,
    minHeight: 46,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: profileColors.green,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
  },
  editProfileButton: {
    backgroundColor: profileColors.green,
  },
  editProfileText: {
    flexShrink: 1,
    color: colors.surface,
    ...typography.secondary,
    fontWeight: '700',
    textAlign: 'center',
  },
  shareProfileButton: { backgroundColor: colors.surface },
  shareProfileText: {
    flexShrink: 1,
    color: profileColors.text,
    ...typography.secondary,
    fontWeight: '700',
    textAlign: 'center',
  },
  disabledButton: { opacity: 0.55 },
  card: {
    borderWidth: 1,
    borderColor: profileColors.border,
    borderRadius: radius.md,
    backgroundColor: colors.surface,
  },
  logout: {
    marginTop: spacing.sm,
    marginHorizontal: spacing.md,
    minHeight: 46,
    paddingVertical: spacing.xs,
    flexDirection: 'row',
    gap: spacing.xs,
    alignItems: 'center',
    justifyContent: 'center',
  },
  logoutText: {
    flexShrink: 1,
    color: logoutColor,
    ...typography.secondary,
    fontWeight: '700',
  },
});

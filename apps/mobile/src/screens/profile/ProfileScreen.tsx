import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import React, { useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Image, Linking, Platform, Pressable, RefreshControl, Share, StyleSheet, Text, TextInput, useWindowDimensions, View } from 'react-native';
import { colors, radius, spacing, typography } from '@internably/ui/src';
import { ResourcesApi } from '@/api/resources';
import { signOut } from '@/api/sign-out';
import { profileDisplayName, profileInterests } from '@/lib/profile-fields';
import CompanyLogo from './CompanyLogo';
import ScreenContainer from '../shared/ScreenContainer';
import { File } from 'expo-file-system';
import { fetch } from 'expo/fetch';
type MeResponse = {
  id: string;
  username?: string | null;
  createdAt?: string | null;
  profile?: {
    firstName?: string | null;
    lastName?: string | null;
    pronouns?: string | null;
    headline?: string | null;
    bio?: string | null;
    school?: { name?: string | null } | null;
    company?: { id?: string; name?: string | null } | null;
    major?: string | null;
    city?: string | null;
    hometown?: string | null;
    avatarUrl?: string | null;
    bannerUrl?: string | null;
    graduationYear?: number | null;
    internshipCompany?: string | null;
    interests?: Array<string | { interest?: { name?: string | null } | null } | null> | null;
    linkedinUrl?: string | null;
  };
};

const profileColors = {
  background: '#F7F8FA',
  border: '#E5E9E7',
  cover: '#DCECE3',
  green: '#0B732A',
  peers: '#E2F4E7',
  detail: '#ECF5F0',
  muted: '#4F5753',
  text: '#17201B',
  danger: '#B42318',
};

export default function ProfileScreen() {
  const { width, fontScale } = useWindowDimensions();
  const [search, setSearch] = useState('');
  const [localAvatarUri, setLocalAvatarUri] = useState<string | null>(null);
  const [localBannerUri, setLocalBannerUri] = useState<string | null>(null);
  const [menuOpen, setMenuOpen] = useState(false);
  const [uploading, setUploading] = useState<'avatar' | 'banner' | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const meQuery = useQuery<MeResponse>({ queryKey: ['me'], queryFn: ResourcesApi.usersMe });
  const connectionsQuery = useQuery<any[]>({ queryKey: ['connections'], queryFn: ResourcesApi.connections });

  const profile = meQuery.data?.profile;
  const name = profileDisplayName(profile, meQuery.data?.username);
  const pronouns = profile?.pronouns?.trim() || '';
  const headline = profile?.headline?.trim() || '';
  const schoolName = profile?.school?.name?.trim();
  const location = profile?.city?.trim() || '';
  const hometown = profile?.hometown?.trim() || '';
  const websiteUrl = profile?.linkedinUrl?.trim() || '';
  const websiteLabel = websiteUrl.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '');
  const joinedAt = new Date(meQuery.data?.createdAt ?? '');
  const joined = Number.isFinite(joinedAt.getTime())
    ? joinedAt.toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' })
    : '';
  const bio = profile?.bio?.trim() || '';
  const major = profile?.major?.trim() || '';
  const internshipCompany =
    profile?.company?.name?.trim() ||
    profile?.internshipCompany?.trim() ||
    '';
  const interests = profileInterests(profile?.interests);
  const detailTiles = [
    { label: 'Major', icon: 'monitor', value: major },
    { label: 'Internship', icon: 'briefcase', value: internshipCompany },
    { label: 'Interests', icon: 'code', value: interests.join(', ') },
  ] as const;
  const populatedTiles = detailTiles.filter(({ value }) => value);
  const stackTiles = width < 355 || fontScale > 1.2;
  const stackButtons = fontScale > 1.35;
  const coverUri = localBannerUri ?? profile?.bannerUrl;
  const avatarUri = localAvatarUri ?? profile?.avatarUrl;
  const hasPeerCount = !!connectionsQuery.data;
  const hasIdentity = !!(name || pronouns || headline || schoolName || location || profile || hasPeerCount);
  const connectionsCount = connectionsQuery.data?.length ?? 0;
  const peerCountLabel = connectionsCount > 500 ? '500+ peers' : `${connectionsCount} ${connectionsCount === 1 ? 'peer' : 'peers'}`;

  async function refreshProfile() {
    if (refreshing) return;
    setRefreshing(true);
    try {
      const [result] = await Promise.all([
        meQuery.refetch({ cancelRefetch: false }),
        connectionsQuery.refetch({ cancelRefetch: false }),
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

  async function openWebsite() {
    const url = /^https?:\/\//i.test(websiteUrl) ? websiteUrl : `https://${websiteUrl}`;
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert('Couldn’t open this link', 'Check the link in Edit Profile.');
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
        <View style={styles.searchWrap}>
          <Feather name="search" size={22} color="#7A7A7A" />
          <TextInput
            value={search}
            onChangeText={setSearch}
            placeholder="Search"
            placeholderTextColor="#7A7A7A"
            style={styles.searchInput}
            autoCapitalize="none"
            autoCorrect={false}
          />
        </View>

        <View style={styles.brandWrap}>
          <Text style={styles.brandText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.9}>
            <Text style={styles.brandIntern}>Intern</Text>
            <Text style={styles.brandAbly}>ably</Text>
          </Text>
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

      <FlatList
        data={[]}
        renderItem={() => null}
        keyExtractor={(_, i) => `${i}`}
        style={styles.profileScroll}
        contentContainerStyle={styles.content}
        alwaysBounceVertical
        refreshControl={
          <RefreshControl refreshing={refreshing} onRefresh={refreshProfile} tintColor={colors.primary} colors={[colors.primary]} />
        }
        ListHeaderComponent={
          <View>
            <View style={styles.bannerWrap}>
              {!!coverUri && <Image source={{ uri: coverUri }} style={styles.bannerImage} resizeMode="cover" />}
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
            </View>

            <View pointerEvents="box-none" style={styles.avatarRow}>
              <View style={styles.avatarShell}>
                {avatarUri ? (
                  <Image source={{ uri: avatarUri }} style={styles.avatar} resizeMode="cover" />
                ) : (
                  <View style={styles.avatarFallback}>
                    {name ? <Text style={styles.avatarInitial}>{name.charAt(0).toUpperCase()}</Text>
                      : <Feather name="user" size={30} color={profileColors.green} />}
                  </View>
                )}
              </View>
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
            </View>

            <View style={styles.profileBody}>
              {hasIdentity && (
                <View style={styles.identity}>
                  {!!(name || pronouns) && (
                    <View style={styles.nameRow}>
                      {!!name && <Text accessibilityRole="header" style={styles.nameText}>{name}</Text>}
                      {!!pronouns && <Text style={styles.pronouns}>{pronouns}</Text>}
                    </View>
                  )}

                  {!!headline && (
                    <View style={styles.identityItem}>
                      <Feather name="briefcase" size={17} color={profileColors.muted} />
                      <Text style={styles.headline}>{headline}</Text>
                    </View>
                  )}
                  {!!(schoolName || location || profile) && (
                    <View style={styles.schoolAndCity}>
                      {!!schoolName && (
                        <View style={styles.identityItem}>
                          <MaterialCommunityIcons name="school-outline" size={19} color={profileColors.muted} />
                          <Text style={styles.identityText}>{schoolName}</Text>
                        </View>
                      )}
                      {profile && !schoolName && (
                        <Pressable accessibilityRole="link" onPress={() => router.push('/profile/edit')} style={styles.identityItem}>
                          <MaterialCommunityIcons name="school-outline" size={19} color={profileColors.green} />
                          <Text style={styles.universityLink}>Add university</Text>
                        </Pressable>
                      )}
                      {!!location && (
                        <View style={styles.identityItem}>
                          <Feather name="map-pin" size={16} color={profileColors.muted} />
                          <Text style={styles.identityText}>{location}</Text>
                        </View>
                      )}
                    </View>
                  )}
                  {hasPeerCount && (
                    <Pressable accessibilityRole="link" accessibilityHint="Opens your peers list" onPress={() => router.push('/profile/peers')} style={styles.peerPill}>
                      <Feather name="users" size={17} color={profileColors.green} />
                      <Text style={styles.peerCount}>{peerCountLabel}</Text>
                    </Pressable>
                  )}
                </View>
              )}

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

              {!!bio && (
                <View style={[styles.card, styles.bioCard]}>
                  <Text style={styles.bio}>{bio}</Text>
                </View>
              )}

              {!!populatedTiles.length && (
                <View style={[styles.detailGrid, stackTiles && styles.stacked]}>
                  {populatedTiles.map(({ icon, label, value }) => (
                    <View key={label} style={[styles.detailTile, stackTiles && styles.stackedItem]}>
                      {icon === 'briefcase' ? <CompanyLogo companyName={value} companyId={profile?.company?.id} />
                        : <Feather name={icon} size={18} color={profileColors.green} />}
                      <View style={styles.detailContent}>
                        <Text style={styles.detailLabel}>{label}</Text>
                        <Text style={styles.detailValue}>{value}</Text>
                      </View>
                    </View>
                  ))}
                </View>
              )}

              {!!websiteLabel && (
                <Pressable accessibilityRole="link" onPress={openWebsite} style={[styles.card, styles.websiteRow]}>
                  <Feather name="link" size={19} color={profileColors.green} />
                  <Text style={styles.websiteLabel} numberOfLines={1}>{websiteLabel}</Text>
                  <Feather name="external-link" size={16} color={profileColors.green} />
                </Pressable>
              )}

              {!!(hometown || joined) && (
                <View style={[styles.card, styles.aboutCard]}>
                  {!!hometown && (
                    <View style={styles.aboutRow}>
                      <Feather name="map-pin" size={17} color={profileColors.muted} />
                      <Text style={styles.aboutText}>From <Text style={styles.aboutValue}>{hometown}</Text></Text>
                    </View>
                  )}
                  {!!(hometown && joined) && <View style={styles.aboutDivider} />}
                  {!!joined && (
                    <View style={styles.aboutRow}>
                      <Feather name="calendar" size={17} color={profileColors.muted} />
                      <Text style={styles.aboutText}>
                        Joined Internably{'  '}<Text style={styles.joinedDate}>{joined}</Text>
                      </Text>
                    </View>
                  )}
                </View>
              )}
            </View>
          </View>
        }
        ListFooterComponent={
          <Pressable accessibilityRole="button" onPress={handleLogout} style={[styles.card, styles.logout]}>
            <Feather name="log-out" size={19} color={profileColors.danger} />
            <Text style={styles.logoutText}>Log out</Text>
          </Pressable>
        }
      />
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
  searchWrap: {
    flex: 1,
    minHeight: 48,
    borderWidth: 0,
    borderRadius: 24,
    backgroundColor: '#DCDCDC',
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: 10,
    gap: 6,
  },
  searchInput: {
    flex: 1,
    alignSelf: 'stretch',
    color: '#2E2E2E',
    fontSize: 17,
    fontWeight: '400',
    paddingVertical: 10,
    textAlignVertical: 'center',
  },
  brandWrap: {
    width: 136,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 0,
  },
  brandText: {
    ...typography.screenTitle,
    fontSize: 23,
    lineHeight: 30,
    includeFontPadding: false,
  },
  brandIntern: {
    color: colors.primary,
  },
  brandAbly: {
    color: '#111111',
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
  profileScroll: { backgroundColor: profileColors.background },
  content: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 620,
    paddingBottom: spacing.md,
  },
  bannerWrap: {
    aspectRatio: 3,
    backgroundColor: profileColors.cover,
    borderBottomLeftRadius: radius.lg,
    borderBottomRightRadius: radius.lg,
    overflow: 'hidden',
  },
  bannerImage: {
    width: '100%',
    height: '100%',
  },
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
  avatarRow: {
    marginTop: -80,
    paddingHorizontal: spacing.md,
    flexDirection: 'row',
    justifyContent: 'flex-start',
    alignItems: 'flex-end',
  },
  avatarShell: {
    width: 110,
    height: 110,
    borderRadius: 55,
    borderWidth: 3,
    borderColor: colors.surface,
    backgroundColor: profileColors.cover,
    overflow: 'hidden',
  },
  avatar: {
    width: '100%',
    height: '100%',
  },
  avatarFallback: {
    flex: 1,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: profileColors.cover,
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
  avatarInitial: {
    color: profileColors.green,
    ...typography.screenTitle,
    fontWeight: '700',
  },
  profileBody: {
    marginTop: spacing.sm,
    paddingHorizontal: spacing.md,
    gap: spacing.sm,
  },
  identity: {
    paddingHorizontal: spacing.xs,
    gap: spacing.xs,
  },
  nameRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'baseline',
    columnGap: spacing.xs,
  },
  nameText: {
    maxWidth: '100%',
    color: profileColors.text,
    ...typography.screenTitle,
    fontWeight: '700',
  },
  pronouns: {
    maxWidth: '100%',
    color: profileColors.muted,
    ...typography.secondary,
  },
  identityItem: {
    flexDirection: 'row',
    maxWidth: '100%',
    alignItems: 'center',
    gap: spacing.xs,
  },
  headline: {
    flexShrink: 1,
    color: profileColors.text,
    ...typography.secondary,
    fontWeight: '600',
  },
  schoolAndCity: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    columnGap: spacing.sm,
    rowGap: 4,
  },
  identityText: {
    flexShrink: 1,
    color: profileColors.text,
    ...typography.secondary,
  },
  universityLink: {
    flexShrink: 1,
    color: profileColors.green,
    ...typography.secondary,
    fontWeight: '700',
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
  bioCard: {
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.sm,
  },
  bio: {
    color: profileColors.text,
    ...typography.secondary,
    lineHeight: 21,
  },
  detailGrid: {
    flexDirection: 'row',
    gap: spacing.xs,
  },
  detailTile: {
    flex: 1,
    minWidth: 0,
    minHeight: 53,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    paddingHorizontal: spacing.xs,
    paddingVertical: spacing.xs,
    borderRadius: radius.md,
    borderColor: profileColors.border,
    borderWidth: 1,
    backgroundColor: profileColors.detail,
  },
  detailContent: { flex: 1 },
  detailLabel: {
    ...typography.caption,
    fontSize: 11,
    color: profileColors.muted,
  },
  detailValue: {
    color: profileColors.text,
    ...typography.caption,
    fontWeight: '700',
  },
  websiteRow: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  websiteLabel: {
    flex: 1,
    color: profileColors.green,
    ...typography.secondary,
    fontWeight: '700',
  },
  aboutCard: {
    paddingHorizontal: spacing.md,
  },
  aboutRow: {
    minHeight: 39,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  aboutText: {
    flexShrink: 1,
    color: profileColors.text,
    ...typography.secondary,
  },
  aboutValue: { fontWeight: '700' },
  joinedDate: { color: profileColors.muted },
  aboutDivider: {
    height: StyleSheet.hairlineWidth,
    backgroundColor: profileColors.border,
    marginLeft: 17 + spacing.sm,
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
    color: profileColors.danger,
    ...typography.secondary,
    fontWeight: '700',
  },
});

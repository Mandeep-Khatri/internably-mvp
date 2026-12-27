import { Feather, MaterialCommunityIcons } from '@expo/vector-icons';
import React, { useState, type ReactNode } from 'react';
import { Alert, Image, Linking, Pressable, StyleSheet, Text, View, useWindowDimensions } from 'react-native';
import { colors, PostPhotoViewer, radius, spacing, typography } from '@internably/ui/src';
import { profileDisplayName, profileInterests } from '@/lib/profile-fields';
import CompanyLogo from './CompanyLogo';

export type DisplayProfile = {
  firstName?: string | null;
  lastName?: string | null;
  pronouns?: string | null;
  headline?: string | null;
  bio?: string | null;
  school?: { name?: string | null } | null;
  company?: { id?: string; name?: string | null } | null;
  major?: string | null;
  city?: string | null;
  avatarUrl?: string | null;
  bannerUrl?: string | null;
  internshipCompany?: string | null;
  interests?: unknown;
  linkedinUrl?: string | null;
};

type Props = {
  profile?: DisplayProfile | null;
  username?: string | null;
  avatarPreview?: string | null;
  coverPreview?: string | null;
  hometown?: string | null;
  joinedAt?: string | null;
  coverAction?: ReactNode;
  avatarAction?: ReactNode;
  nameAction?: ReactNode;
  peers?: ReactNode;
  actions?: ReactNode;
  onAddUniversity?: () => void;
};

export const profileColors = {
  border: '#E5E9E7',
  cover: '#DCECE3',
  green: '#0B732A',
  peers: '#E2F4E7',
  detail: '#ECF5F0',
  muted: '#4F5753',
  text: '#17201B',
};

export default function ProfileContent({
  profile, username, avatarPreview, coverPreview, hometown, joinedAt,
  coverAction, avatarAction, nameAction, peers, actions, onAddUniversity,
}: Props) {
  const { width, fontScale } = useWindowDimensions();
  const [photo, setPhoto] = useState<{ uri: string; label: string } | null>(null);
  const name = profileDisplayName(profile, username);
  const pronouns = profile?.pronouns?.trim();
  const headline = profile?.headline?.trim();
  const schoolName = profile?.school?.name?.trim();
  const city = profile?.city?.trim();
  const origin = hometown?.trim();
  const bio = profile?.bio?.trim();
  const websiteUrl = profile?.linkedinUrl?.trim() ?? '';
  const websiteLabel = websiteUrl.replace(/^https?:\/\/(?:www\.)?/i, '').replace(/\/$/, '');
  const joinedDate = new Date(joinedAt ?? '');
  const joined = Number.isFinite(joinedDate.getTime())
    ? joinedDate.toLocaleDateString(undefined, { month: 'short', year: 'numeric', timeZone: 'UTC' })
    : '';
  const cover = coverPreview ?? profile?.bannerUrl;
  const avatar = avatarPreview ?? profile?.avatarUrl;
  const tiles = [
    { label: 'Major', icon: 'monitor', value: profile?.major?.trim() },
    { label: 'Internship', icon: 'briefcase', value: profile?.company?.name?.trim() || profile?.internshipCompany?.trim() },
    { label: 'Interests', icon: 'code', value: profileInterests(profile?.interests).join(', ') },
  ] as const;
  const populatedTiles = tiles.filter(({ value }) => Boolean(value));
  const stackTiles = width < 355 || fontScale > 1.2;
  const hasIdentity = Boolean(name || pronouns || nameAction || headline || schoolName || city || onAddUniversity || peers);

  async function openWebsite() {
    const url = /^https?:\/\//i.test(websiteUrl) ? websiteUrl : `https://${websiteUrl}`;
    try {
      await Linking.openURL(url);
    } catch {
      Alert.alert('Couldn’t open this link.');
    }
  }

  return (
    <View>
      <View style={styles.bannerWrap}>
        {!!cover && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="View cover photo"
            onPress={() => setPhoto({ uri: cover, label: 'Cover photo' })}
            style={styles.image}
          >
            <Image source={{ uri: cover }} style={styles.image} resizeMode="cover" />
          </Pressable>
        )}
        {coverAction}
      </View>
      <View pointerEvents="box-none" style={styles.avatarRow}>
        <View style={styles.avatarShell}>
          {avatar ? (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="View profile photo"
              onPress={() => setPhoto({ uri: avatar, label: 'Profile photo' })}
              style={styles.image}
            >
              <Image source={{ uri: avatar }} style={styles.image} resizeMode="cover" />
            </Pressable>
          ) : (
            <View style={styles.avatarFallback}>
              {name ? (
                <Text style={styles.avatarInitial}>{name.charAt(0).toUpperCase()}</Text>
              ) : (
                <Feather name="user" size={30} color={profileColors.green} />
              )}
            </View>
          )}
        </View>
        {avatarAction}
      </View>

      <View style={styles.body}>
        {hasIdentity && (
          <View style={styles.identity}>
            {!!(name || pronouns || nameAction) && (
              <View style={styles.identityHeader}>
                {!!(name || pronouns) && (
                  <View style={styles.nameRow}>
                    {!!name && <Text accessibilityRole="header" style={styles.name}>{name}</Text>}
                    {!!pronouns && <Text style={styles.pronouns}>{pronouns}</Text>}
                  </View>
                )}
                {nameAction}
              </View>
            )}
            {!!headline && (
              <View style={styles.identityItem}>
                <Feather name="briefcase" size={17} color={profileColors.muted} />
                <Text style={styles.headline}>{headline}</Text>
              </View>
            )}
            {!!(schoolName || city || onAddUniversity) && (
              <View style={styles.schoolAndCity}>
                {schoolName ? (
                  <View style={styles.identityItem}>
                    <MaterialCommunityIcons name="school-outline" size={19} color={profileColors.muted} />
                    <Text style={styles.identityText}>{schoolName}</Text>
                  </View>
                ) : onAddUniversity && (
                  <Pressable accessibilityRole="link" onPress={onAddUniversity} style={styles.identityItem}>
                    <MaterialCommunityIcons name="school-outline" size={19} color={profileColors.green} />
                    <Text style={[styles.identityText, styles.actionText]}>Add university</Text>
                  </Pressable>
                )}
                {!!city && (
                  <View style={styles.identityItem}>
                    <Feather name="map-pin" size={16} color={profileColors.muted} />
                    <Text style={styles.identityText}>{city}</Text>
                  </View>
                )}
              </View>
            )}
            {peers}
          </View>
        )}
        {actions}
        {!!bio && (
          <View style={[styles.card, styles.bioCard]}>
            <Text style={styles.bio}>{bio}</Text>
          </View>
        )}
        {!!populatedTiles.length && (
          <View style={[styles.detailGrid, stackTiles && styles.stacked]}>
            {populatedTiles.map(({ icon, label, value }) => (
              <View key={label} style={[styles.detailTile, stackTiles && styles.stackedTile]}>
                {icon === 'briefcase' && value ? (
                  <CompanyLogo companyName={value} companyId={profile?.company?.id} />
                ) : (
                  <Feather name={icon} size={18} color={profileColors.green} />
                )}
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
            <Text style={[styles.websiteLabel, styles.actionText]} numberOfLines={1}>{websiteLabel}</Text>
            <Feather name="external-link" size={16} color={profileColors.green} />
          </Pressable>
        )}
        {!!(origin || joined) && (
          <View style={[styles.card, styles.aboutCard]}>
            {!!origin && (
              <View style={styles.aboutRow}>
                <Feather name="map-pin" size={17} color={profileColors.muted} />
                <Text style={styles.aboutText}>From <Text style={styles.aboutValue}>{origin}</Text></Text>
              </View>
            )}
            {!!(origin && joined) && <View style={styles.aboutDivider} />}
            {!!joined && (
              <View style={styles.aboutRow}>
                <Feather name="calendar" size={17} color={profileColors.muted} />
                <Text style={styles.aboutText}>Joined Internably{'  '}<Text style={styles.joinedDate}>{joined}</Text></Text>
              </View>
            )}
          </View>
        )}
      </View>
      {photo && <PostPhotoViewer uri={photo.uri} label={photo.label} onClose={() => setPhoto(null)} />}
    </View>
  );
}

const styles = StyleSheet.create({
  bannerWrap: {
    aspectRatio: 3,
    backgroundColor: profileColors.cover,
    borderBottomLeftRadius: radius.lg,
    borderBottomRightRadius: radius.lg,
    overflow: 'hidden',
  },
  image: { width: '100%', height: '100%' },
  avatarRow: { marginTop: -80, paddingHorizontal: spacing.md, flexDirection: 'row', alignItems: 'flex-end' },
  avatarShell: {
    width: 110,
    height: 110,
    borderRadius: 55,
    borderWidth: 3,
    borderColor: colors.surface,
    backgroundColor: profileColors.cover,
    overflow: 'hidden',
  },
  avatarFallback: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  avatarInitial: { ...typography.screenTitle, color: profileColors.green, fontWeight: '700' },
  body: { marginTop: spacing.sm, paddingHorizontal: spacing.md, gap: spacing.sm },
  identity: { paddingHorizontal: spacing.xs, gap: spacing.xs },
  identityHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  nameRow: { flexShrink: 1, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'baseline', columnGap: spacing.xs },
  name: { maxWidth: '100%', ...typography.screenTitle, color: profileColors.text, fontWeight: '700' },
  pronouns: { maxWidth: '100%', ...typography.secondary, color: profileColors.muted },
  identityItem: { flexDirection: 'row', maxWidth: '100%', alignItems: 'center', gap: spacing.xs },
  headline: { flexShrink: 1, ...typography.secondary, color: profileColors.text, fontWeight: '600' },
  schoolAndCity: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', columnGap: spacing.sm, rowGap: 4 },
  identityText: { flexShrink: 1, ...typography.secondary, color: profileColors.text },
  actionText: { color: profileColors.green, fontWeight: '700' },
  card: { borderWidth: 1, borderColor: profileColors.border, borderRadius: radius.md, backgroundColor: colors.surface },
  bioCard: { paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  bio: { ...typography.secondary, color: profileColors.text, lineHeight: 21 },
  detailGrid: { flexDirection: 'row', gap: spacing.xs },
  stacked: { flexDirection: 'column' },
  stackedTile: { flex: 0 },
  detailTile: {
    flex: 1,
    minWidth: 0,
    minHeight: 53,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
    padding: spacing.xs,
    borderRadius: radius.md,
    borderColor: profileColors.border,
    borderWidth: 1,
    backgroundColor: profileColors.detail,
  },
  detailContent: { flex: 1 },
  detailLabel: { ...typography.caption, fontSize: 11, color: profileColors.muted },
  detailValue: { ...typography.caption, color: profileColors.text, fontWeight: '700' },
  websiteRow: {
    minHeight: 44,
    paddingHorizontal: spacing.md,
    paddingVertical: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  websiteLabel: { flex: 1, ...typography.secondary },
  aboutCard: { paddingHorizontal: spacing.md },
  aboutRow: {
    minHeight: 39,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.xs,
  },
  aboutText: { flexShrink: 1, ...typography.secondary, color: profileColors.text },
  aboutValue: { fontWeight: '700' },
  joinedDate: { color: profileColors.muted },
  aboutDivider: { height: StyleSheet.hairlineWidth, backgroundColor: profileColors.border, marginLeft: 17 + spacing.sm },
});

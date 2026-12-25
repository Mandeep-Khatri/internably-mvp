import { skipToken, useQuery } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { router, useLocalSearchParams } from 'expo-router';
import React from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Avatar, colors, spacing } from '@internably/ui/src';
import { ResourcesApi, type ProfilePeer } from '@/api/resources';
import { profileDisplayName } from '@/lib/profile-fields';
import ScreenContainer from '../shared/ScreenContainer';

type Connection = { userAId: string; userBId: string; userA?: ProfilePeer; userB?: ProfilePeer };

export default function PeersScreen() {
  const params = useLocalSearchParams<{ memberId?: string; mutual?: string }>();
  const memberId = typeof params.memberId === 'string' ? params.memberId : undefined;
  const mutual = params.mutual === 'true';
  const me = useQuery<{ id: string }>({ queryKey: ['me'], queryFn: ResourcesApi.usersMe });
  const connections = useQuery<Connection[]>({
    queryKey: ['connections'],
    queryFn: ResourcesApi.connections,
    enabled: !memberId,
    refetchOnMount: 'always',
  });
  const profilePeers = useQuery({
    queryKey: ['profile-peers', memberId, mutual],
    queryFn: memberId ? ({ signal }) => ResourcesApi.profilePeers(memberId, mutual, signal) : skipToken,
    refetchOnMount: 'always',
    gcTime: 0,
    retry: false,
  });

  const meId = me.data?.id;
  const ownPeers = new Map<string, ProfilePeer>();
  if (!memberId && meId) {
    for (const connection of connections.data ?? []) {
      const peer: ProfilePeer | undefined = connection.userAId === meId ? connection.userB
        : connection.userBId === meId ? connection.userA : undefined;
      if (peer && peer.id !== meId) ownPeers.set(peer.id, peer);
    }
  }
  const peers = memberId ? (profilePeers.isError ? [] : profilePeers.data ?? []) : [...ownPeers.values()];
  const loading = memberId ? profilePeers.isPending : me.isPending || connections.isFetching;
  const loadError = memberId ? profilePeers.isError : !meId || connections.isError;
  const unavailable = Boolean(memberId && isAxiosError(profilePeers.error) && profilePeers.error.response?.status === 404);
  const refreshing = memberId ? profilePeers.isRefetching : !connections.isPending && connections.isFetching;
  const title = memberId ? (mutual ? 'Mutual peers' : 'Peers') : 'Your peers';
  const emptyMessage = memberId
    ? (mutual ? 'You don’t have any mutual peers yet.' : 'This member has no peers to show yet.')
    : 'No peers yet. Once a request is accepted, that person will appear here.';

  function refreshPeers() {
    if (memberId) {
      void profilePeers.refetch();
    } else {
      void me.refetch();
      void connections.refetch();
    }
  }

  return (
    <ScreenContainer scroll={false}>
      <Pressable accessibilityRole="button" onPress={() => router.back()} hitSlop={12} style={styles.back}>
        <Text style={styles.link}>Back</Text>
      </Pressable>
      <Text accessibilityRole="header" style={styles.title}>{title}</Text>
      <FlatList
        data={peers}
        keyExtractor={(peer) => peer.id}
        refreshing={refreshing}
        onRefresh={refreshPeers}
        renderItem={({ item }) => {
          const username = item.username?.trim();
          const name = profileDisplayName(item.profile, username);
          const subtitle = item.profile?.headline?.trim() || (username && name !== username ? `@${username}` : '');
          return (
            <Pressable
              accessibilityRole="link"
              accessibilityLabel={name || 'Open peer profile'}
              style={styles.row}
              onPress={() => router.push(item.id === meId ? '/(tabs)/profile' : `/profile/${item.id}`)}
            >
              <Avatar name={name} uri={item.profile?.avatarUrl} size={48} />
              <View style={styles.details}>
                {!!name && <Text style={styles.name}>{name}</Text>}
                {!!subtitle && <Text style={styles.note}>{subtitle}</Text>}
              </View>
            </Pressable>
          );
        }}
        ListEmptyComponent={loading ? (
          <ActivityIndicator color={colors.primary} />
        ) : loadError ? (
          <View style={styles.empty}>
            <Text style={styles.note}>{unavailable ? 'This peer list is unavailable.' : 'Couldn’t load peers.'}</Text>
            {!unavailable && (
              <Pressable accessibilityRole="button" onPress={refreshPeers}>
                <Text style={styles.link}>Try again</Text>
              </Pressable>
            )}
          </View>
        ) : (
          <Text style={[styles.note, styles.empty]}>{emptyMessage}</Text>
        )}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  back: { alignSelf: 'flex-start', paddingVertical: spacing.sm },
  link: { color: colors.primary, fontSize: 16, fontWeight: '700' },
  title: { color: colors.text, fontSize: 30, fontWeight: '800', marginBottom: spacing.md },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, paddingVertical: spacing.md, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#E5E0D6' },
  details: { flex: 1 },
  name: { color: colors.text, fontSize: 17, fontWeight: '700' },
  note: { color: colors.muted, fontSize: 15 },
  empty: { alignItems: 'center', gap: spacing.sm, marginTop: spacing.lg, textAlign: 'center' },
});

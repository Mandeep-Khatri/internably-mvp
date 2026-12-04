import { useQuery } from '@tanstack/react-query';
import { router } from 'expo-router';
import React from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';
import { Avatar, colors, spacing } from '@internably/ui/src';
import { ResourcesApi } from '@/api/resources';
import ScreenContainer from '../shared/ScreenContainer';

type Peer = {
  id: string;
  username?: string | null;
  profile?: {
    firstName?: string | null;
    lastName?: string | null;
    headline?: string | null;
    avatarUrl?: string | null;
  } | null;
};

type Connection = { userAId: string; userBId: string; userA?: Peer; userB?: Peer };

export default function PeersScreen() {
  const me = useQuery<{ id: string }>({ queryKey: ['me'], queryFn: ResourcesApi.usersMe });
  const connections = useQuery<Connection[]>({
    queryKey: ['connections'],
    queryFn: ResourcesApi.connections,
    refetchOnMount: 'always',
  });

  const meId = me.data?.id;
  const peers = new Map<string, Peer>();
  if (meId) {
    for (const connection of connections.data ?? []) {
      const peer: Peer | undefined = connection.userAId === meId ? connection.userB
        : connection.userBId === meId ? connection.userA : undefined;
      if (peer && peer.id !== meId) peers.set(peer.id, peer);
    }
  }

  return (
    <ScreenContainer scroll={false}>
      <Pressable accessibilityRole="button" onPress={() => router.back()} hitSlop={12} style={styles.back}>
        <Text style={styles.link}>Back</Text>
      </Pressable>
      <Text accessibilityRole="header" style={styles.title}>Your peers</Text>
      <FlatList
        data={[...peers.values()]}
        keyExtractor={(peer) => peer.id}
        refreshing={!connections.isPending && connections.isFetching}
        onRefresh={() => { void connections.refetch(); }}
        renderItem={({ item }) => {
          const name = [item.profile?.firstName, item.profile?.lastName].map((part) => part?.trim()).filter(Boolean).join(' ')
            || item.username || 'Internably Member';
          return (
            <Pressable accessibilityRole="link" style={styles.row} onPress={() => router.push(`/profile/${item.id}`)}>
              <Avatar name={name} uri={item.profile?.avatarUrl} size={48} />
              <View style={styles.details}>
                <Text style={styles.name}>{name}</Text>
                <Text style={styles.note}>{item.profile?.headline || (item.username ? `@${item.username}` : 'Student member')}</Text>
              </View>
            </Pressable>
          );
        }}
        ListEmptyComponent={me.isPending || connections.isFetching ? (
          <ActivityIndicator color={colors.primary} />
        ) : !meId || connections.isError ? (
          <View style={styles.empty}>
            <Text style={styles.note}>Couldn’t load your peers.</Text>
            <Pressable accessibilityRole="button" onPress={() => { void me.refetch(); void connections.refetch(); }}>
              <Text style={styles.link}>Try again</Text>
            </Pressable>
          </View>
        ) : (
          <Text style={[styles.note, styles.empty]}>No peers yet. Once a request is accepted, that person will appear here.</Text>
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

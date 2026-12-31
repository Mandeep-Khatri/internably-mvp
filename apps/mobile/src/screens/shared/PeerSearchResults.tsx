import { useMutation, useMutationState, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import React, { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Keyboard, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { Avatar, colors, spacing } from '@internably/ui/src';
import { ResourcesApi, incomingConnectionRequestsKey } from '@/api/resources';
import { profileDisplayName } from '@/lib/profile-fields';

type Connection = { userAId: string; userBId: string };
type IncomingRequest = { id: string; fromUserId: string };
type OutgoingRequest = { toUserId: string };
type ConnectionAction = { peerId: string; requestId?: string };
type Props = {
  term: string;
  topPadding?: number;
  pullToRefresh?: boolean;
  onOpenProfile?: (id: string) => void;
};

const actionKey = ['peer-search-connection'];

export default function PeerSearchResults({ term, topPadding = spacing.md, pullToRefresh, onOpenProfile }: Props) {
  const qc = useQueryClient();
  const [debouncedTerm, setDebouncedTerm] = useState('');
  const [refreshing, setRefreshing] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setDebouncedTerm(term), 300);
    return () => clearTimeout(timer);
  }, [term]);

  const matchesCurrentTerm = term.length >= 2 && debouncedTerm === term;
  const peers = useQuery({
    queryKey: ['users-search', debouncedTerm],
    queryFn: ({ signal }) => ResourcesApi.usersSearch(debouncedTerm, signal),
    enabled: matchesCurrentTerm,
    staleTime: 30_000,
  });
  const viewer = useQuery<{ id: string }>({ queryKey: ['me'], queryFn: ResourcesApi.usersMe });
  const connections = useQuery<Connection[]>({ queryKey: ['connections'], queryFn: ResourcesApi.connections });
  const outgoing = useQuery<OutgoingRequest[]>({
    queryKey: ['connection-requests', 'outgoing'],
    queryFn: ResourcesApi.outgoingConnectionRequests,
  });
  const incoming = useQuery<IncomingRequest[]>({
    queryKey: incomingConnectionRequestsKey,
    queryFn: ResourcesApi.incomingConnectionRequests,
  });

  const { mutate } = useMutation({
    mutationKey: actionKey,
    mutationFn: ({ peerId, requestId }: ConnectionAction) => requestId
      ? ResourcesApi.acceptConnectionRequest(requestId)
      : ResourcesApi.requestConnection(peerId),
    onSuccess: async (_, { requestId }) => {
      const changed: (readonly string[])[] = [['users-search'], ['suggestions'], ['connection-requests', 'outgoing']];
      if (requestId) changed.push(['connections'], incomingConnectionRequestsKey);
      await Promise.all(changed.map((queryKey) => qc.invalidateQueries({ queryKey })));
    },
    onError: (_, { requestId }) => Alert.alert(
      requestId ? 'Unable to accept' : 'Unable to connect',
      'Please check your network and try again.',
    ),
  });
  const pending = useMutationState({
    filters: { mutationKey: actionKey, status: 'pending' },
    select: ({ state }) => state.variables as ConnectionAction,
  });

  const viewerId = viewer.data?.id;
  const result = matchesCurrentTerm ? (peers.data ?? []).filter(({ id }) => id !== viewerId) : [];
  const connected = new Set((connections.data ?? []).map(({ userAId, userBId }) => userAId === viewerId ? userBId : userAId));
  const requested = new Set((outgoing.data ?? []).map(({ toUserId }) => toUserId));
  const incomingByPeer = new Map((incoming.data ?? []).map((request) => [request.fromUserId, request.id]));
  const pendingByPeer = new Map(pending.map((action) => [action.peerId, action]));
  const canConnect = Boolean(viewerId && connections.data && outgoing.data && incoming.data);

  async function refresh() {
    if (refreshing || !matchesCurrentTerm) return;
    setRefreshing(true);
    try {
      await Promise.all(
        [peers, viewer, connections, outgoing, incoming].map((query) => query.refetch({ cancelRefetch: false })),
      );
    } finally {
      setRefreshing(false);
    }
  }

  return (
    <FlatList
      data={result}
      keyExtractor={({ id }) => id}
      keyboardShouldPersistTaps="handled"
      keyboardDismissMode="on-drag"
      contentContainerStyle={[styles.list, { paddingTop: topPadding }]}
      refreshControl={pullToRefresh && matchesCurrentTerm ? (
        <RefreshControl refreshing={refreshing} onRefresh={refresh} tintColor={colors.primary} colors={[colors.primary]} />
      ) : undefined}
      ListHeaderComponent={<Text accessibilityRole="header" style={styles.title}>Search peers</Text>}
      ListEmptyComponent={
        term.length < 2 ? (
          <Text style={styles.empty}>Type at least 2 characters to search.</Text>
        ) : !matchesCurrentTerm || peers.isFetching ? (
          <ActivityIndicator accessibilityLabel="Searching peers" color={colors.primary} style={styles.loading} />
        ) : (
          <Text style={styles.empty}>{peers.isError ? 'Unable to search peers. Please try again.' : 'No matching peers found.'}</Text>
        )
      }
      renderItem={({ item }) => {
        const name = profileDisplayName(item.profile, item.username) || 'Internably Member';
        const details = item.profile?.headline?.trim() || item.profile?.major?.trim();
        const meta = [item.username ? `@${item.username}` : '', details].filter(Boolean).join(' · ');
        const affiliation = [item.profile?.school?.name, item.profile?.company?.name].filter(Boolean).join(' · ');
        const isConnected = connected.has(item.id);
        const isRequested = requested.has(item.id);
        const incomingRequestId = incomingByPeer.get(item.id);
        const action = pendingByPeer.get(item.id);
        const label = isConnected ? 'Connected' : isRequested ? 'Requested'
          : action ? (action.requestId ? 'Accepting…' : 'Sending…') : incomingRequestId ? 'Accept' : 'Connect';
        const disabled = !canConnect || isConnected || isRequested || !!action;

        return (
          <View style={styles.row}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`View ${name}’s profile`}
              style={styles.identity}
              onPress={() => {
                Keyboard.dismiss();
                if (onOpenProfile) onOpenProfile(item.id);
                else router.push(`/profile/${item.id}`);
              }}
            >
              <Avatar name={name} uri={item.profile?.avatarUrl} size={52} />
              <View style={styles.copy}>
                <Text numberOfLines={1} style={styles.name}>{name}</Text>
                {!!meta && <Text numberOfLines={2} style={styles.detail}>{meta}</Text>}
                {(affiliation || !meta) && (
                  <Text numberOfLines={2} style={styles.detail}>{affiliation || 'Student member'}</Text>
                )}
              </View>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled, busy: !!action }}
              accessibilityLabel={`${label} · ${name}`}
              disabled={disabled}
              onPress={() => mutate({ peerId: item.id, requestId: incomingRequestId })}
              style={[styles.button, (isConnected || isRequested) && styles.success, disabled && styles.disabled]}
            >
              <Text style={[styles.buttonText, (isConnected || isRequested) && styles.successText]}>{label}</Text>
            </Pressable>
          </View>
        );
      }}
    />
  );
}

const styles = StyleSheet.create({
  list: {
    paddingHorizontal: spacing.md,
    paddingBottom: 120,
  },
  title: {
    color: colors.text,
    fontSize: 21,
    lineHeight: 28,
    fontWeight: '800',
    marginBottom: spacing.sm,
  },
  row: {
    minHeight: 78,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: '#E6E0D5',
  },
  identity: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  copy: { flex: 1 },
  name: { color: colors.text, fontSize: 17, lineHeight: 22, fontWeight: '700' },
  detail: { color: colors.muted, fontSize: 14, lineHeight: 19, marginTop: 2 },
  button: {
    minWidth: 86,
    minHeight: 38,
    maxWidth: '44%',
    borderRadius: 19,
    borderWidth: 1,
    borderColor: '#2B7BC6',
    alignItems: 'center',
    justifyContent: 'center',
    paddingHorizontal: spacing.sm,
  },
  success: { backgroundColor: colors.primary, borderColor: colors.primary },
  disabled: { opacity: 0.72 },
  buttonText: { color: '#2B7BC6', fontSize: 14, fontWeight: '700', textAlign: 'center' },
  successText: { color: '#FFFFFF' },
  empty: { color: colors.muted, fontSize: 16, lineHeight: 22, textAlign: 'center', paddingTop: 36 },
  loading: { marginTop: 36 },
});

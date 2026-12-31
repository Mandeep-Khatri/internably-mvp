import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, SectionList, StyleSheet, Text, View } from 'react-native';
import { Avatar, ConnectionCard, colors, spacing, typography } from '@internably/ui/src';
import { ResourcesApi, incomingConnectionRequestsKey } from '@/api/resources';
import ScreenContainer from '../shared/ScreenContainer';
import PeerSearchField from '../shared/PeerSearchField';
import PeerSearchResults from '../shared/PeerSearchResults';

type SuggestedUser = {
  id: string;
  username?: string | null;
  profile?: {
    firstName?: string | null;
    lastName?: string | null;
    headline?: string | null;
    major?: string | null;
    school?: { name?: string | null } | null;
    company?: { name?: string | null } | null;
    avatarUrl?: string | null;
  };
};

type Group = {
  id: string;
  name: string;
  type?: string;
  description?: string;
  _count?: { members?: number };
};

type Connection = {
  id: string;
  userAId: string;
  userBId: string;
};

type ConnectionRequest = {
  id: string;
  fromUserId: string;
  toUserId: string;
  fromUser?: SuggestedUser;
  toUser?: SuggestedUser;
};

type RequestSection = {
  direction: 'incoming' | 'outgoing';
  title: string;
};

function userName(user: SuggestedUser) {
  const first = user.profile?.firstName?.trim() ?? '';
  const last = user.profile?.lastName?.trim() ?? '';
  return `${first} ${last}`.trim() || user.username?.trim() || 'Internably Member';
}

function userHeadline(user: SuggestedUser) {
  const school = user.profile?.school?.name;
  const major = user.profile?.major;
  const headline = user.profile?.headline;
  return headline || [major, school].filter(Boolean).join(' · ') || 'Student member';
}

export default function GrowScreen() {
  const { section } = useLocalSearchParams<{ section?: string }>();
  const [tab, setTab] = useState<'grow' | 'requests'>('grow');
  const [query, setQuery] = useState('');
  const [refreshing, setRefreshing] = useState({ grow: false, requests: false });
  const qc = useQueryClient();
  const trimmedQuery = query.trim();
  const searching = trimmedQuery.length > 0;

  useEffect(() => {
    if (section === 'requests') {
      setTab('requests');
      setQuery('');
      router.setParams({ section: '' });
    }
  }, [section]);

  const meQuery = useQuery<{ id: string }>({
    queryKey: ['me'],
    queryFn: ResourcesApi.usersMe,
  });
  const meId = meQuery.data?.id;

  const suggestionsQuery = useQuery<SuggestedUser[]>({
    queryKey: ['suggestions'],
    queryFn: ResourcesApi.usersSuggestions,
  });

  const connectionsQuery = useQuery<Connection[]>({
    queryKey: ['connections'],
    queryFn: ResourcesApi.connections,
  });

  const groupsQuery = useQuery<Group[]>({
    queryKey: ['groups'],
    queryFn: ResourcesApi.groups,
  });

  const outgoingQuery = useQuery<ConnectionRequest[]>({
    queryKey: ['connection-requests', 'outgoing'],
    queryFn: ResourcesApi.outgoingConnectionRequests,
  });

  const incomingQuery = useQuery<ConnectionRequest[]>({
    queryKey: incomingConnectionRequestsKey,
    queryFn: ResourcesApi.incomingConnectionRequests,
  });

  const refreshIncoming = incomingQuery.refetch;
  const refreshOutgoing = outgoingQuery.refetch;
  useFocusEffect(useCallback(() => {
    if (tab === 'requests') {
      void refreshIncoming({ cancelRefetch: false });
      void refreshOutgoing({ cancelRefetch: false });
    }
  }, [tab, refreshIncoming, refreshOutgoing]));

  const connectMutation = useMutation({
    mutationFn: ResourcesApi.requestConnection,
    onMutate: async (userId) => {
      await qc.cancelQueries({ queryKey: ['connection-requests', 'outgoing'] });
      const previous = qc.getQueryData<ConnectionRequest[]>(['connection-requests', 'outgoing']);
      const toUser = suggestionsQuery.data?.find((user) => user.id === userId);
      qc.setQueryData<ConnectionRequest[]>(['connection-requests', 'outgoing'], (current = []) => [
        ...current,
        {
          id: `pending-${userId}`,
          fromUserId: '',
          toUserId: userId,
          toUser,
        },
      ]);
      return { previous };
    },
    onError: (_error, _userId, context) => {
      qc.setQueryData(['connection-requests', 'outgoing'], context?.previous ?? []);
      Alert.alert('Unable to connect', 'Please check your network and try again.');
    },
    onSettled: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['suggestions'] }),
        qc.invalidateQueries({ queryKey: ['users-search'] }),
        qc.invalidateQueries({ queryKey: ['connection-requests', 'outgoing'] }),
      ]);
    },
  });

  const respondMutation = useMutation({
    mutationFn: ({ requestId, action }: { requestId: string; action: 'accept' | 'decline' }) =>
      action === 'accept'
        ? ResourcesApi.acceptConnectionRequest(requestId)
        : ResourcesApi.declineConnectionRequest(requestId),
    onMutate: async ({ requestId }) => {
      await qc.cancelQueries({ queryKey: incomingConnectionRequestsKey });
      const previous = qc.getQueryData<ConnectionRequest[]>(incomingConnectionRequestsKey);
      qc.setQueryData<ConnectionRequest[]>(incomingConnectionRequestsKey, (current = []) =>
        current.filter((request) => request.id !== requestId),
      );
      return { previous };
    },
    onError: (_error, _variables, context) => {
      qc.setQueryData(incomingConnectionRequestsKey, context?.previous ?? []);
      Alert.alert('Unable to update request', 'Please check your network and try again.');
    },
    onSettled: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: incomingConnectionRequestsKey }),
        qc.invalidateQueries({ queryKey: ['connections'] }),
        qc.invalidateQueries({ queryKey: ['suggestions'] }),
        qc.invalidateQueries({ queryKey: ['users-search'] }),
      ]);
    },
  });

  const withdrawMutation = useMutation({
    mutationFn: ResourcesApi.withdrawConnectionRequest,
    onSuccess: async (_result, requestId) => {
      const key = ['connection-requests', 'outgoing'];
      await qc.cancelQueries({ queryKey: key });
      qc.setQueryData<ConnectionRequest[]>(key, (current) => current?.filter((request) => request.id !== requestId));
    },
    onError: (error) => {
      if (isAxiosError(error) && error.response?.data?.message === 'Pending request not found') {
        Alert.alert('Request no longer pending', 'Your requests will refresh.');
      } else {
        Alert.alert('Couldn’t withdraw the request', 'Please try again.');
      }
    },
    onSettled: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['connection-requests', 'outgoing'] }),
        qc.invalidateQueries({ queryKey: ['connections'] }),
        qc.invalidateQueries({ queryKey: ['suggestions'] }),
        qc.invalidateQueries({ queryKey: ['users-search'] }),
      ]);
    },
  });

  const outgoing = outgoingQuery.data ?? [];
  const incoming = incomingQuery.data ?? [];
  const pendingCount = incoming.length;
  const outgoingUserIds = useMemo(() => new Set(outgoing.map((request) => request.toUserId)), [outgoing]);
  const incomingByUserId = useMemo(
    () => new Map<string, ConnectionRequest>(
      incoming.map((request) => [request.fromUserId, request] as const),
    ),
    [incoming],
  );
  const connectedUserIds = useMemo(() => {
    const ids = new Set<string>();
    if (!meId) return ids;
    for (const connection of connectionsQuery.data ?? []) {
      if (connection.userAId === meId) ids.add(connection.userBId);
      if (connection.userBId === meId) ids.add(connection.userAId);
    }
    return ids;
  }, [connectionsQuery.data, meId]);
  const visibleUsers = meId
    ? (suggestionsQuery.data ?? []).filter(({ id }) => id !== meId && !outgoingUserIds.has(id))
    : [];

  async function refreshNetwork() {
    if (refreshing[tab]) return;
    setRefreshing((current) => ({ ...current, [tab]: true }));
    try {
      const queries = tab === 'grow'
        ? [meQuery, connectionsQuery, outgoingQuery, incomingQuery, suggestionsQuery]
        : [incomingQuery, outgoingQuery, groupsQuery];
      await Promise.all(queries.map(({ refetch }) => refetch({ cancelRefetch: false })));
    } finally {
      setRefreshing((current) => ({ ...current, [tab]: false }));
    }
  }

  const refreshControl = (
    <RefreshControl refreshing={refreshing[tab]} onRefresh={refreshNetwork} tintColor={colors.primary} colors={[colors.primary]} />
  );

  return (
    <ScreenContainer noPadding scroll={false}>
      <View style={styles.headerRow}>
        <PeerSearchField value={query} onChangeText={setQuery} />
        <View style={styles.logoWrap}>
          <Text style={styles.brandText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.9}>
            <Text style={styles.brandIntern}>Intern</Text>
            <Text style={styles.brandAbly}>ably</Text>
          </Text>
        </View>
      </View>

      {!searching && (
        <View style={styles.segmented}>
          <Pressable accessibilityRole="tab" accessibilityState={{ selected: tab === 'grow' }}
            onPress={() => setTab('grow')} style={[styles.segmentItem, tab === 'grow' && styles.segmentItemActive]}>
            <Text style={[styles.segmentText, tab === 'grow' && styles.segmentTextActive]}>Grow</Text>
          </Pressable>
          <Pressable accessibilityRole="tab" accessibilityState={{ selected: tab === 'requests' }}
            accessibilityLabel={pendingCount ? `Requests, ${pendingCount} pending connection request${pendingCount === 1 ? '' : 's'}` : 'Requests'}
            onPress={() => setTab('requests')} style={[styles.segmentItem, tab === 'requests' && styles.segmentItemActive]}>
            <View style={styles.requestsTabLabel}>
              <Text style={[styles.segmentText, tab === 'requests' && styles.segmentTextActive]}>Requests</Text>
              {pendingCount > 0 && (
                <View style={styles.requestsTabBadge} accessible={false}>
                  <Text style={styles.requestsTabBadgeText}>{pendingCount}</Text>
                </View>
              )}
            </View>
          </Pressable>
        </View>
      )}

      {searching ? (
        <PeerSearchResults term={trimmedQuery} pullToRefresh />
      ) : tab === 'grow' ? (
        <FlatList
          key="grow-list"
          data={visibleUsers}
          numColumns={2}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.gridContent}
          columnWrapperStyle={styles.column}
          alwaysBounceVertical
          refreshControl={refreshControl}
          renderItem={({ item }) => {
            const connected = connectedUserIds.has(item.id);
            const incomingRequest = incomingByUserId.get(item.id);
            const sending = connectMutation.isPending && connectMutation.variables === item.id;
            const accepting =
              respondMutation.isPending && respondMutation.variables?.requestId === incomingRequest?.id;
            const connectDisabled = !meId || item.id === meId || connected || sending || accepting;
            const connectLabel = connected
              ? 'Connected'
              : accepting
                ? 'Accepting…'
                : incomingRequest
                  ? 'Accept'
                  : sending
                    ? 'Sending…'
                    : 'Connect';

            return (
              <View style={styles.cardCol}>
                <ConnectionCard
                  name={userName(item)}
                  headline={userHeadline(item)}
                  mutualText="Student member"
                  avatarUrl={item.profile?.avatarUrl ?? null}
                  onConnect={() => {
                    if (connectDisabled) return;
                    if (incomingRequest) {
                      respondMutation.mutate({ requestId: incomingRequest.id, action: 'accept' });
                      return;
                    }
                    connectMutation.mutate(item.id);
                  }}
                  connectLabel={connectLabel}
                  connectDisabled={connectDisabled}
                  connectVariant={connected ? 'success' : 'default'}
                  onPress={() => router.push(`/profile/${item.id}`)}
                />
              </View>
            );
          }}
          ListHeaderComponent={<Text style={styles.sectionTitle}>People you may know from your student network</Text>}
          ListEmptyComponent={
            meQuery.isPending ? (
              <ActivityIndicator color={colors.primary} />
            ) : !meId ? (
              <Text style={styles.emptyText}>Unable to load your profile. Please try again.</Text>
            ) : suggestionsQuery.isLoading ? (
              <ActivityIndicator color={colors.primary} />
            ) : (
              <Text style={styles.emptyText}>No new people to suggest right now.</Text>
            )
          }
        />
      ) : (
        <SectionList<ConnectionRequest, RequestSection>
          key="requests-list"
          sections={[
            { key: 'received', direction: 'incoming', title: 'Received', data: incoming },
            { key: 'sent', direction: 'outgoing', title: 'Sent', data: outgoing },
          ]}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.requestsContent}
          alwaysBounceVertical
          stickySectionHeadersEnabled={false}
          refreshControl={refreshControl}
          ListHeaderComponent={<Text accessibilityRole="header" style={styles.sectionTitle}>Connection requests</Text>}
          renderSectionHeader={({ section }) => (
            <Text accessibilityRole="header" style={styles.requestSectionTitle}>{section.title}</Text>
          )}
          renderSectionFooter={({ section }) => {
            if (section.data.length) return <View style={styles.requestSectionGap} />;
            const received = section.direction === 'incoming';
            const requests = received ? incomingQuery : outgoingQuery;
            if (requests.isPending) return <ActivityIndicator color={colors.primary} style={styles.requestSectionGap} />;
            if (requests.isError) {
              return (
                <Pressable accessibilityRole="button" onPress={() => { void requests.refetch(); }}>
                  <Text style={[styles.emptyText, styles.retryText]}>Couldn’t load {received ? 'received' : 'sent'} requests. Try again.</Text>
                </Pressable>
              );
            }
            return (
              <Text style={styles.emptyText}>
                {received ? 'No new connection requests.' : 'No pending requests you’ve sent.'}
              </Text>
            );
          }}
          renderItem={({ item, section }) => {
            const received = section.direction === 'incoming';
            const personId = received ? item.fromUserId : item.toUserId;
            const person = (received ? item.fromUser : item.toUser) ?? { id: personId };
            const name = userName(person);
            const responding = respondMutation.isPending && respondMutation.variables?.requestId === item.id;
            const withdrawing = withdrawMutation.isPending && withdrawMutation.variables === item.id;
            const stillSending = item.id.startsWith('pending-');
            return (
              <View style={styles.requestCard}>
                <View style={styles.requestRow}>
                  <Pressable accessibilityRole="link" accessibilityLabel={`Open ${name}’s profile`}
                    style={styles.requestPerson} onPress={() => router.push({ pathname: '/profile/[id]', params: { id: personId } })}>
                    <Avatar name={name} uri={person.profile?.avatarUrl} size={received ? 58 : 44} />
                    <View style={styles.requestCopy}>
                      <Text numberOfLines={1} style={styles.requestName}>{name}</Text>
                      <Text numberOfLines={2} style={styles.requestHeadline}>{userHeadline(person)}</Text>
                    </View>
                  </Pressable>
                  {!received && (
                    stillSending ? <Text style={styles.requestedText}>Sending…</Text> : (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`Withdraw request to ${name}`}
                        accessibilityState={{ busy: withdrawing, disabled: withdrawMutation.isPending }}
                        disabled={withdrawMutation.isPending}
                        onPress={() => withdrawMutation.mutate(item.id)}
                        style={[styles.withdrawBtn, withdrawMutation.isPending && styles.disabledBtn]}
                      >
                        <Text style={styles.requestedText}>{withdrawing ? 'Withdrawing…' : 'Withdraw'}</Text>
                      </Pressable>
                    )
                  )}
                </View>
                {received && (
                  <View style={styles.requestActions}>
                    <Pressable
                      accessibilityRole="button"
                      disabled={responding}
                      onPress={() => respondMutation.mutate({ requestId: item.id, action: 'accept' })}
                      style={[styles.acceptBtn, responding && styles.disabledBtn]}
                    >
                      <Text style={styles.acceptText}>Accept</Text>
                    </Pressable>
                    <Pressable
                      accessibilityRole="button"
                      disabled={responding}
                      onPress={() => respondMutation.mutate({ requestId: item.id, action: 'decline' })}
                      style={[styles.denyBtn, responding && styles.disabledBtn]}
                    >
                      <Text style={styles.denyText}>Deny</Text>
                    </Pressable>
                  </View>
                )}
              </View>
            );
          }}
          ListFooterComponent={groupsQuery.data?.length ? (
            <View style={styles.communitiesSection}>
              <Text style={styles.sectionTitle}>Communities to catch up with</Text>
              {groupsQuery.data.map((group) => (
                <Pressable key={group.id} style={styles.groupCard} onPress={() => router.push(`/groups/${group.id}`)}>
                  <Text style={styles.groupName}>{group.name}</Text>
                  <Text style={styles.groupMeta}>{group.type ?? 'Group'} · {group._count?.members ?? 0} members</Text>
                  {!!group.description && <Text numberOfLines={2} style={styles.groupDesc}>{group.description}</Text>}
                </Pressable>
              ))}
            </View>
          ) : null}
        />
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  headerRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    paddingHorizontal: spacing.md,
    paddingTop: spacing.sm,
    paddingBottom: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: '#E4DFD4',
    backgroundColor: colors.background,
  },
  logoWrap: {
    width: 136,
    alignItems: 'center',
    justifyContent: 'center',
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
  segmented: {
    flexDirection: 'row',
    backgroundColor: '#FFFFFF',
    borderBottomWidth: 1,
    borderBottomColor: '#E6E1D7',
  },
  segmentItem: {
    flex: 1,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    borderBottomWidth: 3,
    borderBottomColor: 'transparent',
  },
  segmentItemActive: {
    borderBottomColor: colors.primary,
  },
  segmentText: {
    color: '#3D3943',
    ...typography.subtitle,
    fontWeight: '600',
  },
  segmentTextActive: {
    color: colors.primary,
  },
  requestsTabLabel: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  requestsTabBadge: {
    minWidth: 18, minHeight: 18, paddingHorizontal: 5, borderRadius: 999,
    backgroundColor: colors.notification, alignItems: 'center', justifyContent: 'center',
  },
  requestsTabBadgeText: { color: colors.surface, fontSize: 11, fontWeight: '700' },
  sectionTitle: {
    color: '#151515',
    ...typography.sectionHeader,
    marginBottom: spacing.md,
  },
  gridContent: {
    padding: spacing.md,
    paddingBottom: 110,
  },
  column: {
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
  cardCol: {
    flex: 1,
  },
  requestsContent: {
    padding: spacing.md,
    paddingBottom: 110,
  },
  requestSectionTitle: {
    ...typography.subtitle,
    color: colors.text,
    fontWeight: '600',
    marginBottom: spacing.sm,
  },
  requestSectionGap: { marginBottom: spacing.md },
  requestCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E0D6',
    borderRadius: 16,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  requestRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  requestPerson: {
    flex: 1,
    minWidth: 0,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
  },
  requestCopy: {
    flex: 1,
    minWidth: 0,
  },
  requestName: {
    color: colors.text,
    ...typography.subtitle,
    fontWeight: '600',
  },
  requestHeadline: {
    color: '#6B655F',
    ...typography.secondary,
    marginTop: 2,
  },
  requestedText: {
    ...typography.secondary,
    color: colors.primary,
    fontWeight: '600',
  },
  withdrawBtn: {
    minHeight: 44,
    justifyContent: 'center',
    alignItems: 'center',
    paddingHorizontal: spacing.xs,
  },
  requestActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  acceptBtn: {
    flex: 1,
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    backgroundColor: colors.primary,
  },
  acceptText: {
    color: '#FFFFFF',
    ...typography.button,
  },
  denyBtn: {
    flex: 1,
    minHeight: 42,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 999,
    borderWidth: 1,
    borderColor: '#9B2C2C',
  },
  denyText: {
    color: '#9B2C2C',
    ...typography.button,
  },
  disabledBtn: {
    opacity: 0.55,
  },
  emptyText: {
    color: colors.muted,
    ...typography.body,
    marginBottom: spacing.lg,
  },
  retryText: { color: colors.primary },
  communitiesSection: {
    marginTop: spacing.lg,
  },
  groupCard: {
    backgroundColor: '#FFFFFF',
    borderWidth: 1,
    borderColor: '#E5E0D6',
    borderRadius: 16,
    padding: spacing.md,
    marginBottom: spacing.sm,
  },
  groupName: {
    color: colors.text,
    ...typography.subtitle,
    fontWeight: '600',
  },
  groupMeta: {
    marginTop: 3,
    color: '#6B655F',
    ...typography.secondary,
    fontWeight: '500',
  },
  groupDesc: {
    marginTop: 6,
    color: '#58524D',
    ...typography.secondary,
  },
});

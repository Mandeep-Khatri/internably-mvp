import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import React from 'react';
import { Alert, FlatList, Modal, Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, radius, spacing, typography } from '@internably/ui/src';
import { memberReportStatusKey, ResourcesApi } from '@/api/resources';
import { profileDisplayName } from '@/lib/profile-fields';
import ProfileContent, { profileColors, type DisplayProfile } from './ProfileContent';
import ScreenContainer from '../shared/ScreenContainer';
import { InternablyHeaderWordmark } from '../shared/InternablyLogo';
import PeerSearchField from '../shared/PeerSearchField';
import PeerSearchResults from '../shared/PeerSearchResults';
import ReportModal from '../shared/ReportModal';

type UserProfileResponse = {
  id: string;
  username?: string | null;
  connectionsCount?: number;
  mutualConnectionsCount?: number;
  peerListsEnabled?: boolean;
  createdAt?: string | null;
  profile?: (DisplayProfile & { createdAt?: string | null }) | null;
};

type OutgoingConnectionRequest = {
  id: string;
  fromUserId: string;
  toUserId: string;
  toUser?: UserProfileResponse;
};

type ConnectionEdge = {
  userAId?: string;
  userBId?: string;
  userA?: { id: string } | null;
  userB?: { id: string } | null;
};

function connectionIncludes(edge: ConnectionEdge, memberId: string) {
  return edge.userAId === memberId || edge.userBId === memberId || edge.userA?.id === memberId || edge.userB?.id === memberId;
}

function ProfileMessageButton({ onPress }: { onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Message this member"
      onPress={onPress}
      style={styles.iconButton}
    >
      <Feather name="message-circle" size={22} color="#111111" />
    </Pressable>
  );
}

export default function UserProfileScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const userId = String(id);
  const [search, setSearch] = React.useState('');
  const trimmedSearch = search.trim();
  const [menuOpen, setMenuOpen] = React.useState(false);
  const [blockVisible, setBlockVisible] = React.useState(false);
  const [reportVisible, setReportVisible] = React.useState(false);
  const [blockReason, setBlockReason] = React.useState('');
  const qc = useQueryClient();

  const userQuery = useQuery<UserProfileResponse>({
    queryKey: ['user', userId],
    queryFn: () => ResourcesApi.userById(userId),
    enabled: Boolean(userId),
  });
  const meQuery = useQuery<{ id: string }>({
    queryKey: ['me'],
    queryFn: ResourcesApi.usersMe,
  });
  const viewerId = meQuery.data?.id;
  const canReportMember = Boolean(viewerId && viewerId !== userId);
  const reportStatus = useQuery({
    queryKey: memberReportStatusKey(viewerId, userId),
    queryFn: ({ signal }) => ResourcesApi.memberReportStatus(userId, signal),
    enabled: canReportMember && userQuery.isSuccess && menuOpen,
    staleTime: 0,
    retry: false,
  });
  const memberReported = reportStatus.data?.reported === true;
  const connectionsQuery = useQuery<ConnectionEdge[]>({
    queryKey: ['connections'],
    queryFn: ResourcesApi.connections,
  });
  const outgoingQuery = useQuery<OutgoingConnectionRequest[]>({
    queryKey: ['connection-requests', 'outgoing'],
    queryFn: ResourcesApi.outgoingConnectionRequests,
  });

  const connectMutation = useMutation({
    mutationFn: async () => ResourcesApi.requestConnection(userId),
    onMutate: async () => {
      await qc.cancelQueries({ queryKey: ['connection-requests', 'outgoing'] });
      const previous = qc.getQueryData<OutgoingConnectionRequest[]>(['connection-requests', 'outgoing']);
      qc.setQueryData<OutgoingConnectionRequest[]>(['connection-requests', 'outgoing'], (current = []) => [
        ...current,
        {
          id: `pending-${userId}`,
          fromUserId: '',
          toUserId: userId,
          toUser: userQuery.data,
        },
      ]);
      return { previous };
    },
    onError: (error: unknown, _variables, context) => {
      qc.setQueryData(['connection-requests', 'outgoing'], context?.previous ?? []);
      const maybeAxiosError = error as { response?: { data?: { message?: string | string[] } }; message?: string };
      const message = maybeAxiosError.response?.data?.message ?? maybeAxiosError.message;
      const text = Array.isArray(message) ? message.join(', ') : message ?? 'Please try again.';
      Alert.alert('Unable to connect', text);
    },
    onSettled: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['connection-requests', 'outgoing'] }),
        qc.invalidateQueries({ queryKey: ['suggestions'] }),
      ]);
    },
  });
  const removeMutation = useMutation({
    mutationFn: ResourcesApi.removeConnection,
    onSuccess: async (_, removedPeerId) => {
      await qc.cancelQueries({ queryKey: ['connections'] });
      qc.setQueryData<ConnectionEdge[]>(['connections'], (edges) =>
        edges?.filter((edge) => !connectionIncludes(edge, removedPeerId)),
      );
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['connections'] }),
        qc.invalidateQueries({ queryKey: ['user', removedPeerId] }),
        qc.invalidateQueries({ queryKey: ['profile-peers'] }),
      ]);
      Alert.alert('Removed', 'Peer removed from your network.');
    },
    onError: (error: unknown) => {
      const maybeAxiosError = error as { response?: { data?: { message?: string | string[] } }; message?: string };
      const message = maybeAxiosError.response?.data?.message ?? maybeAxiosError.message;
      const text = Array.isArray(message) ? message.join(', ') : message ?? 'Please try again.';
      Alert.alert('Unable to remove', text);
    },
  });
  const blockMutation = useMutation({
    mutationFn: async () => ResourcesApi.blockUser(userId, blockReason.trim()),
    onSuccess: async () => {
      setBlockVisible(false);
      setBlockReason('');
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['connections'] }),
        qc.invalidateQueries({ queryKey: ['user', userId] }),
        qc.invalidateQueries({ queryKey: ['profile-peers'] }),
        qc.invalidateQueries({ queryKey: ['users-search'] }),
      ]);
      Alert.alert('Blocked', 'This user has been blocked.');
    },
    onError: (error: unknown) => {
      const maybeAxiosError = error as { response?: { data?: { message?: string | string[] } }; message?: string };
      const message = maybeAxiosError.response?.data?.message ?? maybeAxiosError.message;
      const text = Array.isArray(message) ? message.join(', ') : message ?? 'Please try again.';
      Alert.alert('Unable to block', text);
    },
  });
  const profile = userQuery.data?.profile;
  const name = profileDisplayName(profile, userQuery.data?.username);
  const isConnected = Boolean(connectionsQuery.data?.some((edge) => connectionIncludes(edge, userId)));
  const canRemovePeer = isConnected && Boolean(meQuery.data?.id && meQuery.data.id !== userId);
  const isRequested = (outgoingQuery.data ?? []).some((request) => request.toUserId === userId);
  const connectDisabled = isConnected || isRequested || connectMutation.isPending;
  const peersCount = userQuery.data?.connectionsCount;
  const mutualPeers = userQuery.data?.mutualConnectionsCount;
  const peerListsEnabled = !userQuery.isError && userQuery.data?.peerListsEnabled === true;
  const canOpenPeers = peerListsEnabled && (isConnected || meQuery.data?.id === userId);
  const canMessage = Boolean(userQuery.isSuccess && meQuery.data?.id && meQuery.data.id !== userId);

  function openPeerList(mutual: boolean) {
    router.push({ pathname: '/profile/peers', params: { memberId: userId, mutual: String(mutual) } });
  }

  function openPrivateChat() {
    router.navigate({ pathname: '/messages/new', params: { recipientId: userId } });
  }

  return (
    <ScreenContainer noPadding scroll={false}>
      <View style={styles.topNav}>
        <Pressable onPress={() => router.back()} style={styles.iconButton}>
          <Feather name="arrow-left" size={22} color="#111111" />
        </Pressable>
        <PeerSearchField value={search} onChangeText={setSearch} compact />
        <View style={styles.brandWrap}>
          <InternablyHeaderWordmark minimumFontScale={0.65} />
        </View>

        <View style={styles.actions}>
          {canMessage && <ProfileMessageButton onPress={openPrivateChat} />}
          <Pressable onPress={() => setMenuOpen((prev) => !prev)} style={styles.iconButton}>
            <Feather name="more-vertical" size={22} color="#111111" />
          </Pressable>
        </View>
      </View>

      {menuOpen && (
        <Pressable style={styles.menuBackdrop} onPress={() => setMenuOpen(false)}>
          <View style={styles.menu}>
            <Pressable
              onPress={async () => {
                setMenuOpen(false);
                await Share.share({
                  message: `Check out this Internably profile: https://internably.com/users/${userId}`,
                });
              }}
              style={styles.menuItem}
            >
              <Text style={styles.menuText}>Share profile</Text>
            </Pressable>
            {canRemovePeer && (
              <Pressable
                disabled={removeMutation.isPending}
                onPress={() => {
                  setMenuOpen(false);
                  removeMutation.mutate(userId);
                }}
                style={styles.menuItem}
              >
                <Text style={styles.menuText}>Remove peer</Text>
              </Pressable>
            )}
            <Pressable
              onPress={() => {
                setMenuOpen(false);
                setBlockVisible(true);
              }}
              style={styles.menuItem}
            >
              <Text style={styles.menuText}>Block</Text>
            </Pressable>
            {canReportMember && (
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: memberReported }}
                disabled={memberReported}
                onPress={() => {
                  setMenuOpen(false);
                  setReportVisible(true);
                }}
                style={styles.menuItem}
              >
                <Text style={[styles.reportMenuText, memberReported && styles.reportedMenuText]}>
                  {memberReported ? 'Reported' : 'Report member'}
                </Text>
              </Pressable>
            )}
          </View>
        </Pressable>
      )}

      {trimmedSearch ? (
        <PeerSearchResults term={trimmedSearch} onOpenProfile={(id) => {
          if (id === userId) setSearch('');
          else router.push(`/profile/${id}`);
        }} />
      ) : (
        <FlatList
          data={[]}
          renderItem={() => null}
          keyExtractor={(_, i) => `${i}`}
          contentContainerStyle={styles.content}
          ListHeaderComponent={
            <ProfileContent
              profile={profile}
              username={userQuery.data?.username}
              joinedAt={userQuery.data?.createdAt ?? profile?.createdAt}
              nameAction={canMessage && <ProfileMessageButton onPress={openPrivateChat} />}
              peers={(peersCount != null || mutualPeers != null) && (
                <View style={styles.statsRow}>
                  {peersCount != null && (
                    <Pressable
                      accessibilityRole="link"
                      accessibilityHint="Opens this member’s peers"
                      disabled={!canOpenPeers}
                      hitSlop={6}
                      onPress={() => openPeerList(false)}
                      style={[styles.statsLink, styles.peersPill]}
                    >
                      <Feather name="users" size={17} color="#1F4A97" />
                      <Text style={[styles.statsText, styles.peersText]}>
                        {peersCount} {peersCount === 1 ? 'peer' : 'peers'}
                      </Text>
                    </Pressable>
                  )}
                  {mutualPeers != null && (
                    <Pressable
                      accessibilityRole="link"
                      accessibilityHint="Opens the peers you share with this member"
                      disabled={!peerListsEnabled}
                      hitSlop={6}
                      onPress={() => openPeerList(true)}
                      style={[styles.statsLink, styles.mutualPeersPill]}
                    >
                      <Feather name="users" size={17} color={profileColors.green} />
                      <Text style={[styles.statsText, styles.mutualPeersText]}>{mutualPeers} mutual</Text>
                    </Pressable>
                  )}
                </View>
              )}
              actions={userQuery.data && meQuery.data?.id !== userId && (
                <Pressable
                  accessibilityRole="button"
                  accessibilityState={{ disabled: connectDisabled, busy: connectMutation.isPending }}
                  onPress={() => connectMutation.mutate()}
                  disabled={connectDisabled}
                  style={[styles.connectBtn, isConnected && styles.connectBtnDisabled]}
                >
                  <Feather
                    name={isConnected ? 'check' : isRequested ? 'clock' : 'user-plus'}
                    size={18}
                    color={isConnected ? profileColors.muted : colors.surface}
                  />
                  <Text style={[styles.connectText, isConnected && styles.connectTextDisabled]}>
                    {isConnected ? 'Connected' : isRequested ? 'Requested' : 'Connect'}
                  </Text>
                </Pressable>
              )}
            />
          }
        />
      )}

      <Modal transparent visible={blockVisible} animationType="fade">
        <Pressable style={styles.blockBackdrop} onPress={() => setBlockVisible(false)}>
          <Pressable style={styles.blockCard} onPress={() => {}}>
            <Text style={styles.blockTitle}>Reason for block</Text>
            <TextInput
              value={blockReason}
              onChangeText={setBlockReason}
              placeholder="Tell us why you’re blocking this user"
              placeholderTextColor="#7A7A7A"
              style={styles.blockInput}
              multiline
            />
            <View style={styles.blockActions}>
              <Pressable onPress={() => setBlockVisible(false)} style={[styles.blockBtn, styles.blockBtnOutline]}>
                <Text style={styles.blockBtnTextOutline}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={() => blockMutation.mutate()}
                disabled={!blockReason.trim() || blockMutation.isPending}
                style={[styles.blockBtn, styles.blockBtnPrimary]}
              >
                <Text style={styles.blockBtnText}>Block</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>
      <ReportModal
        visible={reportVisible}
        target={{ type: 'user', id: userId, label: name }}
        onClose={() => setReportVisible(false)}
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
    gap: 8,
    borderBottomWidth: 1,
    borderBottomColor: '#E2DDD2',
  },
  brandWrap: {
    width: 136,
    alignItems: 'center',
    justifyContent: 'center',
    flexShrink: 1,
  },
  actions: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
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
  reportMenuText: {
    color: '#B42318',
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
  },
  reportedMenuText: {
    color: colors.muted,
  },
  content: {
    alignSelf: 'center',
    width: '100%',
    maxWidth: 620,
    paddingBottom: spacing.md,
  },
  statsRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: spacing.xs,
    marginTop: 3,
  },
  statsLink: {
    minHeight: 34,
    maxWidth: '100%',
    paddingHorizontal: spacing.sm,
    paddingVertical: 4,
    borderRadius: radius.pill,
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.xs,
  },
  peersPill: { backgroundColor: '#E7EEF9' },
  mutualPeersPill: { backgroundColor: profileColors.peers },
  statsText: {
    flexShrink: 1,
    ...typography.secondary,
    fontWeight: '700',
  },
  peersText: { color: '#1F4A97' },
  mutualPeersText: { color: profileColors.green },
  connectBtn: {
    minHeight: 46,
    padding: spacing.xs,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: profileColors.green,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.xs,
    backgroundColor: profileColors.green,
  },
  connectBtnDisabled: {
    backgroundColor: '#E4E0D6',
    borderColor: '#D7D1C6',
  },
  connectText: {
    flexShrink: 1,
    color: colors.surface,
    ...typography.secondary,
    fontWeight: '700',
    textAlign: 'center',
  },
  connectTextDisabled: { color: profileColors.muted },
  blockBackdrop: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.45)',
    justifyContent: 'center',
    alignItems: 'center',
    padding: spacing.md,
  },
  blockCard: {
    width: '100%',
    maxWidth: 360,
    backgroundColor: '#FFFFFF',
    borderRadius: 16,
    padding: spacing.md,
  },
  blockTitle: {
    color: colors.text,
    ...typography.sectionHeader,
    marginBottom: spacing.sm,
  },
  blockInput: {
    minHeight: 90,
    borderRadius: 12,
    borderWidth: 1,
    borderColor: '#E5E0D6',
    padding: spacing.sm,
    color: '#1F1F1F',
    ...typography.secondary,
  },
  blockActions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginTop: spacing.md,
  },
  blockBtn: {
    flex: 1,
    minHeight: 44,
    borderRadius: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
  blockBtnOutline: {
    borderWidth: 1,
    borderColor: '#D7D1C6',
    backgroundColor: '#FFFFFF',
  },
  blockBtnPrimary: {
    backgroundColor: '#C62828',
  },
  blockBtnText: {
    color: '#FFFFFF',
    ...typography.button,
  },
  blockBtnTextOutline: {
    color: '#3E3A36',
    ...typography.button,
  },
});

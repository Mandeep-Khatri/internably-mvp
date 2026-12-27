import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useLocalSearchParams } from 'expo-router';
import { Feather } from '@expo/vector-icons';
import React from 'react';
import { ActivityIndicator, Alert, FlatList, Modal, Pressable, Share, StyleSheet, Text, TextInput, View } from 'react-native';
import { colors, radius, spacing, typography } from '@internably/ui/src';
import { ResourcesApi } from '@/api/resources';
import { profileDisplayName } from '@/lib/profile-fields';
import ProfileContent, { profileColors, type DisplayProfile } from './ProfileContent';
import ScreenContainer from '../shared/ScreenContainer';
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

function ProfileMessageButton({ opening, onPress }: { opening: boolean; onPress: () => void }) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel="Open private chat"
      accessibilityState={{ disabled: opening, busy: opening }}
      disabled={opening}
      onPress={onPress}
      style={styles.iconButton}
    >
      {opening ? <ActivityIndicator size="small" color={colors.primary} />
        : <Feather name="message-circle" size={22} color="#111111" />}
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
  const openingChat = React.useRef(false);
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
  const connectionsQuery = useQuery<any[]>({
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
    mutationFn: async () => ResourcesApi.removeConnection(userId),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: ['connections'] }),
        qc.invalidateQueries({ queryKey: ['user', userId] }),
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
  const messageMutation = useMutation({
    mutationFn: async () => ResourcesApi.createConversation(userId),
    onSuccess: (conversation: { id: string }) => {
      router.push(`/messages/${conversation.id}`);
    },
    onError: (error: unknown) => {
      const maybeAxiosError = error as { response?: { data?: { message?: string | string[] } }; message?: string };
      const message = maybeAxiosError.response?.data?.message ?? maybeAxiosError.message;
      const text = Array.isArray(message) ? message.join(', ') : message ?? 'Please try again.';
      Alert.alert('Unable to message', text);
    },
    onSettled: () => { openingChat.current = false; },
  });

  const profile = userQuery.data?.profile;
  const name = profileDisplayName(profile, userQuery.data?.username);
  const connections = connectionsQuery.data ?? [];
  const isConnected = connections.some(
    (edge) => edge.userAId === userId || edge.userBId === userId || edge.userA?.id === userId || edge.userB?.id === userId,
  );
  const isRequested = (outgoingQuery.data ?? []).some((request) => request.toUserId === userId);
  const connectDisabled = isConnected || isRequested || connectMutation.isPending;
  const peersCount = userQuery.data?.connectionsCount;
  const mutualPeers = userQuery.data?.mutualConnectionsCount;
  const peerListsEnabled = !userQuery.isError && userQuery.data?.peerListsEnabled === true;
  const canOpenPeers = peerListsEnabled && (isConnected || meQuery.data?.id === userId);

  function openPeerList(mutual: boolean) {
    router.push({ pathname: '/profile/peers', params: { memberId: userId, mutual: String(mutual) } });
  }

  function openPrivateChat() {
    if (openingChat.current) return;
    openingChat.current = true;
    messageMutation.mutate();
  }

  return (
    <ScreenContainer noPadding scroll={false}>
      <View style={styles.topNav}>
        <Pressable onPress={() => router.back()} style={styles.iconButton}>
          <Feather name="arrow-left" size={22} color="#111111" />
        </Pressable>
        <PeerSearchField value={search} onChangeText={setSearch} compact />
        <View style={styles.brandWrap}>
          <Text style={styles.brandText} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.65}>
            <Text style={styles.brandIntern}>Intern</Text>
            <Text style={styles.brandAbly}>ably</Text>
          </Text>
        </View>

        <View style={styles.actions}>
          <ProfileMessageButton opening={messageMutation.isPending} onPress={openPrivateChat} />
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
            <Pressable
              onPress={() => {
                setMenuOpen(false);
                if (isConnected) {
                  removeMutation.mutate();
                } else {
                  Alert.alert('Not connected', 'You are not connected with this user.');
                }
              }}
              style={styles.menuItem}
            >
              <Text style={styles.menuText}>Remove peers</Text>
            </Pressable>
            <Pressable
              onPress={() => {
                setMenuOpen(false);
                setBlockVisible(true);
              }}
              style={styles.menuItem}
            >
              <Text style={styles.menuText}>Block</Text>
            </Pressable>
            {!!meQuery.data?.id && meQuery.data.id !== userId && (
              <Pressable
                onPress={() => {
                  setMenuOpen(false);
                  setReportVisible(true);
                }}
                style={styles.menuItem}
              >
                <Text style={styles.reportMenuText}>Report member</Text>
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
              nameAction={<ProfileMessageButton opening={messageMutation.isPending} onPress={openPrivateChat} />}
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

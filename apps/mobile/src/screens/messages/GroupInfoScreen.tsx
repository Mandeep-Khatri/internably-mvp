import { Feather } from '@expo/vector-icons';
import { Avatar, colors, radius, spacing } from '@internably/ui/src';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { ResourcesApi, type ChatGroupInfo, type ProfilePeer } from '@/api/resources';
import ScreenContainer from '../shared/ScreenContainer';
import ChatGroupAvatar from './ChatGroupAvatar';
import GroupDetailsEditor from './GroupDetailsEditor';
import MessagingHeader from './MessagingHeader';
import { discardGroup, groupInfoKey, studentName } from './messaging-display';

const destructiveColor = '#B42318';

export default function GroupInfoScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const focused = useIsFocused();
  const qc = useQueryClient();
  const [optionsFor, setOptionsFor] = useState<string>();
  const [editing, setEditing] = useState(false);
  const me = useQuery<{ id: string }>({ queryKey: ['me'], queryFn: ResourcesApi.usersMe });
  const info = useQuery({
    queryKey: groupInfoKey(id),
    queryFn: ({ signal }) => ResourcesApi.chatGroupInfo(id, signal),
    retry: false,
    refetchOnMount: 'always',
  });
  const remove = useMutation({
    mutationFn: (memberId: string) => ResourcesApi.removeGroupMember(id, memberId),
    onSuccess: async () => {
      await Promise.all([
        qc.invalidateQueries({ queryKey: groupInfoKey(id) }),
        qc.invalidateQueries({ queryKey: ['conversation', id] }),
        qc.invalidateQueries({ queryKey: ['conversations'] }),
        qc.invalidateQueries({ queryKey: ['messaging-recipients', id] }),
      ]);
    },
  });
  const leave = useMutation({
    mutationFn: () => ResourcesApi.leaveChatGroup(id),
    onSuccess: async () => {
      if (focused) router.dismissTo('/(tabs)/messages');
      await discardGroup(qc, id);
    },
  });
  const notifications = useMutation({
    mutationFn: (muted: boolean) => ResourcesApi.setChatGroupMuted(id, muted),
    onSuccess: ({ muted }) => {
      qc.setQueryData<ChatGroupInfo>(groupInfoKey(id), (current) => current && { ...current, muted });
      void qc.invalidateQueries({ queryKey: groupInfoKey(id) });
      void qc.invalidateQueries({ queryKey: ['conversations'] });
    },
  });
  const busy = remove.isPending || leave.isPending;
  const group = info.isSuccess ? info.data : undefined;
  const peers = group?.members.filter((member) => member.id !== me.data?.id);
  const fallbackName = peers?.slice(0, 3).map(studentName).join(', ') || 'Group chat';
  const groupName = group?.title?.trim() || fallbackName;

  function confirmRemove(member: ProfilePeer) {
    const name = studentName(member);
    setOptionsFor(undefined);
    Alert.alert(`Remove ${name}?`, 'They’ll need a new invitation to rejoin the group.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Remove member', style: 'destructive', onPress: () => remove.mutate(member.id) },
    ]);
  }

  function confirmLeave() {
    const detail = group?.canManage && group.members.length > 1
      ? 'The longest-standing remaining member will become the admin.'
      : 'You’ll need a new invitation to rejoin this group.';
    Alert.alert('Leave group?', detail, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Leave group', style: 'destructive', onPress: () => leave.mutate() },
    ]);
  }

  function studentRow(student: ProfilePeer, canRemove: boolean, label?: string) {
    const name = studentName(student);
    const school = student.profile?.school?.name;
    return (
      <View key={student.id} style={styles.member}>
        <View style={styles.row}>
          <Pressable
            accessibilityRole="link"
            accessibilityLabel={`Open ${name}’s profile`}
            style={styles.profile}
            onPress={() => {
              setOptionsFor(undefined);
              if (student.id === me.data?.id) router.navigate('/(tabs)/profile');
              else router.push({ pathname: '/profile/[id]', params: { id: student.id } });
            }}
          >
            <Avatar name={name} uri={student.profile?.avatarUrl ?? undefined} size={42} />
            <View style={styles.memberText}>
              <Text style={styles.name} numberOfLines={1}>
                {name}{student.id === me.data?.id ? ' (you)' : ''}
              </Text>
              {!!school && <Text style={styles.muted} numberOfLines={1}>{school}</Text>}
            </View>
            {!!label && <Text style={styles.muted}>{label}</Text>}
          </Pressable>
          {canRemove && (
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Options for ${name}`}
              accessibilityState={{ expanded: optionsFor === student.id, disabled: busy }}
              style={styles.optionsButton}
              disabled={busy}
              onPress={() => setOptionsFor((current) => current === student.id ? undefined : student.id)}
            >
              <Feather name="more-horizontal" size={22} color={colors.text} />
            </Pressable>
          )}
        </View>
        {canRemove && optionsFor === student.id && (
          <Pressable accessibilityRole="button" style={styles.remove} onPress={() => confirmRemove(student)}>
            <Feather name="user-minus" size={18} color={destructiveColor} />
            <Text style={styles.destructive}>Remove member</Text>
          </Pressable>
        )}
      </View>
    );
  }

  if (editing && group?.canManage) {
    return (
      <ScreenContainer noPadding scroll={false}>
        <GroupDetailsEditor group={group} fallbackName={fallbackName} viewerId={me.data?.id} onClose={() => setEditing(false)} />
      </ScreenContainer>
    );
  }

  return (
    <ScreenContainer noPadding scroll={false}>
      <MessagingHeader title="Group info" onBack={() => router.back()} />
      {group ? (
        <ScrollView contentContainerStyle={styles.content}>
          <View style={styles.intro}>
            <ChatGroupAvatar id={id} viewerId={me.data?.id} photoId={group.photoId} size={62} viewable />
            <Text accessibilityRole="header" style={styles.groupName}>{groupName}</Text>
            {group.canManage && (
              <Pressable accessibilityRole="button" style={styles.textButton} disabled={busy} onPress={() => setEditing(true)}>
                <Text style={styles.link}>Edit group</Text>
              </Pressable>
            )}
          </View>
          <View style={styles.notificationRow}>
            <Feather name="bell-off" size={20} color={colors.text} />
            <View style={styles.memberText}>
              <Text style={styles.name}>Mute notifications</Text>
              <Text style={styles.muted}>Messages still appear in your inbox.</Text>
            </View>
            <Switch
              accessibilityLabel="Mute group notifications"
              value={notifications.isPending ? notifications.variables : !!group.muted}
              disabled={busy || notifications.isPending}
              onValueChange={(muted) => notifications.mutate(muted)}
              trackColor={{ true: colors.primary }}
            />
          </View>
          {notifications.isError && (
            <Text accessibilityLiveRegion="polite" style={styles.destructive}>Couldn’t update notifications. Try again.</Text>
          )}
          <View style={styles.sectionHeader}>
            <Text accessibilityRole="header" style={styles.heading}>Members ({group.members.length})</Text>
            {group.canManage && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Add members"
                disabled={busy || group.availableSlots === 0}
                style={styles.textButton}
                onPress={() => router.push({ pathname: '/messages/new', params: { groupId: id } })}
              >
                <Text style={[styles.link, (busy || !group.availableSlots) && styles.muted]}>+ Add members</Text>
              </Pressable>
            )}
          </View>
          {group.members.map((member) => studentRow(
            member,
            group.canManage && member.id !== group.adminId,
            member.id === group.adminId ? 'Admin' : undefined,
          ))}
          {!!group.invitations.length && (
            <View style={styles.invitations}>
              <Text accessibilityRole="header" style={styles.heading}>Pending invitations</Text>
              {group.invitations.map((student) => studentRow(student, false, 'Invited'))}
            </View>
          )}
          {group.canManage && !group.availableSlots && <Text style={styles.muted}>This group has no open spots.</Text>}
          {(remove.isError || leave.isError) && (
            <Text accessibilityLiveRegion="polite" style={styles.destructive}>
              {leave.isError ? 'Couldn’t leave the group. Try again.' : 'Couldn’t remove this member. Try again.'}
            </Text>
          )}
          <Pressable accessibilityRole="button" style={styles.leave} disabled={busy} onPress={confirmLeave}>
            {busy ? <ActivityIndicator color={colors.muted} /> : <Feather name="log-out" size={18} color={destructiveColor} />}
            <Text style={styles.destructive}>Leave group</Text>
          </Pressable>
        </ScrollView>
      ) : (
        <View style={styles.state}>
          {info.isPending ? <ActivityIndicator color={colors.primary} /> : (
            <>
              <Text style={styles.muted}>Group info is unavailable.</Text>
              <Pressable accessibilityRole="button" style={styles.textButton} onPress={() => { void info.refetch(); }}>
                <Text style={styles.link}>Try again</Text>
              </Pressable>
            </>
          )}
        </View>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  content: { paddingHorizontal: spacing.lg, paddingBottom: spacing.xl },
  intro: { alignItems: 'center', gap: spacing.sm, paddingVertical: spacing.xl },
  groupName: { color: colors.text, fontSize: 22, fontWeight: '700', textAlign: 'center' },
  notificationRow: { minHeight: 60, flexDirection: 'row', alignItems: 'center', gap: spacing.sm,
    borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border, paddingBottom: spacing.sm, marginBottom: spacing.sm },
  sectionHeader: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', minHeight: 44 },
  heading: { color: colors.text, fontSize: 17, fontWeight: '700' },
  textButton: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.xs },
  link: { color: colors.primary, fontSize: 15, fontWeight: '700' },
  member: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  row: { flexDirection: 'row', alignItems: 'center' },
  profile: { flex: 1, minWidth: 0, minHeight: 64, paddingVertical: spacing.sm, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  memberText: { flex: 1, minWidth: 0, gap: 2 },
  name: { color: colors.text, fontSize: 16, fontWeight: '600' },
  muted: { color: colors.muted, fontSize: 13 },
  optionsButton: { width: 44, minHeight: 44, alignItems: 'center', justifyContent: 'center' },
  invitations: { marginTop: spacing.lg, gap: spacing.xs },
  remove: { flexDirection: 'row', alignItems: 'center', alignSelf: 'flex-end', gap: spacing.xs, minHeight: 44, paddingHorizontal: spacing.sm },
  destructive: { color: destructiveColor, fontSize: 15, fontWeight: '600' },
  leave: { marginTop: spacing.xl, minHeight: 44, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth,
    borderRadius: radius.md, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm },
  state: { alignItems: 'center', padding: spacing.xl },
});

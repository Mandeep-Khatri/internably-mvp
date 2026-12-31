import { Feather } from '@expo/vector-icons';
import { colors, radius, spacing } from '@internably/ui/src';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { isAxiosError } from 'axios';
import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Keyboard, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { ResourcesApi, type DirectComposeResult, type MessageRecipient, type ProfilePeer } from '@/api/resources';
import ScreenContainer from '../shared/ScreenContainer';
import ProfileAvatarLink from '../shared/ProfileAvatarLink';
import { useLiveMessages } from './LiveMessages';
import MessagingHeader from './MessagingHeader';
import { groupInfoKey, messageRequestsKey, studentName } from './messaging-display';

const MAX_RECIPIENTS = 12;

function messagingUnavailable(error: unknown) {
  return isAxiosError(error) && (error.response?.status === 403 || error.response?.status === 404);
}

export default function NewMessageScreen() {
  const { groupId, recipientId } = useLocalSearchParams<{ groupId?: string; recipientId?: string }>();
  const targetId = !groupId && typeof recipientId === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(recipientId) ? recipientId : undefined;
  return <NewMessageFlow key={groupId ?? targetId ?? 'picker'} groupId={groupId} recipientId={targetId} />;
}

function NewMessageFlow({ groupId, recipientId }: { groupId?: string; recipientId?: string }) {
  const qc = useQueryClient();
  const focused = useIsFocused();
  const { socket } = useLiveMessages();
  const [stage, setStage] = useState<'picker' | 'request' | 'group'>('picker');
  const [query, setQuery] = useState('');
  const [search, setSearch] = useState('');
  const [selected, setSelected] = useState<MessageRecipient[]>([]);
  const [excludedInvites, setExcludedInvites] = useState<string[]>([]);
  const [groupName, setGroupName] = useState('');
  const [recipient, setRecipient] = useState<ProfilePeer>();
  const [requestStatus, setRequestStatus] = useState<DirectComposeResult['status']>('REQUEST_REQUIRED');
  const [draft, setDraft] = useState('');
  const [readyChat, setReadyChat] = useState<string>();
  const startedProfileMessage = useRef(false);

  useEffect(() => {
    const timer = setTimeout(() => setSearch(query.trim()), 220);
    return () => clearTimeout(timer);
  }, [query]);

  const groupInfo = useQuery({
    queryKey: groupInfoKey(groupId ?? ''),
    queryFn: ({ signal }) => ResourcesApi.chatGroupInfo(groupId!, signal),
    enabled: !!groupId,
    retry: false,
  });
  const canPick = !recipientId && (!groupId || (groupInfo.isSuccess && groupInfo.data.canManage));
  const limit = groupId ? groupInfo.data?.availableSlots ?? 0 : MAX_RECIPIENTS;
  const recipients = useQuery({
    queryKey: ['messaging-recipients', groupId ?? null, search],
    queryFn: ({ signal }) => ResourcesApi.messageRecipients(search, signal, groupId),
    enabled: canPick && !!search && stage === 'picker',
  });
  const profileRecipient = useQuery<ProfilePeer>({
    queryKey: ['user', recipientId],
    queryFn: () => ResourcesApi.userById(recipientId!),
    enabled: Boolean(recipientId),
    staleTime: 30_000,
    retry: false,
  });

  function openChat(conversationId: string) {
    Keyboard.dismiss();
    void qc.invalidateQueries({ queryKey: ['conversations'] });
    router.replace({ pathname: '/messages/[id]', params: { id: conversationId } });
  }

  const direct = useMutation({
    mutationFn: ({ student, content }: { student: ProfilePeer; content?: string }) => ResourcesApi.composeDirect(student.id, content),
    onSuccess: (result, { student, content }) => {
      if (result.status === 'CHAT') {
        if (content?.trim()) {
          setReadyChat(result.conversationId);
          setRequestStatus('CHAT');
        } else {
          openChat(result.conversationId);
        }
        return;
      }
      Keyboard.dismiss();
      setRecipient(student);
      setRequestStatus(result.status);
      setStage('request');
    },
    onError: (error, { student }) => {
      if (!messagingUnavailable(error)) return;
      Keyboard.dismiss();
      setRecipient(student);
      setRequestStatus('UNAVAILABLE');
      setStage('request');
    },
  });
  const firstChatMessage = useMutation({
    mutationFn: ({ conversationId, content }: { conversationId: string; content: string }) => (
      ResourcesApi.sendMessage(conversationId, { content })
    ),
    onSuccess: (_, { conversationId }) => openChat(conversationId),
  });
  const group = useMutation({
    mutationFn: (ids: string[]) => ResourcesApi.createChatGroup(ids, groupName.trim()),
    onSuccess: ({ conversationId }) => openChat(conversationId),
  });
  const addMembers = useMutation({
    mutationFn: (ids: string[]) => ResourcesApi.addGroupMembers(groupId!, ids),
    onSuccess: async () => {
      router.back();
      await Promise.all([
        qc.invalidateQueries({ queryKey: groupInfoKey(groupId!) }),
        qc.invalidateQueries({ queryKey: ['conversation', groupId] }),
        qc.invalidateQueries({ queryKey: ['conversations'] }),
        qc.invalidateQueries({ queryKey: ['messaging-recipients', groupId] }),
      ]);
    },
  });

  const resolveDirect = direct.mutate;
  const preselected = profileRecipient.data;
  useEffect(() => {
    if (!recipientId || !preselected || !focused || startedProfileMessage.current) return;
    startedProfileMessage.current = true;
    resolveDirect({ student: preselected });
  }, [focused, preselected, recipientId, resolveDirect]);

  useEffect(() => {
    if (!socket || !focused || stage !== 'request' || requestStatus !== 'REQUEST_SENT' || !recipient) return;
    const refresh = () => resolveDirect({ student: recipient });
    socket.on('messaging:requests-changed', refresh);
    socket.on('connect', refresh);
    return () => {
      socket.off('messaging:requests-changed', refresh);
      socket.off('connect', refresh);
    };
  }, [focused, recipient, requestStatus, resolveDirect, socket, stage]);

  const pending = direct.isPending || group.isPending || firstChatMessage.isPending || addMembers.isPending;
  const nextDisabled = pending || !canPick || !selected.length || selected.length > limit;
  const toInvite = selected.filter(({ id }) => !excludedInvites.includes(id));
  const searchReady = !!search && search === query.trim();
  const requestName = studentName(recipient ?? preselected);

  function toggleStudent(student: MessageRecipient) {
    setSelected((current) => current.some(({ id }) => id === student.id)
      ? current.filter(({ id }) => id !== student.id)
      : current.length < limit ? [...current, student] : current);
  }

  function back() {
    if (pending) return;
    Keyboard.dismiss();
    if (stage === 'picker' || recipientId) { router.back(); return; }
    setStage('picker');
    setDraft('');
    setReadyChat(undefined);
    setRequestStatus('REQUEST_REQUIRED');
    direct.reset();
    group.reset();
    firstChatMessage.reset();
  }

  function next() {
    if (nextDisabled) return;
    Keyboard.dismiss();
    if (groupId) {
      addMembers.mutate(selected.map(({ id }) => id));
      return;
    }
    if (selected.length === 1) direct.mutate({ student: selected[0] });
    if (selected.length > 1) {
      setExcludedInvites([]);
      setStage('group');
    }
  }

  return (
    <ScreenContainer noPadding scroll={false}>
      <MessagingHeader
        title={groupId ? 'Add members' : stage === 'group' ? 'New group'
          : stage === 'request' || (recipientId && preselected) ? requestName : 'New message'}
        onBack={back}
        avatar={stage === 'request' && (
          <ProfileAvatarLink userId={recipient?.id} name={requestName} uri={recipient?.profile?.avatarUrl} size={34} disabled={pending} />
        )}
        action={stage === 'picker' && !recipientId && (
          <Pressable accessibilityRole="button" onPress={next} disabled={nextDisabled} style={styles.headerAction}>
            {pending ? <ActivityIndicator color={colors.primary} /> : (
              <Text style={[styles.link, nextDisabled && styles.disabled]}>{groupId ? 'Add' : 'Next'}</Text>
            )}
          </Pressable>
        )}
      />

      {!!recipientId && stage === 'picker' && (
        <View style={styles.empty}>
          {messagingUnavailable(profileRecipient.error) ? <Text style={styles.centerMuted}>Messaging is unavailable.</Text>
            : profileRecipient.isError || direct.isError ? (
              <Pressable accessibilityRole="button" style={styles.headerAction} onPress={() => {
                if (preselected) resolveDirect({ student: preselected });
                else void profileRecipient.refetch();
              }}>
                <Text style={styles.link}>Couldn’t open this conversation. Try again.</Text>
              </Pressable>
            ) : <ActivityIndicator accessibilityLabel="Opening conversation" color={colors.primary} />}
        </View>
      )}
      {groupId && !canPick && (
        <View style={styles.empty}>
          {groupInfo.isPending ? <ActivityIndicator color={colors.primary} /> : (
            <Text style={styles.centerMuted}>You can’t add members to this group right now.</Text>
          )}
        </View>
      )}
      {stage === 'picker' && canPick && (
        <>
          <View style={styles.search}>
            <Feather name="search" size={18} color={colors.muted} />
            <TextInput
              accessibilityLabel="Find students by name or username"
              value={query}
              onChangeText={setQuery}
              placeholder="Name or username"
              placeholderTextColor={colors.muted}
              autoCapitalize="none"
              autoCorrect={false}
              maxLength={100}
              returnKeyType="search"
              style={styles.searchInput}
            />
            {!!query && (
              <Pressable accessibilityRole="button" accessibilityLabel="Clear search" onPress={() => setQuery('')} hitSlop={8}>
                <Feather name="x" size={18} color={colors.muted} />
              </Pressable>
            )}
          </View>
          {!!groupId && limit === 0 && <Text style={styles.selectionLabel}>This group has no open spots.</Text>}
          {!!selected.length && (
            <View>
              <Text style={styles.selectionLabel}>{selected.length} selected</Text>
              <ScrollView horizontal keyboardShouldPersistTaps="handled" contentContainerStyle={styles.selections}>
                {selected.map((student) => (
                  <Pressable key={student.id} accessibilityRole="button" accessibilityLabel={`Remove ${studentName(student)}`}
                    onPress={() => toggleStudent(student)} style={styles.selection}>
                    <Text style={styles.selectionText}>{studentName(student)}</Text>
                    <Feather name="x" size={14} color={colors.primary} />
                  </Pressable>
                ))}
              </ScrollView>
            </View>
          )}
          {direct.isError && <Text accessibilityLiveRegion="polite" style={styles.error}>Couldn’t start this chat. Try again.</Text>}
          {addMembers.isError && <Text accessibilityLiveRegion="polite" style={styles.error}>Couldn’t add these students. Try again.</Text>}
          <FlatList
            data={searchReady ? recipients.data : []}
            keyExtractor={(student) => student.id}
            keyboardDismissMode="on-drag"
            keyboardShouldPersistTaps="handled"
            alwaysBounceVertical
            contentContainerStyle={styles.list}
            renderItem={({ item }) => {
              const name = studentName(item);
              const school = item.profile?.school?.name;
              const checked = selected.some(({ id }) => id === item.id);
              const disabled = pending || (!checked && selected.length >= limit);
              return (
                <View style={styles.row}>
                  <ProfileAvatarLink userId={item.id} name={name} uri={item.profile?.avatarUrl} size={44} disabled={pending} />
                  <Pressable accessibilityRole="checkbox" accessibilityState={{ checked, disabled }} disabled={disabled}
                    accessibilityLabel={[name, school].filter(Boolean).join(', ')} onPress={() => toggleStudent(item)} style={styles.recipientChoice}>
                    <View style={styles.rowText}>
                      <Text style={styles.name} numberOfLines={1}>{name}</Text>
                      {!!school && <Text style={styles.muted} numberOfLines={1}>{school}</Text>}
                      {!!item.username && item.username !== name && <Text style={styles.muted} numberOfLines={1}>@{item.username}</Text>}
                    </View>
                    <Feather name={checked ? 'check-circle' : 'circle'} size={23} color={checked ? colors.primary : colors.muted} />
                  </Pressable>
                </View>
              );
            }}
            ListEmptyComponent={query.trim() ? (
              <View style={styles.empty}>
                {!searchReady || recipients.isPending ? <ActivityIndicator color={colors.primary} /> : recipients.isError ? (
                  <Pressable accessibilityRole="button" onPress={() => { void recipients.refetch(); }}>
                    <Text style={styles.link}>Couldn’t load students. Try again.</Text>
                  </Pressable>
                ) : <Text style={styles.muted}>No students match your search.</Text>}
              </View>
            ) : null}
          />
        </>
      )}

      {stage === 'request' && recipient && (
        <>
          <ScrollView keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" alwaysBounceVertical contentContainerStyle={styles.requestBody}>
            <Feather name="message-circle" size={32} color={colors.primary} />
            <Text style={styles.requestTitle}>{requestStatus === 'REQUEST_SENT' ? 'Request sent'
              : requestStatus === 'REQUEST_RECEIVED' ? 'You have an incoming request'
                : requestStatus === 'UNAVAILABLE' ? 'Messaging is unavailable'
                  : readyChat ? 'This chat is ready' : `Send ${requestName} a message request`}</Text>
            {(requestStatus === 'REQUEST_SENT' || requestStatus === 'REQUEST_REQUIRED') && (
              <Text style={styles.centerMuted}>You can keep chatting once they accept.</Text>
            )}
            {requestStatus === 'REQUEST_RECEIVED' && (
              <Pressable accessibilityRole="button" onPress={() => router.replace('/messages/requests')} style={styles.headerAction}>
                <Text style={styles.link}>View requests</Text>
              </Pressable>
            )}
          </ScrollView>
          {(requestStatus === 'REQUEST_REQUIRED' || !!readyChat) && (
            <View style={styles.footer}>
              <TextInput
                accessibilityLabel="Write a message"
                multiline
                maxLength={4000}
                placeholder="Write a message…"
                placeholderTextColor={colors.muted}
                value={draft}
                onChangeText={setDraft}
                style={styles.field}
              />
              {(direct.isError || firstChatMessage.isError) && (
                <Text accessibilityLiveRegion="polite" style={styles.error}>Couldn’t send the message. Try again.</Text>
              )}
              <Pressable accessibilityRole="button" disabled={!draft.trim() || pending}
                style={[styles.primary, (!draft.trim() || pending) && styles.disabled]}
                onPress={() => {
                  const content = draft.trim();
                  if (readyChat) firstChatMessage.mutate({ conversationId: readyChat, content });
                  else direct.mutate({ student: recipient, content });
                }}>
                <Text style={styles.primaryText}>{pending ? 'Sending…' : readyChat ? 'Send message' : 'Send request'}</Text>
              </Pressable>
            </View>
          )}
        </>
      )}

      {stage === 'group' && (
        <>
          <ScrollView keyboardDismissMode="on-drag" keyboardShouldPersistTaps="handled" contentContainerStyle={styles.list}>
            <View style={styles.footer}>
              <TextInput accessibilityLabel="Group name" value={groupName} onChangeText={setGroupName} maxLength={80}
                placeholder="Group name (optional)" placeholderTextColor={colors.muted} style={styles.field} />
            </View>
            {selected.map((student) => {
              const name = studentName(student);
              const invite = !excludedInvites.includes(student.id);
              return (
                <View key={student.id} style={styles.row}>
                  <ProfileAvatarLink userId={student.id} name={name} uri={student.profile?.avatarUrl} size={44} disabled={pending} />
                  <View style={styles.rowText}>
                    <Text style={styles.name} numberOfLines={1}>{name}</Text>
                    <Text style={styles.muted} numberOfLines={1}>{student.isPeer ? 'Peer' : student.profile?.school?.name}</Text>
                  </View>
                  {student.isPeer ? <Text style={styles.muted}>Joins directly</Text> : (
                    <Pressable accessibilityRole="checkbox" accessibilityLabel={`Send invite to ${name}`}
                      accessibilityState={{ checked: invite }} style={styles.invite}
                      onPress={() => setExcludedInvites((current) => invite ? [...current, student.id] : current.filter((id) => id !== student.id))}>
                      <Feather name={invite ? 'check-square' : 'square'} size={18} color={colors.primary} />
                      <Text style={styles.link}>Send invite</Text>
                    </Pressable>
                  )}
                </View>
              );
            })}
            {selected.some((student) => !student.isPeer) && <Text style={styles.selectionLabel}>Invited students join after accepting.</Text>}
          </ScrollView>
          <View style={styles.footer}>
            {group.isError && <Text accessibilityLiveRegion="polite" style={styles.error}>Couldn’t create this group. Check the selected students and try again.</Text>}
            {toInvite.length < 2 && <Text style={styles.centerMuted}>Choose at least two students to create a group.</Text>}
            <Pressable accessibilityRole="button" onPress={() => { Keyboard.dismiss(); group.mutate(toInvite.map(({ id }) => id)); }}
              disabled={toInvite.length < 2 || pending} style={[styles.primary, (toInvite.length < 2 || pending) && styles.disabled]}>
              <Text style={styles.primaryText}>{group.isPending ? 'Creating…' : 'Create group'}</Text>
            </Pressable>
          </View>
        </>
      )}
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  headerAction: { minWidth: 44, minHeight: 44, paddingHorizontal: spacing.sm, alignItems: 'center', justifyContent: 'center' },
  link: { color: colors.primary, fontSize: 15, fontWeight: '700' },
  search: { minHeight: 44, paddingHorizontal: spacing.sm, flexDirection: 'row', gap: spacing.sm, alignItems: 'center', borderWidth: StyleSheet.hairlineWidth, borderColor: colors.border, borderRadius: radius.md, backgroundColor: colors.card, margin: spacing.lg, marginBottom: spacing.sm },
  searchInput: { flex: 1, color: colors.text, fontSize: 16, paddingVertical: spacing.sm },
  selections: { gap: spacing.xs, paddingHorizontal: spacing.lg, paddingBottom: spacing.sm },
  selectionLabel: { paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, color: colors.muted },
  selection: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, paddingHorizontal: spacing.sm, paddingVertical: spacing.xs, borderColor: colors.border, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth },
  selectionText: { color: colors.primary, fontWeight: '600' },
  list: { flexGrow: 1 },
  row: { minHeight: 68, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm, borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth },
  recipientChoice: { flex: 1, minWidth: 0, minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  rowText: { flex: 1, minWidth: 0, gap: 2 },
  name: { color: colors.text, fontSize: 16, fontWeight: '700' },
  muted: { color: colors.muted, fontSize: 13 },
  empty: { alignItems: 'center', padding: spacing.lg },
  requestBody: { flexGrow: 1, alignItems: 'center', justifyContent: 'center', padding: spacing.xl, gap: spacing.sm },
  requestTitle: { color: colors.text, fontSize: 19, fontWeight: '700', textAlign: 'center' },
  centerMuted: { color: colors.muted, textAlign: 'center' },
  footer: { padding: spacing.lg, gap: spacing.sm },
  field: { minHeight: 44, maxHeight: 136, color: colors.text, fontSize: 16, backgroundColor: colors.card, borderColor: colors.border, borderRadius: radius.md, borderWidth: StyleSheet.hairlineWidth, paddingHorizontal: spacing.md, paddingVertical: spacing.sm },
  invite: { minHeight: 44, flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  primary: { minHeight: 46, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary, borderRadius: radius.md },
  disabled: { opacity: 0.5 },
  primaryText: { color: colors.surface, fontSize: 16, fontWeight: '700' },
  error: { paddingHorizontal: spacing.md, color: '#A83131', textAlign: 'center' },
});

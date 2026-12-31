import { colors, radius, spacing } from '@internably/ui/src';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { router } from 'expo-router';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { ResourcesApi, type MessageRequest } from '@/api/resources';
import ScreenContainer from '../shared/ScreenContainer';
import ProfileAvatarLink from '../shared/ProfileAvatarLink';
import MessagingHeader from './MessagingHeader';
import { messageRequestsKey, studentName } from './messaging-display';

const destructive = '#A83131';

export default function MessageRequestsScreen() {
  const qc = useQueryClient();
  const requests = useQuery({ queryKey: messageRequestsKey, queryFn: ResourcesApi.messageRequests });
  const respond = useMutation({
    mutationFn: ({ request, action }: { request: MessageRequest; action: 'accept' | 'decline' | 'block' }) => (
      ResourcesApi.respondToMessageRequest(request, action)
    ),
    onSuccess: ({ conversationId }, { request, action }) => {
      qc.setQueryData<MessageRequest[]>(messageRequestsKey, (current) => current?.filter(({ id }) => id !== request.id));
      void qc.invalidateQueries({ queryKey: messageRequestsKey });
      void qc.invalidateQueries({ queryKey: ['conversations'] });
      if (action === 'block') {
        void qc.invalidateQueries({ queryKey: ['connections'] });
        void qc.invalidateQueries({ queryKey: ['messaging-recipients'] });
      }
      if (conversationId) router.replace({ pathname: '/messages/[id]', params: { id: conversationId } });
    },
    onError: () => {
      void qc.invalidateQueries({ queryKey: messageRequestsKey });
      Alert.alert('Couldn’t update this request', 'Refresh the list and try again.');
    },
  });

  function block(request: MessageRequest) {
    Alert.alert(`Block ${studentName(request.sender)}?`, 'They’ll no longer be able to contact you on Internably.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Block', style: 'destructive', onPress: () => respond.mutate({ request, action: 'block' }) },
    ]);
  }

  return (
    <ScreenContainer noPadding scroll={false}>
      <MessagingHeader title="Requests" onBack={() => router.back()} />
      <FlatList
        data={requests.data ?? []}
        keyExtractor={(request) => `${request.kind}-${request.id}`}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={requests.isRefetching} tintColor={colors.primary} onRefresh={() => { void requests.refetch(); }} />}
        renderItem={({ item }) => {
          const name = studentName(item.sender);
          const isGroup = item.kind === 'GROUP';
          const disabled = respond.isPending;
          const accepting = disabled && respond.variables?.request.id === item.id && respond.variables.action === 'accept';

          return (
            <View style={styles.row}>
              <ProfileAvatarLink userId={item.sender.id} name={name} uri={item.sender.profile?.avatarUrl} size={48} disabled={disabled} />
              <View style={styles.content}>
                <Text style={styles.name}>{isGroup ? item.title || 'Group chat' : name}</Text>
                {isGroup ? <Text style={styles.meta}>{name} invited you to join</Text> : (
                  <>
                    {!!item.sender.profile?.school?.name && <Text style={styles.meta}>{item.sender.profile.school.name}</Text>}
                    <Text style={styles.preview}>{item.content}</Text>
                  </>
                )}
                <View style={styles.actions}>
                  <Pressable accessibilityRole="button" onPress={() => respond.mutate({ request: item, action: 'accept' })}
                    disabled={disabled} style={styles.accept}>
                    <Text style={styles.acceptText}>{accepting ? 'Opening…' : isGroup ? 'Join group' : 'Accept'}</Text>
                  </Pressable>
                  <Pressable accessibilityRole="button" disabled={disabled}
                    onPress={() => respond.mutate({ request: item, action: 'decline' })} style={styles.secondary}>
                    <Text style={styles.secondaryText}>Decline</Text>
                  </Pressable>
                  {!isGroup && (
                    <Pressable accessibilityRole="button" disabled={disabled} onPress={() => block(item)} style={styles.secondary}>
                      <Text style={styles.block}>Block</Text>
                    </Pressable>
                  )}
                </View>
              </View>
            </View>
          );
        }}
        ListEmptyComponent={(
          <View style={styles.empty}>
            {requests.isPending ? <ActivityIndicator color={colors.primary} /> : requests.isError ? (
              <Pressable accessibilityRole="button" onPress={() => { void requests.refetch(); }}>
                <Text style={styles.block}>Couldn’t load requests. Try again.</Text>
              </Pressable>
            ) : <Text style={styles.meta}>No pending requests or invitations.</Text>}
          </View>
        )}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  list: { flexGrow: 1, paddingHorizontal: spacing.lg },
  row: { flexDirection: 'row', gap: spacing.md, paddingVertical: spacing.lg, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  content: { flex: 1, minWidth: 0, gap: spacing.xs },
  name: { color: colors.text, fontSize: 17, fontWeight: '700' },
  meta: { color: colors.muted, fontSize: 14 },
  preview: { color: colors.text, fontSize: 15, lineHeight: 21 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs, alignItems: 'center' },
  accept: { minHeight: 44, paddingHorizontal: spacing.md, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary, borderRadius: radius.sm },
  acceptText: { color: colors.surface, fontWeight: '700' },
  secondary: { minHeight: 44, paddingHorizontal: spacing.sm, alignItems: 'center', justifyContent: 'center' },
  secondaryText: { color: colors.text, fontWeight: '600' },
  block: { color: destructive, fontWeight: '600' },
  empty: { alignItems: 'center', padding: spacing.xl },
});

import { Redirect, Tabs } from 'expo-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { TabBar } from '@internably/ui/src';
import { useEffect } from 'react';
import { ResourcesApi, incomingConnectionRequestsKey, type ConversationSummary } from '@/api/resources';
import { useLiveMessages } from '@/screens/messages/LiveMessages';
import { useAuthStore } from '@/store/auth-store';

const countUnread = (conversations: ConversationSummary[]) =>
  conversations.filter((conversation) => conversation.hasUnread).length;
const countRequests = (requests: unknown[]) => requests.length;

export default function TabLayout() {
  const signedIn = useAuthStore((state) => !!state.accessToken);
  const { foreground } = useLiveMessages();
  const qc = useQueryClient();
  const { data: unread } = useQuery({
    queryKey: ['conversations'],
    queryFn: ResourcesApi.conversations,
    select: countUnread,
    enabled: signedIn,
  });
  const { data: pendingRequests } = useQuery({
    queryKey: incomingConnectionRequestsKey,
    queryFn: ResourcesApi.incomingConnectionRequests,
    select: countRequests,
    enabled: signedIn,
    refetchInterval: foreground ? 60_000 : false,
  });
  useEffect(() => {
    if (signedIn && foreground) {
      void qc.invalidateQueries({ queryKey: incomingConnectionRequestsKey }, { cancelRefetch: false });
    }
  }, [foreground, qc, signedIn]);

  if (!signedIn) return <Redirect href="/(auth)/sign-in" />;
  return (
    <Tabs
      screenOptions={{
        headerShown: false,
      }}
      tabBar={(props) => <TabBar {...props} />}
    >
      <Tabs.Screen name="home" options={{ title: 'Home' }} />
      <Tabs.Screen name="messages" options={{ title: 'Messages', tabBarBadge: signedIn && unread ? unread : undefined }} />
      <Tabs.Screen name="grow" options={{ title: 'Network', tabBarBadge: pendingRequests || undefined }} />
      <Tabs.Screen name="notifications" options={{ href: null }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile' }} />
    </Tabs>
  );
}

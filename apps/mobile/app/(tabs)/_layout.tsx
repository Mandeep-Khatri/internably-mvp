import { Redirect, Tabs } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { TabBar } from '@internably/ui/src';
import { ResourcesApi, type ConversationSummary } from '@/api/resources';
import { useAuthStore } from '@/store/auth-store';

const countUnread = (conversations: ConversationSummary[]) =>
  conversations.filter((conversation) => conversation.hasUnread).length;

export default function TabLayout() {
  const signedIn = useAuthStore((state) => !!state.accessToken);
  const { data: unread } = useQuery({
    queryKey: ['conversations'],
    queryFn: ResourcesApi.conversations,
    select: countUnread,
    enabled: signedIn,
  });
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
      <Tabs.Screen name="grow" options={{ title: 'Network' }} />
      <Tabs.Screen name="notifications" options={{ href: null }} />
      <Tabs.Screen name="profile" options={{ title: 'Profile' }} />
    </Tabs>
  );
}

import { useQuery, useQueryClient } from '@tanstack/react-query';
import * as Notifications from 'expo-notifications';
import { router, usePathname, useRootNavigationState } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { registerIosPushDevice } from '@/api/push-notifications';
import { ResourcesApi, incomingConnectionRequestsKey } from '@/api/resources';
import { notificationDestination } from '@/lib/push-notification-route';
import { useAuthStore } from '@/store/auth-store';

export default function IosPushNotifications() {
  const accessToken = useAuthStore((state) => state.accessToken);
  const qc = useQueryClient();
  const navigationReady = Boolean(useRootNavigationState()?.key);
  const pathname = usePathname();
  const response = Notifications.useLastNotificationResponse();
  const handled = useRef<Notifications.NotificationResponse | null>(null);
  const { data: viewer } = useQuery<{ id: string }>({
    queryKey: ['me'], queryFn: ResourcesApi.usersMe, enabled: Boolean(accessToken),
  });

  useEffect(() => {
    Notifications.setNotificationHandler({
      handleNotification: async () => ({
        shouldShowBanner: false,
        shouldShowList: false,
        shouldPlaySound: false,
        shouldSetBadge: false,
      }),
    });
    return () => Notifications.setNotificationHandler(null);
  }, []);

  useEffect(() => {
    if (!accessToken) {
      void Notifications.dismissAllNotificationsAsync().catch(() => {});
      return;
    }

    const sync = (deviceToken?: Notifications.DevicePushToken) => {
      // Retry on the next foreground transition if offline or APNs isn't ready yet.
      void registerIosPushDevice(deviceToken).catch(() => {});
    };
    sync();
    const appState = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    const tokenListener = Notifications.addPushTokenListener(sync);
    const notificationListener = Notifications.addNotificationReceivedListener((notification) => {
      void qc.invalidateQueries({ queryKey: ['notifications'] });
      if (notification.request.content.data?.kind === 'connection_request') {
        void qc.invalidateQueries({ queryKey: incomingConnectionRequestsKey });
      }
    });
    return () => {
      appState.remove();
      tokenListener.remove();
      notificationListener.remove();
    };
  }, [accessToken, qc]);

  useEffect(() => {
    if (!navigationReady || !response || handled.current === response || (accessToken && !viewer)) return;
    handled.current = response;
    Notifications.clearLastNotificationResponse();
    if (!accessToken || !viewer || response.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;

    const destination = notificationDestination(response.notification.request.content.data, viewer.id);
    if (destination && destination.path !== pathname) router.push(destination.href);
    else if (destination?.path === '/grow') router.setParams({ section: 'requests' });
  }, [navigationReady, response, accessToken, viewer, pathname]);

  return null;
}

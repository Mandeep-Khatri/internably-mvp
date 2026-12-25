import Constants from 'expo-constants';
import * as Notifications from 'expo-notifications';
import { Linking } from 'react-native';
import { useAuthStore } from '../store/auth-store';
import { api } from './client';

export async function registerIosPushDevice(devicePushToken?: Notifications.DevicePushToken) {
  const session = useAuthStore.getState().accessToken;
  if (!session || !(await Notifications.getPermissionsAsync()).granted) return;

  const projectId = Constants.expoConfig?.extra?.eas?.projectId ?? Constants.easConfig?.projectId;
  if (!projectId) throw new Error('Push notifications are missing a project ID');
  const { data: token } = await Notifications.getExpoPushTokenAsync({ projectId, devicePushToken });
  if (useAuthStore.getState().accessToken !== session) return;
  await api.post('/notifications/push-device', { token, platform: 'ios' });
}

export async function manageIosPushPermission() {
  const permission = await Notifications.getPermissionsAsync();
  if (permission.granted || !permission.canAskAgain) {
    await Linking.openSettings();
    return;
  }
  await requestIosPushAlerts();
}

export async function promptIosPushPermissionAfterSetup() {
  const session = useAuthStore.getState().accessToken;
  if (!session) return;

  const permission = await Notifications.getPermissionsAsync();
  if (permission.granted || !permission.canAskAgain || useAuthStore.getState().accessToken !== session) return;

  await requestIosPushAlerts();
}

async function requestIosPushAlerts() {
  const session = useAuthStore.getState().accessToken;
  if (!session) return;

  const result = await Notifications.requestPermissionsAsync({ ios: { allowAlert: true, allowSound: true } });
  if (result.granted && useAuthStore.getState().accessToken === session) await registerIosPushDevice();
}

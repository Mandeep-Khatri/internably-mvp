import { beforeEach, describe, expect, it, jest } from '@jest/globals';
import * as Notifications from 'expo-notifications';
import { Linking } from 'react-native';
import { useAuthStore } from '../store/auth-store';
import { api } from './client';
import { manageIosPushPermission, promptIosPushPermissionAfterSetup, registerIosPushDevice } from './push-notifications';

jest.mock('expo-constants', () => ({ expoConfig: { extra: { eas: { projectId: 'internably-project' } } } }));
jest.mock('expo-notifications', () => ({
  getPermissionsAsync: jest.fn(), requestPermissionsAsync: jest.fn(), getExpoPushTokenAsync: jest.fn(),
}));
jest.mock('react-native', () => ({ Linking: { openSettings: jest.fn() } }));
jest.mock('../store/auth-store', () => ({ useAuthStore: { getState: jest.fn() } }));
jest.mock('./client', () => ({ api: { post: jest.fn() } }));

describe('iPhone push device registration', () => {
  const permissions = jest.mocked(Notifications.getPermissionsAsync);
  const expoToken = jest.mocked(Notifications.getExpoPushTokenAsync);
  const state = jest.mocked(useAuthStore.getState);
  const deviceToken = { type: 'ios', data: 'native-device' } as Notifications.DevicePushToken;
  const granted = { granted: true, canAskAgain: true } as Notifications.NotificationPermissionsStatus;
  const token = { type: 'expo', data: 'ExpoPushToken[device]' } as const;

  beforeEach(() => {
    jest.resetAllMocks();
    state.mockReturnValue({ accessToken: 'access' } as ReturnType<typeof state>);
  });

  it('registers a granted device against the Internably Expo project', async () => {
    permissions.mockResolvedValueOnce(granted);
    expoToken.mockResolvedValueOnce(token);
    await registerIosPushDevice(deviceToken);
    expect(expoToken).toHaveBeenCalledWith({ projectId: 'internably-project', devicePushToken: deviceToken });
    expect(api.post).toHaveBeenCalledWith('/notifications/push-device', { token: token.data, platform: 'ios' });
  });

  it('does not request permission during background device registration', async () => {
    permissions.mockResolvedValueOnce({ ...granted, granted: false });
    await registerIosPushDevice();
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(expoToken).not.toHaveBeenCalled();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('requests alerts after setup and registers the device after permission is granted', async () => {
    permissions.mockResolvedValueOnce({ ...granted, granted: false }).mockResolvedValueOnce(granted);
    jest.mocked(Notifications.requestPermissionsAsync).mockResolvedValueOnce(granted);
    expoToken.mockResolvedValueOnce(token);

    await promptIosPushPermissionAfterSetup();

    expect(Notifications.requestPermissionsAsync).toHaveBeenCalledWith({ ios: { allowAlert: true, allowSound: true } });
    expect(api.post).toHaveBeenCalledWith('/notifications/push-device', { token: token.data, platform: 'ios' });
  });

  it('does not prompt or open Settings after setup if the device already has a decision', async () => {
    permissions.mockResolvedValueOnce(granted)
      .mockResolvedValueOnce({ ...granted, granted: false, canAskAgain: false });

    await promptIosPushPermissionAfterSetup();
    await promptIosPushPermissionAfterSetup();

    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
    expect(Linking.openSettings).not.toHaveBeenCalled();
  });

  it('does not register an old session if the user signs out during token acquisition', async () => {
    permissions.mockResolvedValueOnce(granted);
    expoToken.mockImplementationOnce(async () => {
      state.mockReturnValue({ accessToken: null } as ReturnType<typeof state>);
      return token;
    });
    await registerIosPushDevice();
    expect(api.post).not.toHaveBeenCalled();
  });

  it('opens iPhone settings if the system will not prompt again', async () => {
    permissions.mockResolvedValueOnce({ ...granted, granted: false, canAskAgain: false });
    await manageIosPushPermission();
    expect(Linking.openSettings).toHaveBeenCalledTimes(1);
    expect(Notifications.requestPermissionsAsync).not.toHaveBeenCalled();
  });
});

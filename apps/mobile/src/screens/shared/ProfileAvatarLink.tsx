import { Avatar } from '@internably/ui/src';
import { router } from 'expo-router';
import { Keyboard, Pressable } from 'react-native';

export default function ProfileAvatarLink({
  userId, name, uri, size, disabled, onBeforeOpen,
}: {
  userId?: string | null;
  name: string;
  uri?: string | null;
  size: number;
  disabled?: boolean;
  onBeforeOpen?: () => void;
}) {
  const avatar = <Avatar name={name} uri={uri} size={size} />;
  if (!userId) return avatar;

  return (
    <Pressable
      accessibilityRole="link"
      accessibilityLabel={`Open ${name}’s profile`}
      accessibilityState={{ disabled }}
      disabled={disabled}
      hitSlop={Math.max(0, (44 - size) / 2)}
      onPress={() => {
        Keyboard.dismiss();
        onBeforeOpen?.();
        router.push({ pathname: '/profile/[id]', params: { id: userId } });
      }}
    >
      {avatar}
    </Pressable>
  );
}

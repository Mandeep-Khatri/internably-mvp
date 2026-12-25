import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Feather } from '@expo/vector-icons';
import { Redirect } from 'expo-router';
import React, { useState } from 'react';
import { Image, Platform, Pressable, StyleSheet, Switch, Text, TextInput, View, type TextInputProps } from 'react-native';
import { colors, radius, spacing } from '@internably/ui/src';
import { api } from '@/api/client';
import { promptIosPushPermissionAfterSetup } from '@/api/push-notifications';
import { useAuthStore } from '@/store/auth-store';
import SplashScreen from '../splash/SplashScreen';
import ScreenContainer from '../shared/ScreenContainer';
import BioCharacterCount, { BIO_CHARACTER_LIMIT } from '../shared/BioCharacterCount';
import ProfileSetupUnavailable from './ProfileSetupUnavailable';
import { hasCompletedProfileSetup, profileSetupRoute, type ProfileSetupAccount } from './profile-setup';
import { PROFILE_SETUP_QUERY_KEY, useProfileSetup } from './useProfileSetup';

export default function OnboardingScreen() {
  const signedIn = useAuthStore((s) => Boolean(s.accessToken));
  const setup = useProfileSetup(signedIn);
  const route = profileSetupRoute(signedIn, setup);
  if (route === 'sign-in') return <Redirect href="/(auth)/sign-in" />;
  if (route === 'home') return <Redirect href="/(tabs)/home" />;
  if (route === 'retry') return <ProfileSetupUnavailable retry={() => { void setup.refetch(); }} checking={setup.isFetching} />;
  if (!setup.data) return <SplashScreen />;
  return <ProfileSetupForm key={setup.data.id} account={setup.data} />;
}

function ProfileSetupForm({ account }: { account: ProfileSetupAccount }) {
  const { profile } = account;
  const [headline, setHeadline] = useState(profile.headline ?? '');
  const [bio, setBio] = useState(profile.bio ?? '');
  const [school, setSchool] = useState(profile.school?.name ?? '');
  const [major, setMajor] = useState(profile.major ?? '');
  const [graduationYear, setGraduationYear] = useState(String(profile.graduationYear ?? 2027));
  const [city, setCity] = useState(profile.city ?? '');
  const [internshipCompany, setInternshipCompany] = useState(profile.company?.name ?? '');
  const [openToNetwork, setOpenToNetwork] = useState(profile.openToNetwork ?? true);
  const [openToInternship, setOpenToInternship] = useState(profile.openToInternship ?? true);
  const [error, setError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const profileFields = [headline, bio, school, major, graduationYear, city, internshipCompany];
  const filledFields = profileFields.filter((field) => field.trim()).length;
  const bioEdited = bio !== (profile.bio ?? '');
  const bioLength = [...bio].length;
  const bioTooLong = bioEdited && bioLength > BIO_CHARACTER_LIMIT;

  const mutation = useMutation({
    mutationFn: async () => {
      setError(null);
      const year = Number(graduationYear);
      if (!/^\d{4}$/.test(graduationYear.trim()) || year < 2024 || year > 2035) {
        throw new Error('Enter a graduation year between 2024 and 2035.');
      }
      const { data } = await api.patch<ProfileSetupAccount | null>('/users/me', {
        headline: headline.trim(),
        bio: bioEdited ? bio.trim() : undefined,
        school: school.trim(),
        major: major.trim(),
        graduationYear: year,
        city: city.trim(),
        internshipCompany: internshipCompany.trim(),
        openToNetwork,
        openToInternship,
      });
      if (!data?.profile || data.id !== account.id || !hasCompletedProfileSetup(data.profile)) {
        throw new Error('Unable to confirm that your profile was saved. Please try again.');
      }
      return data;
    },
    onSuccess: async (updated) => {
      await Promise.all([
        queryClient.cancelQueries({ queryKey: PROFILE_SETUP_QUERY_KEY }),
        queryClient.cancelQueries({ queryKey: ['me'] }),
      ]);
      const current = queryClient.getQueryData<ProfileSetupAccount>(PROFILE_SETUP_QUERY_KEY);
      if (!useAuthStore.getState().accessToken || current?.id !== updated.id) return;
      queryClient.setQueryData(['me'], updated);
      queryClient.setQueryData(PROFILE_SETUP_QUERY_KEY, updated);
      if (Platform.OS === 'ios') {
        void promptIosPushPermissionAfterSetup().catch(() => {});
      }
    },
    onError: (e: unknown) => {
      const err = e as { response?: { data?: { message?: string | string[] } }; message?: string };
      const msg = err.response?.data?.message ?? err.message;
      setError(Array.isArray(msg) ? msg.join(', ') : msg ?? 'Unable to save profile.');
    },
  });

  return (
    <ScreenContainer noPadding>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Profile Setup</Text>
      </View>
      <View
        accessibilityRole="progressbar"
        accessibilityLabel="Profile fields filled"
        accessibilityValue={{ min: 0, max: profileFields.length, now: filledFields }}
        style={styles.progressTrack}
      >
        <View style={[styles.progressFill, { width: `${100 * filledFields / profileFields.length}%` }]} />
      </View>
      <View style={styles.content}>
        <View style={styles.intro}>
          <Text accessibilityRole="header" style={styles.title}>Complete your profile</Text>
          <Text style={styles.description}>Tell us a little about yourself and start connecting with your community.</Text>
          <View style={styles.photoBlock}>
            <View style={styles.profileMark} accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
              {profile.avatarUrl ? (
                <Image source={{ uri: profile.avatarUrl }} style={styles.profileImage} />
              ) : (
                <Feather name="camera" size={30} color={colors.primary} />
              )}
            </View>
            <Text style={styles.photoCaption}>{profile.avatarUrl ? 'Profile photo' : 'Add a photo after setup'}</Text>
          </View>
        </View>

        <View style={styles.fields}>
          <SetupField label="Headline" placeholder="e.g. Computer Science Student" value={headline} onChangeText={setHeadline} />
          <View>
            <SetupField label="Bio" placeholder="Tell us about yourself" value={bio} onChangeText={setBio} multiline />
            <BioCharacterCount count={bioLength} edited={bioEdited} />
          </View>
          <SetupField label="School" placeholder="Enter your university" value={school} onChangeText={setSchool} />
          <SetupField label="Major" placeholder="Enter your major" value={major} onChangeText={setMajor} />
          <SetupField label="Graduation year" placeholder="e.g. 2027" keyboardType="number-pad" value={graduationYear} onChangeText={setGraduationYear} />
          <SetupField label="City" placeholder="Enter your city" value={city} onChangeText={setCity} />
          <SetupField label="Internship/Company" optional placeholder="Add company or internship" value={internshipCompany} onChangeText={setInternshipCompany} />
        </View>

        <View style={styles.preferences}>
          <SetupPreference icon="users" label="Open to networking" description="Connect with other students" value={openToNetwork} onChange={setOpenToNetwork} />
          <SetupPreference icon="briefcase" label="Open to internships" description="Discover career opportunities" value={openToInternship} onChange={setOpenToInternship} />
        </View>

        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: mutation.isPending || bioTooLong, busy: mutation.isPending }}
          onPress={() => mutation.mutate()}
          disabled={mutation.isPending || bioTooLong}
          style={({ pressed }) => [styles.button, (pressed || mutation.isPending || bioTooLong) && styles.buttonDimmed]}
        >
          <Text style={styles.buttonText}>{mutation.isPending ? 'Saving…' : 'Complete Profile'}</Text>
        </Pressable>
      </View>
    </ScreenContainer>
  );
}

function SetupField({ label, optional, multiline, ...props }: Omit<TextInputProps, 'style'> & { label: string; optional?: boolean }) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}{optional && <Text style={styles.optional}> (optional)</Text>}</Text>
      <TextInput
        {...props}
        accessibilityLabel={optional ? label + ', optional' : label}
        multiline={multiline}
        placeholderTextColor={colors.muted}
        style={[styles.input, multiline && styles.multiline]}
      />
    </View>
  );
}

function SetupPreference({ icon, label, description, value, onChange }: {
  icon: 'users' | 'briefcase';
  label: string;
  description: string;
  value: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <View style={styles.switchRow}>
      <Feather name={icon} color={colors.primary} size={21} />
      <View style={styles.switchCopy}>
        <Text style={styles.switchLabel}>{label}</Text>
        <Text style={styles.switchDescription}>{description}</Text>
      </View>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} trackColor={{ true: colors.primary }} />
    </View>
  );
}

const fontFamily = Platform.select({ ios: 'System', android: 'sans-serif', default: 'system-ui' });

const styles = StyleSheet.create({
  header: { alignItems: 'center', justifyContent: 'center', minHeight: 48, paddingHorizontal: spacing.lg, paddingVertical: spacing.sm },
  headerTitle: { fontFamily, fontWeight: '600', fontSize: 17, lineHeight: 22, color: colors.text },
  progressTrack: { alignSelf: 'center', width: '100%', maxWidth: 520, height: 6, borderRadius: radius.pill, backgroundColor: colors.border, overflow: 'hidden' },
  progressFill: { height: '100%', backgroundColor: colors.primary, borderRadius: radius.pill },
  content: { alignSelf: 'center', width: '100%', maxWidth: 520, paddingHorizontal: spacing.md, paddingTop: spacing.md, paddingBottom: spacing.xl },
  intro: { marginBottom: spacing.md },
  title: { fontFamily, fontSize: 30, lineHeight: 36, fontWeight: '700', letterSpacing: -0.8, color: colors.text },
  description: { fontFamily, fontSize: 15, lineHeight: 22, color: colors.muted, marginTop: spacing.xs },
  photoBlock: { marginTop: spacing.sm, alignItems: 'center', gap: spacing.xs },
  profileMark: { width: 72, height: 72, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.pill, overflow: 'hidden' },
  profileImage: { width: '100%', height: '100%' },
  photoCaption: { fontFamily, fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.primary, textAlign: 'center' },
  fields: { gap: 9 },
  field: { gap: 3 },
  label: { fontFamily, fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.text },
  optional: { fontWeight: '400', color: colors.muted },
  input: { fontFamily, fontSize: 16, lineHeight: 21, color: colors.text, minHeight: 44, paddingHorizontal: spacing.md, paddingVertical: 9, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
  multiline: { minHeight: 52, textAlignVertical: 'top' },
  preferences: { marginTop: spacing.lg, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  switchRow: {
    gap: spacing.md,
    minHeight: 56,
    paddingVertical: spacing.xs,
    flexDirection: 'row',
    alignItems: 'center',
  },
  switchCopy: { flex: 1 },
  switchLabel: { fontFamily, fontSize: 15, lineHeight: 21, fontWeight: '600', color: colors.text },
  switchDescription: { fontFamily, fontSize: 13, lineHeight: 18, color: colors.muted },
  button: { marginTop: spacing.lg, minHeight: 52, padding: spacing.sm, borderRadius: radius.md, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  buttonDimmed: { opacity: 0.68 },
  buttonText: { fontFamily, fontSize: 19, lineHeight: 25, fontWeight: '700', color: colors.surface },
  error: { fontFamily, fontSize: 14, lineHeight: 20, color: '#B42318', marginTop: spacing.sm, fontWeight: '600' },
});

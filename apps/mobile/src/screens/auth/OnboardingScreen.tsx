import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Redirect } from 'expo-router';
import React, { useState } from 'react';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { Button, Input, colors, spacing } from '@internably/ui/src';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/auth-store';
import SplashScreen from '../splash/SplashScreen';
import ScreenContainer from '../shared/ScreenContainer';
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

  const mutation = useMutation({
    mutationFn: async () => {
      setError(null);
      const year = Number(graduationYear);
      if (!/^\d{4}$/.test(graduationYear.trim()) || year < 2024 || year > 2035) {
        throw new Error('Enter a graduation year between 2024 and 2035.');
      }
      const { data } = await api.patch<ProfileSetupAccount | null>('/users/me', {
        headline: headline.trim(),
        bio: bio.trim(),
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
    },
    onError: (e: unknown) => {
      const err = e as { response?: { data?: { message?: string | string[] } }; message?: string };
      const msg = err.response?.data?.message ?? err.message;
      setError(Array.isArray(msg) ? msg.join(', ') : msg ?? 'Unable to save profile.');
    },
  });

  return (
    <ScreenContainer>
      <Text style={styles.title}>Complete your profile</Text>

      <Input placeholder="Headline" value={headline} onChangeText={setHeadline} />
      <Input placeholder="Bio" value={bio} onChangeText={setBio} multiline />
      <Input placeholder="School" value={school} onChangeText={setSchool} />
      <Input placeholder="Major" value={major} onChangeText={setMajor} />
      <Input placeholder="Graduation year" keyboardType="number-pad" value={graduationYear} onChangeText={setGraduationYear} />
      <Input placeholder="City" value={city} onChangeText={setCity} />
      <Input placeholder="Internship/Company" value={internshipCompany} onChangeText={setInternshipCompany} />

      <View style={styles.switchRow}>
        <Text style={styles.switchLabel}>Open to network</Text>
        <Switch value={openToNetwork} onValueChange={setOpenToNetwork} trackColor={{ true: colors.primary }} />
      </View>
      <View style={styles.switchRow}>
        <Text style={styles.switchLabel}>Open to internship</Text>
        <Switch value={openToInternship} onValueChange={setOpenToInternship} trackColor={{ true: colors.primary }} />
      </View>

      {!!error && <Text style={styles.error}>{error}</Text>}

      <Button
        title={mutation.isPending ? 'Saving...' : 'Finish Onboarding'}
        onPress={() => mutation.mutate()}
        disabled={mutation.isPending}
        style={styles.button}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: 42,
    lineHeight: 46,
    fontWeight: '900',
    marginBottom: spacing.md,
  },
  switchRow: {
    marginTop: spacing.sm,
    paddingVertical: 8,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  switchLabel: {
    color: colors.text,
    fontSize: 16,
    lineHeight: 22,
    fontWeight: '700',
  },
  button: {
    marginTop: spacing.lg,
  },
  error: {
    color: '#B42318',
    marginTop: 8,
    fontWeight: '600',
  },
});

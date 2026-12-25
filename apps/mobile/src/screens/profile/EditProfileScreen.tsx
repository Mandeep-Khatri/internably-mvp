import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useEffect, useState } from 'react';
import { router } from 'expo-router';
import { StyleSheet, Text, View } from 'react-native';
import { Button, Input, colors, spacing } from '@internably/ui/src';
import { api } from '@/api/client';
import ScreenContainer from '../shared/ScreenContainer';
import BioCharacterCount, { BIO_CHARACTER_LIMIT } from '../shared/BioCharacterCount';

type ProfileState = {
  firstName: string;
  lastName: string;
  headline: string;
  pronouns: string;
  bio: string;
  city: string;
  school: string;
  major: string;
  internshipCompany: string;
  interests: string;
  portfolioUrl: string;
};

export default function EditProfileScreen() {
  const queryClient = useQueryClient();
  const meQuery = useQuery({
    queryKey: ['me'],
    queryFn: async () => (await api.get('/users/me')).data,
    refetchOnMount: 'always',
  });

  const [form, setForm] = useState<ProfileState>({
    firstName: '',
    lastName: '',
    headline: '',
    pronouns: '',
    bio: '',
    city: '',
    school: '',
    major: '',
    internshipCompany: '',
    interests: '',
    portfolioUrl: '',
  });

  useEffect(() => {
    const profile = meQuery.data?.profile;
    if (!profile) return;
    setForm({
      firstName: profile.firstName ?? '',
      lastName: profile.lastName ?? '',
      headline: profile.headline ?? '',
      pronouns: profile.pronouns ?? '',
      bio: profile.bio ?? '',
      city: profile.city ?? '',
      school: profile.school?.name ?? '',
      major: profile.major ?? '',
      internshipCompany: profile.company?.name ?? profile.internshipCompany ?? '',
      interests: Array.isArray(profile.interests)
        ? profile.interests
            .map((item: unknown) => {
              if (typeof item === 'string') return item;
              if (item && typeof item === 'object') {
                const maybe = item as {
                  name?: string;
                  label?: string;
                  title?: string;
                  interest?: { name?: string | null } | null;
                };
                return maybe.name ?? maybe.label ?? maybe.title ?? maybe.interest?.name ?? '';
              }
              return '';
            })
            .filter((value: string) => Boolean(value))
            .join(', ')
        : '',
      portfolioUrl: profile.linkedinUrl ?? '',
    });
  }, [meQuery.data]);

  const bioEdited = form.bio !== (meQuery.data?.profile?.bio ?? '');
  const bioLength = [...form.bio].length;
  const bioTooLong = bioEdited && bioLength > BIO_CHARACTER_LIMIT;

  const mutation = useMutation({
    mutationFn: async () =>
      api.patch('/users/me', {
        firstName: form.firstName,
        lastName: form.lastName,
        headline: form.headline,
        pronouns: form.pronouns,
        bio: bioEdited ? form.bio : undefined,
        city: form.city,
        school: form.school.trim() || undefined,
        major: form.major,
        internshipCompany: form.internshipCompany,
        interests: form.interests
          .split(',')
          .map((interest) => interest.trim())
          .filter(Boolean),
        linkedinUrl: form.portfolioUrl.trim() || null,
      }),
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['me'] });
      router.back();
    },
  });

  return (
    <ScreenContainer>
      <Text style={styles.title}>Edit Profile</Text>
      <Input label="First Name" value={form.firstName} onChangeText={(v) => setForm((p) => ({ ...p, firstName: v }))} />
      <Input label="Last Name" value={form.lastName} onChangeText={(v) => setForm((p) => ({ ...p, lastName: v }))} />
      <Input label="University" value={form.school} onChangeText={(v) => setForm((p) => ({ ...p, school: v }))} />
      <Input label="Headline" value={form.headline} onChangeText={(v) => setForm((p) => ({ ...p, headline: v }))} />
      <Input label="Pronouns (He/Him, She/Her)" value={form.pronouns} onChangeText={(v) => setForm((p) => ({ ...p, pronouns: v }))} />
      <View style={styles.bioField}>
        <Input label="Bio" accessibilityLabel="Bio" value={form.bio} onChangeText={(v) => setForm((p) => ({ ...p, bio: v }))} multiline style={styles.multi} />
        <BioCharacterCount count={bioLength} edited={bioEdited} />
      </View>
      <Input label="City" value={form.city} onChangeText={(v) => setForm((p) => ({ ...p, city: v }))} />
      <Input label="Major" value={form.major} onChangeText={(v) => setForm((p) => ({ ...p, major: v }))} />
      <Input
        label="Internship / Company"
        value={form.internshipCompany}
        onChangeText={(v) => setForm((p) => ({ ...p, internshipCompany: v }))}
      />
      <Input
        label="Portfolio / Link"
        value={form.portfolioUrl}
        onChangeText={(v) => setForm((p) => ({ ...p, portfolioUrl: v }))}
        autoCapitalize="none"
      />
      <Input label="Interests (comma separated)" value={form.interests} onChangeText={(v) => setForm((p) => ({ ...p, interests: v }))} />

      <Button
        title={mutation.isPending ? 'Saving...' : 'Save Profile'}
        onPress={() => mutation.mutate()}
        disabled={mutation.isPending || bioTooLong}
        style={styles.saveBtn}
      />
    </ScreenContainer>
  );
}

const styles = StyleSheet.create({
  title: {
    color: colors.text,
    fontSize: 40,
    lineHeight: 44,
    fontWeight: '900',
    marginBottom: spacing.md,
  },
  multi: {
    minHeight: 96,
    textAlignVertical: 'top',
    paddingTop: spacing.sm,
  },
  bioField: {
    marginBottom: spacing.sm,
  },
  saveBtn: {
    marginTop: spacing.md,
  },
});

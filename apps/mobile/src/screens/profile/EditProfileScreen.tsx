import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import React, { useState } from 'react';
import { router } from 'expo-router';
import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { Button, Input, colors, spacing } from '@internably/ui/src';
import { api } from '@/api/client';
import {
  GRADUATION_YEAR_ERROR, REQUIRED_PROFILE_LABELS, missingRequiredProfileFields, parseGraduationYear,
  parseInterestInput, profileInterests, requiredProfileFieldError, type RequiredProfileField,
} from '@/lib/profile-fields';
import ScreenContainer from '../shared/ScreenContainer';
import BioCharacterCount, { BIO_CHARACTER_LIMIT } from '../shared/BioCharacterCount';

type ProfileState = {
  firstName: string;
  lastName: string;
  headline: string;
  pronouns: string;
  bio: string;
  city: string;
  hometown: string;
  school: string;
  major: string;
  graduationYear: string;
  internshipCompany: string;
  interests: string;
  portfolioUrl: string;
};

type EditableProfile = {
  firstName?: string | null;
  lastName?: string | null;
  headline?: string | null;
  pronouns?: string | null;
  bio?: string | null;
  city?: string | null;
  hometown?: string | null;
  school?: { name?: string | null } | null;
  major?: string | null;
  graduationYear?: number | null;
  setupCompleted?: boolean;
  company?: { name?: string | null } | null;
  internshipCompany?: string | null;
  interests?: unknown[] | null;
  linkedinUrl?: string | null;
};

function optionalText(value: string | undefined) {
  return value === undefined ? undefined : value.trim() || null;
}

export default function EditProfileScreen() {
  const meQuery = useQuery<{ id: string; profile?: EditableProfile | null }>({
    queryKey: ['me'],
    queryFn: async () => (await api.get('/users/me')).data,
    refetchOnMount: 'always',
  });

  if (!meQuery.data?.profile) {
    return (
      <ScreenContainer>
        <Text style={styles.title}>Edit Profile</Text>
        {meQuery.isFetching || meQuery.isPending ? <ActivityIndicator color={colors.primary} accessibilityLabel="Loading profile" /> : (
          <>
            <Text>Couldn’t load your profile.</Text>
            <Button title="Try again" onPress={() => { void meQuery.refetch(); }} />
          </>
        )}
      </ScreenContainer>
    );
  }

  return <EditProfileForm key={meQuery.data.id} profile={meQuery.data.profile} />;
}

function EditProfileForm({ profile }: { profile: EditableProfile }) {
  const queryClient = useQueryClient();
  const [edits, setEdits] = useState<Partial<ProfileState>>({});
  const [attemptedSave, setAttemptedSave] = useState(false);
  const saved: ProfileState = {
    firstName: profile.firstName ?? '',
    lastName: profile.lastName ?? '',
    headline: profile.headline ?? '',
    pronouns: profile.pronouns ?? '',
    bio: profile.bio ?? '',
    city: profile.city ?? '',
    hometown: profile.hometown ?? '',
    school: profile.school?.name ?? '',
    major: profile.major ?? '',
    graduationYear: profile.graduationYear?.toString() ?? '',
    internshipCompany: profile.company?.name ?? profile.internshipCompany ?? '',
    interests: profileInterests(profile.interests).join(', '),
    portfolioUrl: profile.linkedinUrl ?? '',
  };
  const form = { ...saved, ...edits };
  const missingFields = missingRequiredProfileFields(form);

  function setField(field: keyof ProfileState, value: string) {
    setEdits((current) => ({ ...current, [field]: value }));
  }

  function changedValue(field: keyof ProfileState) {
    return form[field] === saved[field] ? undefined : form[field];
  }

  function requiredInput(field: RequiredProfileField) {
    const label = REQUIRED_PROFILE_LABELS[field];
    return {
      label: `${label} *`,
      accessibilityLabel: `${label}, required`,
      value: form[field],
      onChangeText: (value: string) => setField(field, value),
      error: attemptedSave && missingFields.includes(field) ? requiredProfileFieldError(field) : undefined,
    };
  }

  const bioEdited = changedValue('bio') !== undefined;
  const supportsHometown = profile.hometown !== undefined;
  const supportsOptionalGraduationYear = profile.setupCompleted !== undefined;
  const graduationEdited = supportsOptionalGraduationYear && changedValue('graduationYear') !== undefined;
  const graduationYear = parseGraduationYear(form.graduationYear);
  const invalidGraduationYear = graduationEdited && graduationYear === undefined;
  const bioLength = [...form.bio].length;
  const bioTooLong = bioEdited && bioLength > BIO_CHARACTER_LIMIT;

  const mutation = useMutation({
    mutationFn: async () => {
      const interests = changedValue('interests');
      return api.patch('/users/me', {
        firstName: changedValue('firstName')?.trim(),
        lastName: changedValue('lastName')?.trim(),
        headline: changedValue('headline')?.trim(),
        pronouns: changedValue('pronouns')?.trim(),
        bio: changedValue('bio')?.trim(),
        city: optionalText(changedValue('city')),
        hometown: supportsHometown ? optionalText(changedValue('hometown')) : undefined,
        school: optionalText(changedValue('school')),
        major: changedValue('major')?.trim(),
        graduationYear: graduationEdited ? graduationYear : undefined,
        internshipCompany: optionalText(changedValue('internshipCompany')),
        interests: interests === undefined ? undefined : parseInterestInput(interests),
        linkedinUrl: optionalText(changedValue('portfolioUrl')),
        completeSetup: true,
      });
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: ['me'] });
      router.back();
    },
  });

  function saveProfile() {
    setAttemptedSave(true);
    if (missingFields.length) return;
    mutation.mutate();
  }

  const saveError = mutation.error as { response?: { data?: { message?: string | string[] } }; message?: string } | null;
  const saveMessage = saveError?.response?.data?.message ?? saveError?.message;

  return (
    <ScreenContainer>
      <Text style={styles.title}>Edit Profile</Text>
      <Text style={styles.requiredHint}>Fields marked * are required.</Text>
      <Input {...requiredInput('firstName')} />
      <Input {...requiredInput('lastName')} />
      <Input {...requiredInput('school')} />
      <Input {...requiredInput('headline')} />
      <Input {...requiredInput('pronouns')} />
      <View style={styles.bioField}>
        <Input label="Bio" accessibilityLabel="Bio" value={form.bio} onChangeText={(v) => setField('bio', v)} multiline style={styles.multi} />
        <BioCharacterCount count={bioLength} edited={bioEdited} />
      </View>
      <Input {...requiredInput('city')} />
      {supportsHometown && (
        <Input
          label="Hometown or country"
          value={form.hometown}
          maxLength={80}
          onChangeText={(v) => setField('hometown', v)}
        />
      )}
      <Input {...requiredInput('major')} />
      {supportsOptionalGraduationYear && (
        <Input
          label="Graduation year (optional)"
          keyboardType="number-pad"
          value={form.graduationYear}
          onChangeText={(v) => setField('graduationYear', v)}
          error={invalidGraduationYear ? GRADUATION_YEAR_ERROR : undefined}
        />
      )}
      <Input
        label="Internship / Company"
        value={form.internshipCompany}
        onChangeText={(v) => setField('internshipCompany', v)}
      />
      <Input
        label="Portfolio / Link"
        value={form.portfolioUrl}
        onChangeText={(v) => setField('portfolioUrl', v)}
        autoCapitalize="none"
      />
      <Input {...requiredInput('interests')} placeholder="Separate interests with commas" />

      {attemptedSave && missingFields.length > 0 && (
        <Text accessibilityRole="alert" style={styles.error}>Fill in the required fields above.</Text>
      )}
      {!!saveMessage && (
        <Text accessibilityRole="alert" style={styles.error}>{Array.isArray(saveMessage) ? saveMessage.join(' ') : saveMessage}</Text>
      )}
      <Button
        title={mutation.isPending ? 'Saving...' : 'Save Profile'}
        onPress={saveProfile}
        disabled={mutation.isPending || bioTooLong || invalidGraduationYear}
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
  requiredHint: {
    color: colors.muted,
    marginBottom: spacing.sm,
  },
  error: {
    color: '#B42318',
    marginTop: spacing.xs,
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

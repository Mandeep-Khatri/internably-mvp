import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Feather } from '@expo/vector-icons';
import * as ImagePicker from 'expo-image-picker';
import { Redirect } from 'expo-router';
import React, { useState } from 'react';
import { ActivityIndicator, Image, Keyboard, Platform, Pressable, StyleSheet, Switch, Text, TextInput, View, type TextInputProps } from 'react-native';
import { colors, radius, spacing } from '@internably/ui/src';
import { api } from '@/api/client';
import { PhotoUploadError, uploadPhoto } from '@/api/photo-upload';
import { promptIosPushPermissionAfterSetup } from '@/api/push-notifications';
import {
  GRADUATION_YEAR_ERROR, REQUIRED_PROFILE_FIELDS, REQUIRED_PROFILE_LABELS, missingRequiredProfileFields,
  parseGraduationYear, parseInterestInput, profileInterests, requiredProfileFieldError, type RequiredProfileValues,
} from '@/lib/profile-fields';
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
  const savedFirstName = profile.firstName ?? '';
  const firstNameIsUsername = !profile.lastName?.trim() && savedFirstName.trim() === account.username?.trim();
  const [requiredFields, setRequiredFields] = useState<RequiredProfileValues>(() => ({
    firstName: firstNameIsUsername ? '' : savedFirstName,
    lastName: profile.lastName ?? '',
    school: profile.school?.name ?? '',
    headline: profile.headline ?? '',
    pronouns: profile.pronouns ?? '',
    city: profile.city ?? '',
    major: profile.major ?? '',
    interests: profileInterests(profile.interests).join(', '),
  }));
  const [bio, setBio] = useState(profile.bio ?? '');
  const [graduationYear, setGraduationYear] = useState(profile.graduationYear?.toString() ?? '');
  const [internshipCompany, setInternshipCompany] = useState(profile.company?.name ?? '');
  const [openToNetwork, setOpenToNetwork] = useState(profile.openToNetwork ?? true);
  const [openToInternship, setOpenToInternship] = useState(profile.openToInternship ?? true);
  const [attemptedSave, setAttemptedSave] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [photo, setPhoto] = useState<{ asset: ImagePicker.ImagePickerAsset; uploadedUrl?: string }>();
  const [pickingPhoto, setPickingPhoto] = useState(false);
  const [photoError, setPhotoError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const missingFields = missingRequiredProfileFields(requiredFields);
  const filledFields = REQUIRED_PROFILE_FIELDS.length - missingFields.length;
  const bioEdited = bio !== (profile.bio ?? '');
  const bioLength = [...bio].length;
  const bioTooLong = bioEdited && bioLength > BIO_CHARACTER_LIMIT;

  const mutation = useMutation({
    mutationFn: async () => {
      setError(null);
      setPhotoError(null);
      const year = parseGraduationYear(graduationYear);
      if (year === undefined) throw new Error(GRADUATION_YEAR_ERROR);

      let avatarUrl = photo?.uploadedUrl;
      if (photo && !avatarUrl) {
        const { asset } = photo;
        avatarUrl = await uploadPhoto(asset, 'avatar').catch((cause: unknown) => {
          if (cause instanceof PhotoUploadError) throw cause;
          throw new PhotoUploadError('Couldn’t upload the profile photo. Try again or remove the selected photo.');
        });
        setPhoto((current) => current?.asset === asset ? { asset, uploadedUrl: avatarUrl } : current);
      }
      if (!useAuthStore.getState().accessToken || queryClient.getQueryData<ProfileSetupAccount>(PROFILE_SETUP_QUERY_KEY)?.id !== account.id) {
        throw new Error('Sign back in to finish setting up your profile.');
      }
      const { data } = await api.patch<ProfileSetupAccount | null>('/users/me', {
        firstName: requiredFields.firstName.trim(),
        lastName: requiredFields.lastName.trim(),
        school: requiredFields.school.trim(),
        headline: requiredFields.headline.trim(),
        pronouns: requiredFields.pronouns.trim(),
        city: requiredFields.city.trim(),
        major: requiredFields.major.trim(),
        interests: parseInterestInput(requiredFields.interests),
        bio: bioEdited ? bio.trim() : undefined,
        graduationYear: year ?? undefined,
        internshipCompany: internshipCompany.trim() || undefined,
        avatarUrl,
        completeSetup: true,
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
      if (e instanceof PhotoUploadError) {
        setError(e.message);
        return;
      }
      const err = e as { response?: { data?: { message?: string | string[] } }; message?: string };
      const msg = err.response?.data?.message ?? err.message;
      setError(Array.isArray(msg) ? msg.join(', ') : msg ?? 'Unable to save profile.');
    },
  });

  const busy = mutation.isPending || pickingPhoto;
  const photoUri = photo?.asset.uri ?? profile.avatarUrl;
  const photoLabel = photoUri ? 'Change profile photo' : 'Add profile photo';

  async function pickProfilePhoto() {
    if (busy) return;
    Keyboard.dismiss();
    setPickingPhoto(true);
    setPhotoError(null);
    try {
      const selection = await ImagePicker.launchImageLibraryAsync({
        mediaTypes: ['images'],
        allowsEditing: true,
        aspect: [1, 1],
        quality: 0.85,
        preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible,
      });
      if (selection.canceled) return;
      const asset = selection.assets[0];
      if (!asset?.uri) {
        setPhotoError('Couldn’t read that photo. Choose another one.');
        return;
      }
      setPhoto({ asset });
      setError(null);
    } catch {
      setPhotoError('Couldn’t open the photo library. Check photo access and try again.');
    } finally {
      setPickingPhoto(false);
    }
  }

  function submitProfile() {
    if (busy || bioTooLong) return;
    setAttemptedSave(true);
    setError(null);
    if (missingFields.length) return;
    Keyboard.dismiss();
    mutation.mutate();
  }

  return (
    <ScreenContainer noPadding>
      <View style={styles.header}>
        <Text style={styles.headerTitle}>Profile Setup</Text>
      </View>
      <View
        accessibilityRole="progressbar"
        accessibilityLabel="Required profile fields filled"
        accessibilityValue={{ min: 0, max: REQUIRED_PROFILE_FIELDS.length, now: filledFields }}
        style={styles.progressTrack}
      >
        <View style={[styles.progressFill, { width: `${100 * filledFields / REQUIRED_PROFILE_FIELDS.length}%` }]} />
      </View>
      <View style={styles.content}>
        <View style={styles.intro}>
          <Text accessibilityRole="header" style={styles.title}>Complete your profile</Text>
          <Text style={styles.description}>Fields marked * are required.</Text>
          <View style={styles.photoBlock}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={photoUri ? photoLabel : `${photoLabel}, optional`}
              accessibilityState={{ disabled: busy, busy: pickingPhoto }}
              disabled={busy}
              onPress={() => { void pickProfilePhoto(); }}
              style={styles.photoButton}
            >
              <View style={styles.profileMark}>
                {pickingPhoto ? <ActivityIndicator color={colors.primary} /> : photoUri ? (
                  <Image source={{ uri: photoUri }} style={styles.profileImage} />
                ) : (
                  <Feather name="camera" size={30} color={colors.primary} />
                )}
              </View>
              <Text style={styles.photoCaption}>{photoLabel}{!photoUri && <Text style={styles.photoOptional}> (optional)</Text>}</Text>
            </Pressable>
            {photo && (
              <Pressable
                accessibilityRole="button"
                disabled={busy}
                onPress={() => { setPhoto(undefined); setPhotoError(null); setError(null); }}
                style={styles.removePhoto}
              >
                <Text style={styles.photoCaption}>{profile.avatarUrl ? 'Discard new photo' : 'Remove photo'}</Text>
              </Pressable>
            )}
            {!!photoError && <Text accessibilityRole="alert" style={[styles.error, styles.photoError]}>{photoError}</Text>}
          </View>
        </View>

        <View style={styles.fields}>
          {REQUIRED_PROFILE_FIELDS.map((key) => (
            <SetupField
              key={key}
              label={REQUIRED_PROFILE_LABELS[key]}
              placeholder={key === 'interests' ? 'Separate interests with commas' : undefined}
              value={requiredFields[key]}
              editable={!mutation.isPending}
              onChangeText={(value) => setRequiredFields((current) => ({ ...current, [key]: value }))}
              error={attemptedSave && missingFields.includes(key) ? requiredProfileFieldError(key) : undefined}
            />
          ))}
          <View>
            <SetupField label="Bio" optional editable={!mutation.isPending} placeholder="Tell us about yourself" value={bio} onChangeText={setBio} multiline />
            <BioCharacterCount count={bioLength} edited={bioEdited} />
          </View>
          <SetupField label="Graduation year" optional editable={!mutation.isPending} placeholder="e.g. 2027" keyboardType="number-pad" value={graduationYear} onChangeText={setGraduationYear} />
          <SetupField label="Internship/Company" optional editable={!mutation.isPending} placeholder="Add company or internship" value={internshipCompany} onChangeText={setInternshipCompany} />
        </View>

        <View style={styles.preferences}>
          <SetupPreference icon="users" label="Open to networking" description="Connect with other students" value={openToNetwork} disabled={mutation.isPending} onChange={setOpenToNetwork} />
          <SetupPreference icon="briefcase" label="Open to internships" description="Discover career opportunities" value={openToInternship} disabled={mutation.isPending} onChange={setOpenToInternship} />
        </View>

        {attemptedSave && missingFields.length > 0 && (
          <Text accessibilityRole="alert" style={styles.error}>Fill in the required fields above.</Text>
        )}
        {!!error && <Text accessibilityRole="alert" style={styles.error}>{error}</Text>}
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ disabled: busy || bioTooLong, busy: mutation.isPending }}
          onPress={submitProfile}
          disabled={busy || bioTooLong}
          style={({ pressed }) => [styles.button, (pressed || busy || bioTooLong) && styles.buttonDimmed]}
        >
          <Text style={styles.buttonText}>{mutation.isPending ? 'Saving…' : 'Complete Profile'}</Text>
        </Pressable>
      </View>
    </ScreenContainer>
  );
}

function SetupField({ label, optional, multiline, error, ...props }: Omit<TextInputProps, 'style'> & {
  label: string;
  optional?: boolean;
  error?: string;
}) {
  return (
    <View style={styles.field}>
      <Text style={styles.label}>{label}{optional ? <Text style={styles.optional}> (optional)</Text> : ' *'}</Text>
      <TextInput
        {...props}
        accessibilityLabel={`${label}, ${optional ? 'optional' : 'required'}`}
        multiline={multiline}
        placeholderTextColor={colors.muted}
        style={[styles.input, multiline && styles.multiline, error && styles.invalidInput]}
      />
      {!!error && <Text style={styles.error}>{error}</Text>}
    </View>
  );
}

function SetupPreference({ icon, label, description, value, disabled, onChange }: {
  icon: 'users' | 'briefcase';
  label: string;
  description: string;
  value: boolean;
  disabled: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <View style={styles.switchRow}>
      <Feather name={icon} color={colors.primary} size={21} />
      <View style={styles.switchCopy}>
        <Text style={styles.switchLabel}>{label}</Text>
        <Text style={styles.switchDescription}>{description}</Text>
      </View>
      <Switch accessibilityLabel={label} value={value} disabled={disabled} onValueChange={onChange} trackColor={{ true: colors.primary }} />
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
  photoButton: { alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.sm },
  profileMark: { width: 72, height: 72, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.card, borderColor: colors.border, borderWidth: StyleSheet.hairlineWidth, borderRadius: radius.pill, overflow: 'hidden' },
  profileImage: { width: '100%', height: '100%' },
  photoCaption: { fontFamily, fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.primary, textAlign: 'center' },
  photoOptional: { color: colors.muted, fontWeight: '400' },
  removePhoto: { minHeight: 44, paddingHorizontal: spacing.sm, justifyContent: 'center' },
  photoError: { textAlign: 'center' },
  fields: { gap: 9 },
  field: { gap: 3 },
  label: { fontFamily, fontSize: 14, lineHeight: 20, fontWeight: '600', color: colors.text },
  optional: { fontWeight: '400', color: colors.muted },
  input: { fontFamily, fontSize: 16, lineHeight: 21, color: colors.text, minHeight: 44, paddingHorizontal: spacing.md, paddingVertical: 9, backgroundColor: colors.surface, borderWidth: 1, borderColor: colors.border, borderRadius: radius.md },
  multiline: { minHeight: 52, textAlignVertical: 'top' },
  invalidInput: { borderColor: '#B42318' },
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

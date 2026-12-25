export type ProfileSetup = {
  firstName?: string | null;
  lastName?: string | null;
  pronouns?: string | null;
  headline?: string | null;
  bio?: string | null;
  school?: { name?: string | null } | null;
  major?: string | null;
  graduationYear?: number | null;
  city?: string | null;
  company?: { name?: string | null } | null;
  interests?: unknown;
  avatarUrl?: string | null;
  openToNetwork?: boolean;
  openToInternship?: boolean;
  setupCompleted?: boolean;
};

export type ProfileSetupAccount = { id: string; username?: string | null; profile: ProfileSetup };

export function hasCompletedProfileSetup(profile: ProfileSetup) {
  if (profile.setupCompleted === true) return true;

  // Older apps used graduation year to mark setup complete.
  if (typeof profile.graduationYear === 'number' && Number.isInteger(profile.graduationYear) && profile.graduationYear > 0) return true;

  // Preserve older filled-in profiles. School and avatar aren't evidence of setup: signup can populate them.
  return [profile.headline, profile.bio, profile.major, profile.city, profile.company?.name]
    .some((value) => Boolean(value?.trim()));
}

export function profileSetupRoute(
  signedIn: boolean,
  check: { status: 'pending' | 'error' | 'success'; data?: ProfileSetupAccount },
) {
  if (!signedIn) return 'sign-in';
  if (check.status === 'pending') return 'checking';
  if (check.status === 'error' || !check.data?.profile) return 'retry';
  return hasCompletedProfileSetup(check.data.profile) ? 'home' : 'onboarding';
}

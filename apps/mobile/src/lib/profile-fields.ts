type ProfileName = {
  firstName?: string | null;
  lastName?: string | null;
};

export const REQUIRED_PROFILE_LABELS = {
  firstName: 'First name',
  lastName: 'Last name',
  school: 'University',
  headline: 'Headline',
  pronouns: 'Pronouns',
  city: 'City',
  major: 'Major',
  interests: 'Interests',
} as const;

export type RequiredProfileField = keyof typeof REQUIRED_PROFILE_LABELS;
export type RequiredProfileValues = Record<RequiredProfileField, string>;
export const REQUIRED_PROFILE_FIELDS = Object.keys(REQUIRED_PROFILE_LABELS) as RequiredProfileField[];

export function parseInterestInput(value: string) {
  return [...new Set(value.split(',').map((interest) => interest.trim()).filter(Boolean))];
}

export function missingRequiredProfileFields(values: RequiredProfileValues) {
  return REQUIRED_PROFILE_FIELDS.filter((key) => key === 'interests'
    ? parseInterestInput(values.interests).length === 0
    : !values[key].trim());
}

export function requiredProfileFieldError(key: RequiredProfileField) {
  return key === 'interests' ? 'Enter at least one interest.' : `${REQUIRED_PROFILE_LABELS[key]} is required.`;
}

export function profileDisplayName(profile?: ProfileName | null, username?: string | null) {
  const name = [profile?.firstName?.trim(), profile?.lastName?.trim()].filter(Boolean).join(' ');
  return name || username?.trim() || '';
}

export function profileInterests(interests: unknown): string[] {
  if (!Array.isArray(interests)) return [];
  return interests
    .map((value: unknown) => {
      if (typeof value === 'string') return value.trim();
      if (!value || typeof value !== 'object') return '';
      const item = value as {
        name?: string | null;
        label?: string | null;
        title?: string | null;
        interest?: { name?: string | null } | null;
      };
      return [item.name, item.label, item.title, item.interest?.name]
        .find((name) => typeof name === 'string' && name.trim())?.trim() ?? '';
    })
    .filter(Boolean);
}

export const GRADUATION_YEAR_ERROR = 'Enter a graduation year between 2024 and 2035.';

export function parseGraduationYear(value: string): number | null | undefined {
  const text = value.trim();
  if (!text) return null;
  const year = Number(text);
  return /^\d{4}$/.test(text) && year >= 2024 && year <= 2035 ? year : undefined;
}

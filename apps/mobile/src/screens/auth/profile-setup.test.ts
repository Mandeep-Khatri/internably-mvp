import { describe, expect, it } from '@jest/globals';
import { hasCompletedProfileSetup, profileSetupRoute } from './profile-setup';

describe('Profile setup routing', () => {
  it('shows setup on first sign-in even with an inferred school and an existing avatar', () => {
    const data = { id: 'new-account', profile: { school: { name: 'Example University' }, avatarUrl: 'https://example.com/avatar.jpg' } };
    expect(profileSetupRoute(true, { status: 'success', data })).toBe('onboarding');
  });

  it('takes returning users to Home even if they left the optional fields blank', () => {
    const data = { id: 'returning-account', profile: { headline: '', bio: '', school: null, graduationYear: null, setupCompleted: true } };
    expect(profileSetupRoute(true, { status: 'success', data })).toBe('home');
  });

  it('preserves older completed profiles while ignoring blank text', () => {
    expect(hasCompletedProfileSetup({ major: 'Computer Science' })).toBe(true);
    expect(hasCompletedProfileSetup({ graduationYear: 2027 })).toBe(true);
    expect(hasCompletedProfileSetup({ headline: '  ', bio: '', graduationYear: null })).toBe(false);
  });

  it('sends logged-out users to sign-in regardless of a previous account result', () => {
    const data = { id: 'previous-account', profile: { graduationYear: 2027 } };
    expect(profileSetupRoute(false, { status: 'success', data })).toBe('sign-in');
  });

  it('does not mistake an unreachable or missing profile for unfinished setup', () => {
    expect(profileSetupRoute(true, { status: 'pending' })).toBe('checking');
    expect(profileSetupRoute(true, { status: 'error' })).toBe('retry');
    expect(profileSetupRoute(true, { status: 'success' })).toBe('retry');
  });
});

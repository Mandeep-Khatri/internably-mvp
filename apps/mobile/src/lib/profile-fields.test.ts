import { describe, expect, it } from '@jest/globals';
import { REQUIRED_PROFILE_FIELDS, missingRequiredProfileFields, parseInterestInput } from './profile-fields';

describe('required profile fields', () => {
  const fields = {
    firstName: 'Alex',
    lastName: 'Taylor',
    school: 'Example University',
    headline: 'Computer science student',
    pronouns: 'They/them',
    city: 'Huntsville',
    major: 'Computer Science',
    interests: 'Python',
  };

  it.each(REQUIRED_PROFILE_FIELDS)('requires a value for %s', (field) => {
    expect(missingRequiredProfileFields({ ...fields, [field]: ' \t ' })).toEqual([field]);
  });

  it('accepts a single interest and ignores empty or duplicate entries', () => {
    expect(missingRequiredProfileFields({ ...fields, interests: ' , , ' })).toEqual(['interests']);
    expect(missingRequiredProfileFields({ ...fields, interests: ' Python,  ' })).toEqual([]);
    expect(parseInterestInput(' Python, , Python, Java ')).toEqual(['Python', 'Java']);
  });
});

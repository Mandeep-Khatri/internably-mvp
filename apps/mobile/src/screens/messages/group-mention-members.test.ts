import { describe, expect, it } from '@jest/globals';
import { groupMentionMembers, searchGroupMentionMembers } from './group-mention-members';

describe('group mention suggestions', () => {
  it('uses only the group roster and matches real names and usernames', () => {
    const members = groupMentionMembers([
      { user: { id: 'viewer', username: 'me' } },
      { user: { id: 'peer', username: 'bh', profile: { firstName: 'Bryson', lastName: 'Hannah' } } },
      { user: { id: 'other', username: 'casey' } },
      { user: { id: 'missing-username' } },
    ], 'viewer');
    expect(searchGroupMentionMembers(members, '').map((member) => member.id)).toEqual(['peer', 'other']);
    expect(searchGroupMentionMembers(members, 'HANNAH')).toMatchObject([{ name: 'Bryson Hannah', username: 'bh' }]);
    expect(searchGroupMentionMembers(members, 'bh')).toMatchObject([{ id: 'peer' }]);
    expect(searchGroupMentionMembers(members, 'me')).toEqual([]);
    expect(searchGroupMentionMembers(members, 'someone outside the group')).toEqual([]);
  });
});

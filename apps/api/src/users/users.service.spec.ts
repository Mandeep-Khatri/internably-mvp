import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AppleAuthService } from '../auth/apple-auth.service';
import type { PrismaService } from '../prisma/prisma.service';
import { UsersService } from './users.service';

describe('Profile bio updates', () => {
  const existingBio = 'a'.repeat(301);
  const findProfile = jest.fn().mockResolvedValue({ bio: existingBio, interests: [] });
  const update = jest.fn().mockResolvedValue({});
  const profile = { findUnique: findProfile, update };
  const db = { user: { findUnique: jest.fn() }, $transaction: jest.fn((fn) => fn({ profile })) };
  const service = new UsersService(db as unknown as PrismaService, {} as AppleAuthService);

  beforeEach(() => jest.clearAllMocks());

  it.each([undefined, existingBio])('preserves an existing long bio when saving other fields', async (bio) => {
    await service.updateMe('member', { bio, city: 'Huntsville' });

    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ bio: undefined, city: 'Huntsville' }),
    }));
  });

  it('accepts 300 characters including spaces and emoji', async () => {
    const bio = 'a'.repeat(298) + ' 🎓';
    await service.updateMe('member', { bio });

    expect(update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ bio }),
    }));
  });

  it('rejects edits over 300 characters before writing', async () => {
    await expect(service.updateMe('member', { bio: existingBio + '!' }))
      .rejects.toThrow('Bio must be 300 characters or fewer.');
    expect(update).not.toHaveBeenCalled();
  });
});

describe('Peer search', () => {
  it.each(['Alabama A&M', 'Southern Company'])(
    'matches each word in %s against saved university and company names',
    async (query) => {
      const findMany = jest.fn().mockResolvedValue([{ id: 'matching-peer' }]);
      const service = new UsersService({ user: { findMany } } as unknown as PrismaService, {} as AppleAuthService);

      await expect(service.search('viewer', { q: `  ${query}  ` })).resolves.toEqual([{ id: 'matching-peer' }]);
      expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
        where: expect.objectContaining({
          id: { not: 'viewer' },
          isApproved: true,
          isVerified: true,
          blocksInitiated: { none: { blockedId: 'viewer' } },
          blocksReceived: { none: { blockerId: 'viewer' } },
          profile: { is: expect.objectContaining({ openToNetwork: true }) },
          AND: query.split(' ').map((term) => ({
            OR: expect.arrayContaining([
              { profile: { is: { school: { is: { name: { contains: term, mode: 'insensitive' } } } } } },
              { profile: { is: { company: { is: { name: { contains: term, mode: 'insensitive' } } } } } },
            ]),
          })),
        }),
      }));
    },
  );
});

describe('Profile peer lists', () => {
  const user = { findFirst: jest.fn(), findMany: jest.fn(), count: jest.fn() };
  const db = { user, $transaction: jest.fn((fn) => fn({ user })) };
  const service = new UsersService(db as unknown as PrismaService, {} as AppleAuthService);

  const connectedTo = (id: string) => ({ OR: [
    { connectionsA: { some: { userBId: id } } },
    { connectionsB: { some: { userAId: id } } },
  ] });
  const unblockedWith = (id: string) => ({
    blocksInitiated: { none: { blockedId: id } },
    blocksReceived: { none: { blockerId: id } },
  });

  beforeEach(() => jest.clearAllMocks());

  it('requires a visible accepted connection before reading another member’s full peer list', async () => {
    user.findFirst.mockResolvedValueOnce(null);

    await expect(service.profilePeers('viewer', 'profile', false)).rejects.toBeInstanceOf(NotFoundException);
    expect(user.findFirst).toHaveBeenCalledWith({
      where: { id: 'profile', ...unblockedWith('viewer'), ...connectedTo('viewer') },
      select: { id: true },
    });
    expect(user.findMany).not.toHaveBeenCalled();
  });

  it('allows a member to read their own peers without requiring a connection to themselves', async () => {
    user.findFirst.mockResolvedValueOnce({ id: 'viewer' });
    user.findMany.mockResolvedValueOnce([]);

    await expect(service.profilePeers('viewer', 'viewer', false)).resolves.toEqual([]);
    expect(user.findFirst).toHaveBeenCalledWith({
      where: { id: 'viewer', ...unblockedWith('viewer') },
      select: { id: true },
    });
  });

  it('uses the same visibility rules for the full list and its count', async () => {
    const peer = { id: 'peer', username: 'student', profile: { firstName: 'Peer' } };
    user.findFirst.mockResolvedValueOnce({ id: 'profile' }).mockResolvedValueOnce({ id: 'profile' });
    user.findMany.mockResolvedValueOnce([peer]);
    user.count.mockResolvedValueOnce(1).mockResolvedValueOnce(0);

    await expect(service.profilePeers('viewer', 'profile', false)).resolves.toEqual([peer]);
    await expect(service.profileById('viewer', 'profile')).resolves.toMatchObject({
      connectionsCount: 1, mutualConnectionsCount: 0, peerListsEnabled: true,
    });
    const where = {
      ...unblockedWith('viewer'),
      AND: [connectedTo('profile'), unblockedWith('profile'), {
        OR: [{ id: 'viewer' }, connectedTo('viewer'), { profile: { is: { openToNetwork: true } } }],
      }],
    };
    expect(user.count).toHaveBeenNthCalledWith(1, { where });
    expect(user.findMany).toHaveBeenCalledWith({
      where,
      select: {
        id: true,
        username: true,
        profile: { select: { firstName: true, lastName: true, headline: true, avatarUrl: true } },
      },
      orderBy: { username: 'asc' },
    });
    expect(db.$transaction).toHaveBeenCalledWith(expect.any(Function), {
      isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead,
    });
  });

  it('limits mutual peers to members connected to both people and still respects blocks', async () => {
    user.findFirst.mockResolvedValueOnce({ id: 'profile' });
    user.findMany.mockResolvedValueOnce([{ id: 'mutual-peer' }]);

    await expect(service.profilePeers('viewer', 'profile', true)).resolves.toEqual([{ id: 'mutual-peer' }]);
    expect(user.findFirst).toHaveBeenCalledWith({ where: { id: 'profile', ...unblockedWith('viewer') }, select: { id: true } });
    expect(user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { ...unblockedWith('viewer'), AND: [connectedTo('profile'), unblockedWith('profile'), connectedTo('viewer')] },
    }));

    user.findFirst.mockResolvedValueOnce(null);
    await expect(service.profilePeers('viewer', 'profile', true)).rejects.toBeInstanceOf(NotFoundException);
    expect(user.findMany).toHaveBeenCalledTimes(1);
  });
});

describe('required profile fields', () => {
  const prisma = {
    profile: { findUnique: jest.fn(), update: jest.fn() },
    user: { findUnique: jest.fn() },
    school: { upsert: jest.fn() },
    interest: { createMany: jest.fn(), findMany: jest.fn() },
    userInterest: { deleteMany: jest.fn(), createMany: jest.fn() },
    $transaction: jest.fn(),
  };
  const service = new UsersService(prisma as unknown as PrismaService, {} as AppleAuthService);
  const emptyProfile = { id: 'profile-1', firstName: '', lastName: '', school: null, interests: [] };
  const completeDetails = {
    firstName: 'Alex',
    lastName: 'Taylor',
    school: 'Example University',
    headline: 'Computer science student',
    pronouns: 'They/them',
    city: 'Huntsville',
    major: 'Computer Science',
    interests: ['Python'],
  };

  beforeEach(() => {
    jest.resetAllMocks();
    prisma.$transaction.mockImplementation((update) => update(prisma));
    prisma.profile.findUnique.mockResolvedValue(emptyProfile);
  });

  it.each([
    ['firstName', 'First name'],
    ['lastName', 'Last name'],
    ['school', 'University'],
    ['headline', 'Headline'],
    ['pronouns', 'Pronouns'],
    ['city', 'City'],
    ['major', 'Major'],
    ['interests', 'At least one interest'],
  ])('rejects completion when %s contains no value', async (field, label) => {
    await expect(service.updateMe('user-1', {
      ...completeDetails,
      completeSetup: true,
      [field]: field === 'interests' ? [' ', ''] : ' ',
    })).rejects.toMatchObject({ response: { message: [`${label} is required.`] } });
    expect(prisma.profile.update).not.toHaveBeenCalled();
    expect(prisma.school.upsert).not.toHaveBeenCalled();
  });

  it('saves a complete profile with trimmed, deduplicated interests and optional fields omitted', async () => {
    prisma.school.upsert.mockResolvedValue({ id: 'school-1' });
    prisma.interest.findMany.mockResolvedValue([{ id: 'interest-1' }]);

    await service.updateMe('user-1', {
      ...completeDetails,
      completeSetup: true,
      firstName: '  Alex  ',
      interests: [' Python ', '', 'Python'],
    });

    expect(prisma.$transaction).toHaveBeenCalledTimes(1);
    expect(prisma.profile.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ firstName: 'Alex', schoolId: 'school-1', setupCompleted: true, graduationYear: undefined }),
    }));
    expect(prisma.interest.createMany).toHaveBeenCalledWith({ data: [{ name: 'Python' }], skipDuplicates: true });
    expect(prisma.userInterest.createMany).toHaveBeenCalledWith({
      data: [{ userId: 'user-1', profileId: 'profile-1', interestId: 'interest-1' }],
    });
  });

  it('accepts a save that keeps existing required values', async () => {
    prisma.profile.findUnique.mockResolvedValue({
      ...emptyProfile,
      ...completeDetails,
      school: { name: completeDetails.school },
      interests: [{ interest: { name: 'Python' } }],
    });

    await service.updateMe('user-1', { hometown: null, completeSetup: true });

    expect(prisma.profile.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ hometown: null, setupCompleted: true }),
    }));
    expect(prisma.userInterest.deleteMany).not.toHaveBeenCalled();
  });

  it('allows an existing account to change preferences without filling its profile', async () => {
    await service.updateMe('user-1', { openToNetwork: false });
    expect(prisma.profile.update).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ openToNetwork: false }),
    }));
  });

  it('prevents a partial update from clearing a required value that was filled in', async () => {
    prisma.profile.findUnique.mockResolvedValue({
      ...emptyProfile, school: { name: 'Example University' }, interests: [{ interest: { name: 'Python' } }],
    });
    await expect(service.updateMe('user-1', { school: null, interests: [] })).rejects.toMatchObject({
      response: { message: ['University is required.', 'At least one interest is required.'] },
    });
    expect(prisma.profile.update).not.toHaveBeenCalled();
  });
});

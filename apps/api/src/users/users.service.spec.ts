import { NotFoundException } from '@nestjs/common';
import { Prisma } from '@prisma/client';
import type { AppleAuthService } from '../auth/apple-auth.service';
import type { PrismaService } from '../prisma/prisma.service';
import { UsersService } from './users.service';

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

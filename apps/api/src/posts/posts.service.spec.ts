import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { PostsService } from './posts.service';

describe('PostsService feed', () => {
  it('includes regular posts without a connection, plus posts from joined groups, while respecting blocks', async () => {
    const userId = 'viewer';
    const db = {
      post: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'regular-post', authorId: 'another-member', groupId: null, likes: [] },
          { id: 'group-post', authorId: 'group-member', groupId: 'joined-group', likes: [{ userId }] },
        ]),
      },
    };
    const service = new PostsService(db as unknown as PrismaService, {} as NotificationsService);

    await expect(service.feed(userId)).resolves.toEqual([
      { id: 'regular-post', authorId: 'another-member', groupId: null, likedByMe: false },
      { id: 'group-post', authorId: 'group-member', groupId: 'joined-group', likedByMe: true },
    ]);
    expect(db.post.findMany).toHaveBeenCalledWith({
      where: {
        author: {
          blocksInitiated: { none: { blockedId: userId } },
          blocksReceived: { none: { blockerId: userId } },
        },
        OR: [
          { groupId: null },
          { group: { members: { some: { userId } } } },
        ],
      },
      include: {
        author: {
          select: {
            id: true,
            username: true,
            profile: { select: { firstName: true, lastName: true, headline: true, avatarUrl: true } },
          },
        },
        group: true,
        _count: { select: { likes: true, comments: true } },
        likes: { where: { userId }, select: { userId: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  });
});

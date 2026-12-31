import { NotFoundException } from '@nestjs/common';
import { NotificationsService } from '../notifications/notifications.service';
import { PrismaService } from '../prisma/prisma.service';
import { PostsService } from './posts.service';
import { readMentionTokens } from '../common/mentions';

describe('PostsService feed', () => {
  it('includes regular posts without a connection, plus posts from joined groups, while respecting blocks', async () => {
    const userId = 'viewer';
    const db = {
      post: {
        findMany: jest.fn().mockResolvedValue([
          { id: 'regular-post', authorId: 'another-member', groupId: null, likes: [] },
          { id: 'group-post', authorId: 'group-member', groupId: 'joined-group', likes: [{ userId, kind: 'LIKE' }, { userId: 'another-member', kind: 'FIRE' }] },
        ]),
      },
    };
    const service = new PostsService(db as unknown as PrismaService, {} as NotificationsService);

    await expect(service.feed(userId)).resolves.toEqual([
      { id: 'regular-post', authorId: 'another-member', groupId: null, likedByMe: false, myReaction: null, reactionCounts: {} },
      { id: 'group-post', authorId: 'group-member', groupId: 'joined-group', likedByMe: true, myReaction: 'LIKE', reactionCounts: { LIKE: 1, FIRE: 1 } },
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
        likes: { select: { userId: true, kind: true } },
        mentions: {
          where: { user: { blocksInitiated: { none: { blockedId: userId } }, blocksReceived: { none: { blockerId: userId } } } },
          select: {
            offsets: true,
            user: { select: { id: true, username: true, profile: { select: { firstName: true, lastName: true } } } },
          },
        },
      },
      orderBy: { createdAt: 'desc' },
      take: 100,
    });
  });
});

describe('Own posts', () => {
  it('pages only the signed-in author’s posts with a stable cursor for matching timestamps', async () => {
    const createdAt = new Date('2026-12-30T18:00:00.000Z');
    const rows = Array.from({ length: 21 }, (_, index) => ({
      id: `post-${99 - index}`, createdAt, likes: [],
    }));
    const findMany = jest.fn().mockResolvedValueOnce(rows).mockResolvedValueOnce(rows.slice(20));
    const service = new PostsService({ post: { findMany } } as unknown as PrismaService, {} as NotificationsService);

    const first = await service.mine('author');
    expect(first.items).toHaveLength(20);
    expect(first.nextCursor).toBe('2026-12-30T18:00:00.000Z|post-80');
    expect(findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: { authorId: 'author' }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], take: 21,
    }));
    const second = await service.mine('author', first.nextCursor!);
    expect(second.items.map((post) => post.id)).toEqual(['post-79']);
    expect(second.nextCursor).toBeNull();
    expect(findMany).toHaveBeenLastCalledWith(expect.objectContaining({
      where: { authorId: 'author', OR: [{ createdAt: { lt: createdAt } }, { createdAt, id: { lt: 'post-80' } }] },
    }));
    await expect(service.mine('author', 'invalid')).rejects.toThrow('Invalid post cursor');
  });
});

describe('Post mentions', () => {
  it('recognizes handles beside punctuation and ignores addresses and URL paths', () => {
    const content = '🎉 Congrats (@Bnelson.) and @bryson.h! Email me@casey.com or open example.org/@other.';
    expect(readMentionTokens(content)).toEqual([
      { username: 'bnelson.', withoutTrailingPeriods: 'bnelson', offset: content.indexOf('@Bnelson') },
      { username: 'bryson.h', withoutTrailingPeriods: 'bryson.h', offset: content.indexOf('@bryson') },
    ]);
  });

  it('saves repeated tags with one notification per eligible recipient and sends pushes after commit', async () => {
    const content = 'Congrats @bryson and @BRYSON! @private-student';
    const bryson = { id: 'peer', username: 'bryson', profile: { firstName: 'Bryson', lastName: 'Hannah' } };
    const tx = {
      post: { create: jest.fn().mockResolvedValue({ id: 'post', authorId: 'author', content, groupId: null }) },
      user: { findMany: jest.fn().mockResolvedValue([bryson]) },
      postMention: { createMany: jest.fn() },
      notification: { findMany: jest.fn().mockResolvedValue([]) },
    };
    const sendActivityPush = jest.fn();
    const db = { $transaction: async (run: (db: typeof tx) => Promise<unknown>) => {
      const result = await run(tx);
      expect(sendActivityPush).not.toHaveBeenCalled();
      return result;
    } };
    const recordActivity = jest.fn().mockResolvedValue({ userId: 'peer' });
    const service = new PostsService(db as unknown as PrismaService, { recordActivity, sendActivityPush } as unknown as NotificationsService);

    const offsets = [content.indexOf('@bryson'), content.indexOf('@BRYSON')];
    await expect(service.create('author', { content })).resolves.toMatchObject({ mentions: [{ user: bryson, offsets }] });
    expect(tx.user.findMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: { not: 'author' },
        isApproved: true,
        isVerified: true,
        blocksInitiated: { none: { blockedId: 'author' } },
        blocksReceived: { none: { blockerId: 'author' } },
      }),
    }));
    expect(tx.postMention.createMany).toHaveBeenCalledWith({ data: [{ postId: 'post', userId: 'peer', offsets }] });
    expect(recordActivity).toHaveBeenCalledTimes(1);
    expect(recordActivity).toHaveBeenCalledWith(tx, expect.objectContaining({
      userId: 'peer', actorId: 'author', entityId: 'post', type: 'POST_MENTION',
    }));
    expect(sendActivityPush).toHaveBeenCalledWith(
      { userId: 'peer' }, expect.objectContaining({ pushData: { kind: 'post_mention', postId: 'post' } }),
    );
  });

  it('updates mention offsets without notifying the same member again and clears removed tags', async () => {
    const original = { id: 'post', authorId: 'author', content: '@bryson', groupId: null };
    const tx = {
      post: { update: jest.fn().mockResolvedValueOnce({ ...original, content: 'Thanks, @bryson' })
        .mockResolvedValueOnce({ ...original, content: 'Thanks!' }) },
      user: { findMany: jest.fn().mockResolvedValue([{ id: 'peer', username: 'bryson' }]) },
      postMention: { createMany: jest.fn(), deleteMany: jest.fn() },
      notification: { findMany: jest.fn().mockResolvedValue([{ userId: 'peer' }]) },
    };
    const db = { post: { findUnique: jest.fn().mockResolvedValue(original) }, $transaction: (run: (db: typeof tx) => unknown) => run(tx) };
    const recordActivity = jest.fn();
    const service = new PostsService(db as unknown as PrismaService, { recordActivity } as unknown as NotificationsService);
    await service.update('post', 'author', { content: 'Thanks, @bryson' });
    await expect(service.update('post', 'author', { content: 'Thanks!' })).resolves.toMatchObject({ mentions: [] });
    expect(tx.postMention.createMany).toHaveBeenCalledTimes(1);
    expect(tx.postMention.createMany).toHaveBeenCalledWith({ data: [{ postId: 'post', userId: 'peer', offsets: [8] }] });
    expect(tx.postMention.deleteMany).toHaveBeenCalledTimes(2);
    expect(recordActivity).not.toHaveBeenCalled();
  });
});

describe('Content reactions', () => {
  it('pages post reactors in visible posts and filters blocked people in both directions', async () => {
    const reactions = Array.from({ length: 51 }, (_, index) => ({ kind: 'LOVE', user: { id: `student-${index}` } }));
    const findFirst = jest.fn().mockResolvedValue({ likes: reactions });
    const db = { post: { findFirst } };
    const service = new PostsService(db as unknown as PrismaService, {} as NotificationsService);
    const visibleUser = { blocksInitiated: { none: { blockedId: 'viewer' } }, blocksReceived: { none: { blockerId: 'viewer' } } };

    await expect(service.reactions('post', 'viewer', 'previous-student')).resolves.toEqual({
      items: reactions.slice(0, 50), nextCursor: 'student-49',
    });
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: {
        id: 'post', author: visibleUser,
        OR: [{ groupId: null }, { group: { members: { some: { userId: 'viewer' } } } }],
      },
      select: { likes: expect.objectContaining({
        where: { user: visibleUser, userId: { gt: 'previous-student' } }, orderBy: { userId: 'asc' }, take: 51,
      }) },
    }));
  });

  it('lists reaction emoji and people only for a visible comment on the requested post', async () => {
    const reactions = [{ kind: 'FIRE', user: { id: 'student', profile: { firstName: 'Casey' } } }];
    const findFirst = jest.fn().mockResolvedValueOnce({ reactions }).mockResolvedValueOnce(null);
    const db = { comment: { findFirst } };
    const service = new PostsService(db as unknown as PrismaService, {} as NotificationsService);

    await expect(service.commentReactions('post', 'comment', 'viewer')).resolves.toEqual({ items: reactions, nextCursor: null });
    await expect(service.commentReactions('other-post', 'comment', 'viewer')).rejects.toBeInstanceOf(NotFoundException);
    expect(findFirst).toHaveBeenLastCalledWith(expect.objectContaining({
      where: expect.objectContaining({
        id: 'comment', postId: 'other-post', author: expect.objectContaining({ blocksInitiated: expect.anything() }),
        post: expect.objectContaining({ OR: [{ groupId: null }, { group: { members: { some: { userId: 'viewer' } } } }] }),
      }),
    }));
  });

  it('replaces a legacy like on the same post without sending another notification', async () => {
    const like = {
      createMany: jest.fn().mockResolvedValue({ count: 0 }),
      upsert: jest.fn(),
      findMany: jest.fn().mockResolvedValue([{ userId: 'viewer', kind: 'LOVE' }]),
    };
    const create = jest.fn();
    const db = {
      post: { findFirst: jest.fn().mockResolvedValue({ authorId: 'author' }) },
      $transaction: jest.fn((run) => run({ like })),
      like,
    };
    const service = new PostsService(db as unknown as PrismaService, { create } as unknown as NotificationsService);

    await expect(service.react('post', 'viewer', 'LOVE')).resolves.toEqual({
      myReaction: 'LOVE',
      reactionCounts: { LOVE: 1 },
    });
    expect(like.upsert).toHaveBeenCalledWith(expect.objectContaining({
      where: { postId_userId: { postId: 'post', userId: 'viewer' } },
      update: { kind: 'LOVE' },
    }));
    expect(create).not.toHaveBeenCalled();
  });

  it('only removes the caller’s reaction from a comment on the requested post', async () => {
    const findFirst = jest.fn().mockResolvedValue({ id: 'comment' });
    const deleteMany = jest.fn();
    const db = {
      comment: { findFirst },
      commentReaction: { deleteMany, findMany: jest.fn().mockResolvedValue([{ userId: 'peer', kind: 'FIRE' }]) },
    };
    const service = new PostsService(db as unknown as PrismaService, {} as NotificationsService);

    await expect(service.reactToComment('post', 'comment', 'viewer', null)).resolves.toEqual({
      myReaction: null,
      reactionCounts: { FIRE: 1 },
    });
    expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ id: 'comment', postId: 'post' }),
    }));
    expect(deleteMany).toHaveBeenCalledWith({ where: { commentId: 'comment', userId: 'viewer' } });
  });
});

import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import type { NotificationsService } from '../notifications/notifications.service';
import type { PrismaService } from '../prisma/prisma.service';
import { UpdatePostDto } from './dto/posts.dto';
import { PostsService } from './posts.service';

describe('Post management', () => {
  const post = { id: 'post-1', authorId: 'author-1', content: 'Original' };
  const db = { post: { findUnique: jest.fn(), update: jest.fn(), delete: jest.fn() } };
  const service = new PostsService(db as unknown as PrismaService, {} as NotificationsService);

  beforeEach(() => {
    jest.resetAllMocks();
    db.post.findUnique.mockResolvedValue(post);
  });

  it('lets the author update the caption and remove the photo', async () => {
    const input = plainToInstance(UpdatePostDto, { content: 'Updated', imageUrl: null });
    await expect(validate(input)).resolves.toEqual([]);
    db.post.update.mockResolvedValue({ ...post, ...input });

    await expect(service.update(post.id, post.authorId, input)).resolves.toMatchObject(input);
    expect(db.post.update).toHaveBeenCalledWith({ where: { id: post.id }, data: input });
  });

  it('lets the author delete their own post', async () => {
    db.post.delete.mockResolvedValue(post);

    await expect(service.delete(post.id, post.authorId)).resolves.toEqual({ success: true });
    expect(db.post.delete).toHaveBeenCalledWith({ where: { id: post.id } });
  });

  it('does not modify another author’s post', async () => {
    await expect(service.update(post.id, 'another-user', { content: 'Changed' })).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.delete(post.id, 'another-user')).rejects.toBeInstanceOf(ForbiddenException);
    expect(db.post.update).not.toHaveBeenCalled();
    expect(db.post.delete).not.toHaveBeenCalled();
  });

  it('returns not found if the post is gone', async () => {
    db.post.findUnique.mockResolvedValue(null);
    await expect(service.update(post.id, post.authorId, { content: 'Changed' })).rejects.toBeInstanceOf(NotFoundException);
    await expect(service.delete(post.id, post.authorId)).rejects.toBeInstanceOf(NotFoundException);
  });
});

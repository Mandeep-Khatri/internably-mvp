import { INestApplication, ValidationPipe } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Test } from '@nestjs/testing';
import { GroupType, Role } from '@prisma/client';
import { randomUUID } from 'node:crypto';
import { AddressInfo } from 'node:net';
import { JwtStrategy } from '../auth/jwt.strategy';
import { GroupsController } from '../groups/groups.controller';
import { GroupsService } from '../groups/groups.service';
import { MessagesController } from '../messages/messages.controller';
import { MessagesGateway } from '../messages/messages.gateway';
import { MessagesService } from '../messages/messages.service';
import { NotificationsService } from '../notifications/notifications.service';
import { PostsController } from '../posts/posts.controller';
import { PostsService } from '../posts/posts.service';
import { PrismaService } from '../prisma/prisma.service';
import { ReportsController } from '../reports/reports.controller';
import { ReportsService } from '../reports/reports.service';
import { AdminController } from './admin.controller';
import { AdminService } from './admin.service';

// Run against a migrated, disposable local database, never the deployed database.
const databaseUrl = process.env.MODERATION_TEST_DATABASE_URL;
const suite = databaseUrl ? describe : describe.skip;

suite('Post moderation over HTTP', () => {
  const fixture = randomUUID();
  const secret = randomUUID();
  const originalSecret = process.env.JWT_ACCESS_SECRET;
  const jwt = new JwtService({ secret, signOptions: { expiresIn: '5m' } });
  let app: INestApplication | undefined;
  let prisma: PrismaService | undefined;
  let baseUrl: string;

  beforeAll(async () => {
    const url = new URL(databaseUrl!);
    if (url.hostname !== '127.0.0.1' || url.pathname !== '/internably_moderation_test') {
      throw new Error('Use a disposable 127.0.0.1/internably_moderation_test database');
    }
    process.env.JWT_ACCESS_SECRET = secret;
    prisma = new PrismaService({ datasourceUrl: databaseUrl });
    const moduleRef = await Test.createTestingModule({
      controllers: [AdminController, PostsController, GroupsController, ReportsController, MessagesController],
      providers: [
        AdminService, PostsService, GroupsService, ReportsService, MessagesService, JwtStrategy,
        { provide: PrismaService, useValue: prisma },
        { provide: MessagesGateway, useValue: { emitMessage: jest.fn() } },
        { provide: NotificationsService, useValue: { create: jest.fn(), createMany: jest.fn() } },
      ],
    }).compile();
    app = moduleRef.createNestApplication();
    app.useGlobalPipes(new ValidationPipe({ whitelist: true, transform: true }));
    await app.listen(0, '127.0.0.1');
    const { port } = app.getHttpServer().address() as AddressInfo;
    baseUrl = `http://127.0.0.1:${port}`;
  });

  afterAll(async () => {
    try {
      await app?.close();
      await prisma?.$disconnect();
    } finally {
      if (originalSecret === undefined) delete process.env.JWT_ACCESS_SECRET;
      else process.env.JWT_ACCESS_SECRET = originalSecret;
    }
  });

  async function request(path: string, token?: string, method = 'GET', body?: unknown) {
    const response = await fetch(`${baseUrl}${path}`, {
      method,
      headers: {
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
        ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
      },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
    const content = await response.text();
    return { status: response.status, data: content ? JSON.parse(content) : null };
  }

  it('allows staff to hide and restore reported content without deleting it or its reports', async () => {
    const db = prisma!;
    const newUser = (name: string, role: Role) => db.user.create({
      data: { email: `${name}-${fixture}@example.invalid`, username: `${name}-${fixture}`, passwordHash: 'test-only', role },
    });
    const [author, member, moderator, admin] = await Promise.all([
      newUser('author', Role.USER), newUser('member', Role.USER),
      newUser('mod', Role.MODERATOR), newUser('admin', Role.ADMIN),
    ]);
    const token = (id: string) => jwt.sign({ sub: id });
    const memberToken = token(member.id);
    const moderatorToken = token(moderator.id);
    const group = await db.group.create({
      data: {
        name: 'Moderation smoke test', slug: fixture, type: GroupType.INTEREST, ownerId: author.id,
        members: { create: [{ userId: member.id }] },
      },
    });
    const [userAId, userBId] = [author.id, member.id].sort();
    await db.connection.create({ data: { userAId, userBId } });
    const conversation = await db.conversation.create({
      data: { members: { create: [{ userId: author.id }, { userId: member.id }] } },
    });
    const post = await db.post.create({ data: { content: 'Reported sample post', groupId: group.id, authorId: author.id } });
    const safePost = await db.post.create({ data: { content: 'Unrelated post', groupId: group.id, authorId: author.id } });
    await db.comment.create({ data: { postId: post.id, authorId: member.id, content: 'Sample comment' } });
    const feed = '/posts/feed';
    const groupPosts = `/groups/${group.id}/posts`;
    const postDetail = `/posts/${post.id}`;
    const chat = `/conversations/${conversation.id}/messages`;
    expect((await request(chat, memberToken, 'POST', { sharedPostId: post.id })).status).toBe(201);
    for (const path of [feed, groupPosts]) {
      const { data } = await request(path, memberToken);
      expect(data.map(({ id }: { id: string }) => id)).toEqual(expect.arrayContaining([post.id, safePost.id]));
    }

    const report = await request(`/reports/posts/${post.id}`, memberToken, 'POST', { reason: 'SPAM' });
    expect(report.status).toBe(201);
    const action = `/admin/reports/${report.data.id}/post-visibility`;
    expect((await request(action, undefined, 'PATCH', { hidden: true })).status).toBe(401);
    expect((await request(action, memberToken, 'PATCH', { hidden: true })).status).toBe(403);
    expect((await request(action, moderatorToken, 'PATCH', { hidden: 'true' })).status).toBe(400);
    expect(await request(action, moderatorToken, 'PATCH', { hidden: true })).toEqual({
      status: 200, data: { postId: post.id, hidden: true },
    });
    const hiddenAt = (await db.post.findUniqueOrThrow({ where: { id: post.id } })).hiddenAt;
    expect(hiddenAt).toBeInstanceOf(Date);
    expect((await request(action, moderatorToken, 'PATCH', { hidden: true })).status).toBe(200);
    expect((await db.post.findUniqueOrThrow({ where: { id: post.id } })).hiddenAt).toEqual(hiddenAt);

    for (const path of [feed, groupPosts]) {
      const { data } = await request(path, memberToken);
      expect(data.map(({ id }: { id: string }) => id)).toContain(safePost.id);
      expect(data.map(({ id }: { id: string }) => id)).not.toContain(post.id);
    }
    expect((await request(postDetail, memberToken)).data).toBeNull();
    expect((await request(`${postDetail}/comments`, memberToken)).data).toEqual([]);
    expect((await request(`${postDetail}/comments`, memberToken, 'POST', { content: 'Not visible' })).status).toBe(404);
    expect((await request(`${postDetail}/like`, memberToken, 'POST')).status).toBe(404);
    expect((await request(chat, memberToken, 'POST', { sharedPostId: post.id })).status).toBe(404);
    expect((await request(chat, memberToken)).data[0].sharedPost).toBeNull();
    expect((await request('/conversations', memberToken)).data[0].messages[0].sharedPost).toBeNull();
    const reports = await request('/admin/reports', moderatorToken);
    expect(reports.data).toContainEqual(expect.objectContaining({
      id: report.data.id, status: 'OPEN', post: expect.objectContaining({ id: post.id, hiddenAt: hiddenAt?.toISOString() }),
    }));

    expect((await request(action, token(admin.id), 'PATCH', { hidden: false })).status).toBe(200);
    expect((await request(postDetail, memberToken)).data.id).toBe(post.id);
    expect((await request(`${postDetail}/comments`, memberToken)).data).toHaveLength(1);
    expect((await request(chat, memberToken)).data[0].sharedPost.id).toBe(post.id);

    await db.block.create({ data: { blockerId: author.id, blockedId: member.id, reason: 'Test block' } });
    expect((await request(chat, memberToken, 'POST', { sharedPostId: post.id })).status).toBe(403);
  });
});

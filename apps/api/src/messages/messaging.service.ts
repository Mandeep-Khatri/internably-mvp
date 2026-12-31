import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { directConversationKey, lockMessagingUsers, messagingBlocks, messagingPair } from '../common/messaging-pair';
import { ConnectionsService } from '../connections/connections.service';
import { PrismaService } from '../prisma/prisma.service';
import { decodeChatPhoto } from './chat-photo';
import type { ComposeDirectDto, CreateChatGroupDto, UpdateChatGroupDto } from './dto/messaging.dto';
import { MessageAccessService } from './message-access.service';
import { MessagesGateway } from './messages.gateway';

const recipientSelect = {
  id: true,
  username: true,
  profile: { select: { firstName: true, lastName: true, avatarUrl: true, school: { select: { name: true } } } },
} as const;

const MAX_GROUP_SIZE = 13;
const groupRoster = {
  id: true,
  title: true,
  groupAdminId: true,
  groupPhoto: { select: { id: true } },
  members: {
    orderBy: [{ joinedAt: 'asc' }, { userId: 'asc' }],
    select: { userId: true, groupMuted: true, user: { select: recipientSelect } },
  },
  invites: { select: { recipientId: true, status: true, recipient: { select: recipientSelect } } },
} as const satisfies Prisma.ConversationSelect;

function groupAdmin(group: { groupAdminId: string | null; members: ReadonlyArray<{ userId: string }> }) {
  return group.members.find(({ userId }) => userId === group.groupAdminId)?.userId ?? group.members[0]?.userId;
}

function visibleStudent(viewerId: string): Prisma.UserWhereInput {
  return {
    isVerified: true,
    isApproved: true,
    blocksInitiated: { none: { blockedId: viewerId } },
    blocksReceived: { none: { blockerId: viewerId } },
  };
}

@Injectable()
export class MessagingService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly access: MessageAccessService,
    private readonly connections: ConnectionsService,
    private readonly gateway: MessagesGateway,
  ) {}

  async recipients(userId: string, q = '', groupId?: string) {
    const terms = q.trim().split(/\s+/).map((term) => term.replace(/^@/, '')).filter(Boolean).slice(0, 5);
    if (!terms.length) return [];
    const viewer = await this.prisma.user.findFirst({
      where: { id: userId, isVerified: true, isApproved: true }, select: { id: true },
    });
    if (!viewer) throw new ForbiddenException('Messaging is available to verified students');
    const excluded = [userId];
    if (groupId) {
      const group = await this.requireGroup(this.prisma, userId, groupId);
      if (groupAdmin(group) !== userId) throw new ForbiddenException('Only the group admin can add members');
      excluded.push(...group.members.map(({ userId: memberId }) => memberId));
      excluded.push(...group.invites.filter(({ status }) => status !== 'DEPARTED').map(({ recipientId }) => recipientId));
    }
    const results = await this.prisma.user.findMany({
      where: {
        ...visibleStudent(userId), id: { notIn: excluded },
        AND: [
          { OR: [
            { profile: { is: null } },
            { profile: { is: { openToNetwork: true } } },
            { connectionsA: { some: { userBId: userId } } },
            { connectionsB: { some: { userAId: userId } } },
            { conversations: { some: { conversation: {
              allowsNonPeerMessages: true, groupKey: null, members: { some: { userId } },
            } } } },
          ] },
          ...terms.map((term): Prisma.UserWhereInput => ({ OR: [
            { username: { contains: term, mode: 'insensitive' } },
            { profile: { is: { firstName: { contains: term, mode: 'insensitive' } } } },
            { profile: { is: { lastName: { contains: term, mode: 'insensitive' } } } },
          ] })),
        ],
      },
      select: {
        ...recipientSelect,
        connectionsA: { where: { userBId: userId }, select: { id: true } },
        connectionsB: { where: { userAId: userId }, select: { id: true } },
      },
      orderBy: { username: 'asc' },
      take: 50,
    });
    return results.map(({ connectionsA, connectionsB, ...student }) => ({
      ...student, isPeer: connectionsA.length > 0 || connectionsB.length > 0,
    }));
  }

  async requests(userId: string) {
    const where = { recipientId: userId, status: 'PENDING' as const, sender: visibleStudent(userId) };
    const [messages, groups] = await Promise.all([
      this.prisma.directMessageRequest.findMany({
        where,
        select: { id: true, content: true, createdAt: true, sender: { select: recipientSelect } },
        orderBy: { createdAt: 'desc' },
      }),
      this.prisma.chatGroupInvitation.findMany({
        where,
        select: {
          id: true, createdAt: true, sender: { select: recipientSelect },
          conversation: { select: { title: true } },
        },
        orderBy: { createdAt: 'desc' },
      }),
    ]);
    return [
      ...messages.map((message) => ({ ...message, kind: 'DIRECT' as const })),
      ...groups.map(({ conversation, ...invite }) => ({ ...invite, kind: 'GROUP' as const, title: conversation.title })),
    ].sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime());
  }

  async direct(userId: string, { peerId, content }: ComposeDirectDto) {
    if (userId === peerId) throw new BadRequestException('Cannot message yourself');
    const intro = content?.trim();
    if (content !== undefined && !intro) throw new BadRequestException('Write a message first');
    const pairKey = directConversationKey(userId, peerId);
    const result = await this.prisma.$transaction(async (tx) => {
      await this.requireVerifiedUsers(tx, [userId, peerId]);
      await this.requireNoBlock(tx, userId, [peerId]);
      const [existing, connection, request] = await Promise.all([
        this.access.findDirect(tx, userId, peerId),
        tx.connection.findUnique({ where: { userAId_userBId: messagingPair(userId, peerId) }, select: { id: true } }),
        tx.directMessageRequest.findUnique({ where: { pairKey } }),
      ]);

      if (existing?.allowsNonPeerMessages || connection) {
        const conversation = existing ?? await this.access.createDirect(tx, userId, peerId);
        if (request?.status === 'PENDING') {
          await this.deliverIntro(tx, conversation.id, request);
          return { status: 'CHAT' as const, conversationId: conversation.id, changed: true };
        }
        return { status: 'CHAT' as const, conversationId: conversation.id };
      }
      if (request?.status === 'PENDING') {
        return { status: request.senderId === userId ? 'REQUEST_SENT' as const : 'REQUEST_RECEIVED' as const };
      }
      if (request) return { status: 'UNAVAILABLE' as const };
      await this.requireOpenToNetworking(tx, [peerId]);
      if (!intro) return { status: 'REQUEST_REQUIRED' as const };
      await tx.directMessageRequest.create({ data: { pairKey, senderId: userId, recipientId: peerId, content: intro } });
      return { status: 'REQUEST_SENT' as const, changed: true };
    });

    const { changed, ...response } = result;
    if (changed) this.gateway.emitMessagingRequests([userId, peerId]);
    if (changed && response.status === 'CHAT') this.gateway.emitMessageChanged([userId, peerId], response.conversationId);
    return response;
  }

  async respondToMessage(userId: string, requestId: string, action: 'accept' | 'decline' | 'block') {
    const result = await this.prisma.$transaction(async (tx) => {
      const initial = await tx.directMessageRequest.findFirst({ where: { id: requestId, recipientId: userId } });
      if (!initial) throw new NotFoundException('Message request not found');
      const { senderId } = initial;
      if (action === 'accept') await this.requireVerifiedUsers(tx, [userId, senderId]);
      else await lockMessagingUsers(tx, [userId, senderId]);
      const request = await tx.directMessageRequest.findUniqueOrThrow({ where: { id: requestId } });

      if (action === 'block') {
        await this.connections.blockInTransaction(tx, userId, senderId, 'Blocked from message requests');
        return { senderId };
      }
      if (action === 'decline') {
        if (request.status === 'ACCEPTED') throw new ConflictException('This request was already accepted');
        await tx.directMessageRequest.updateMany({ where: { id: requestId, status: 'PENDING' }, data: { status: 'DECLINED' } });
        return { senderId };
      }
      await this.requireNoBlock(tx, userId, [senderId]);
      if (request.status === 'DECLINED') throw new ConflictException('This request is closed');
      const existing = await this.access.findDirect(tx, userId, senderId);
      if (request.status === 'ACCEPTED' && existing) return { senderId, conversationId: existing.id };
      const conversation = existing
        ? await tx.conversation.update({ where: { id: existing.id }, data: { allowsNonPeerMessages: true } })
        : await this.access.createDirect(tx, userId, senderId, true);
      await this.deliverIntro(tx, conversation.id, request);
      return { senderId, conversationId: conversation.id };
    });
    const users = [userId, result.senderId];
    this.gateway.emitMessagingRequests(users);
    if (result.conversationId) this.gateway.emitMessageChanged(users, result.conversationId);
    return { conversationId: result.conversationId };
  }

  async createGroup(userId: string, { recipientIds, title }: CreateChatGroupDto) {
    const selected = [...new Set(recipientIds)].sort();
    if (selected.length < 2 || selected.length >= MAX_GROUP_SIZE || selected.includes(userId)) {
      throw new BadRequestException('Select 2 to 12 other students');
    }
    const groupKey = JSON.stringify([userId, ...selected]);
    const allIds = [userId, ...selected];
    const result = await this.prisma.$transaction(async (tx) => {
      await this.requireVerifiedUsers(tx, allIds);
      const existing = await tx.conversation.findUnique({
        where: { groupKey }, select: { id: true, members: { where: { userId }, select: { userId: true } } },
      });
      if (existing) {
        if (!existing.members.length) throw new ConflictException('You’re no longer in that group');
        return { id: existing.id, members: [], invitees: [] };
      }
      await this.requireGroupCompatibility(tx, allIds);
      const peers = await this.groupPeers(tx, userId, selected);
      const members = [userId, ...selected.filter((id) => peers.has(id))];
      const invitees = selected.filter((id) => !peers.has(id));
      await this.requireOpenToNetworking(tx, invitees);
      const group = await tx.conversation.create({
        data: {
          groupKey, groupAdminId: userId, title: title?.trim() || null,
          members: { create: members.map((id) => ({ userId: id })) },
          invites: { create: invitees.map((id) => ({ senderId: userId, recipientId: id })) },
        },
        select: { id: true },
      });
      return { id: group.id, members, invitees };
    });
    this.gateway.emitMessageChanged(result.members, result.id);
    this.gateway.emitMessagingRequests(result.invitees);
    return { conversationId: result.id };
  }

  async groupInfo(userId: string, id: string) {
    const group = await this.requireGroup(this.prisma, userId, id);
    const adminId = groupAdmin(group);
    const pending = group.invites.filter(({ status }) => status === 'PENDING');
    return {
      id, title: group.title, photoId: group.groupPhoto?.id ?? null, adminId, canManage: adminId === userId,
      muted: group.members.some((member) => member.userId === userId && member.groupMuted),
      members: group.members.map(({ user }) => user),
      invitations: adminId === userId ? pending.map(({ recipient }) => recipient) : [],
      availableSlots: Math.max(0, MAX_GROUP_SIZE - group.members.length - pending.length),
    };
  }

  async updateGroup(userId: string, id: string, { title, imageBase64 }: UpdateChatGroupDto) {
    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockGroup(tx, id);
      const group = await this.requireGroup(tx, userId, id);
      if (groupAdmin(group) !== userId) throw new ForbiddenException('Only the group admin can edit group details');

      const name = title === undefined ? group.title : title.trim() || null;
      let photoId = group.groupPhoto?.id ?? null;
      if (imageBase64 !== undefined) {
        const photo = imageBase64 === null ? null : decodeChatPhoto(imageBase64);
        if (photo && Math.max(photo.width, photo.height) > 512) {
          throw new BadRequestException('Group photos must be 512 pixels or smaller on each side');
        }
        await tx.chatGroupPhoto.deleteMany({ where: { conversationId: id } });
        photoId = photo ? (await tx.chatGroupPhoto.create({
          data: { conversationId: id, data: photo.data, mimeType: photo.mimeType },
          select: { id: true },
        })).id : null;
      }
      if (name !== group.title) await tx.conversation.update({ where: { id }, data: { title: name } });
      const affected = [...group.members.map((member) => member.userId),
        ...group.invites.filter(({ status }) => status === 'PENDING').map(({ recipientId }) => recipientId)];
      return { title: name, photoId, affected };
    });
    this.gateway.emitMessagingRequests(result.affected);
    return { title: result.title, photoId: result.photoId };
  }

  async groupPhoto(userId: string, id: string, photoId: string) {
    const photo = await this.prisma.chatGroupPhoto.findFirst({
      where: {
        id: photoId, conversationId: id,
        conversation: { groupKey: { not: null }, members: { some: { userId } } },
      },
      select: { mimeType: true, data: true },
    });
    if (!photo) throw new NotFoundException('Group photo not found');
    return { mimeType: photo.mimeType, base64: Buffer.from(photo.data).toString('base64') };
  }

  async setGroupNotifications(userId: string, id: string, muted: boolean) {
    const changed = await this.prisma.$transaction(async (tx) => {
      await this.lockGroup(tx, id);
      const key = { conversationId: id, userId };
      const membership = await tx.conversationMember.findUnique({
        where: { conversationId_userId: key }, select: { groupMuted: true },
      });
      if (!membership) throw new NotFoundException('Group not found');
      if (membership.groupMuted === muted) return false;

      // Only messages received after unmuting count toward the next alert.
      const latest = muted ? null : await tx.message.findFirst({
        where: { conversationId: id }, orderBy: { createdAt: 'desc' }, select: { createdAt: true },
      });
      await tx.conversationMember.update({
        where: { conversationId_userId: key },
        data: { groupMuted: muted, groupNotificationsResumedAt: latest?.createdAt ?? null },
      });
      return true;
    });
    if (changed) this.gateway.emitMessagingRequests([userId]);
    return { muted };
  }

  async addGroupMembers(userId: string, id: string, recipientIds: string[]) {
    const selected = [...new Set(recipientIds)];
    if (!selected.length || selected.length >= MAX_GROUP_SIZE || selected.includes(userId)) {
      throw new BadRequestException('Select 1 to 12 other students');
    }
    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockGroup(tx, id);
      const group = await this.requireGroup(tx, userId, id);
      if (groupAdmin(group) !== userId) throw new ForbiddenException('Only the group admin can add members');
      const members = group.members.map(({ userId: memberId }) => memberId);
      const invites = new Map(group.invites.map(({ recipientId, status }) => [recipientId, status]));
      const candidates = selected.filter((candidate) => !members.includes(candidate) && (
        !invites.has(candidate) || invites.get(candidate) === 'DEPARTED'
      ));
      if (!candidates.length) return { added: [], invited: [], members: [] };
      const pending = group.invites.filter(({ status }) => status === 'PENDING').length;
      if (members.length + pending + candidates.length > MAX_GROUP_SIZE) {
        throw new ConflictException('This group can hold up to 13 members and pending invitees');
      }

      await this.requireVerifiedUsers(tx, [userId, ...candidates]);
      await this.requireGroupCompatibility(tx, [...members, ...candidates], candidates);
      const peers = await this.groupPeers(tx, userId, candidates);
      const added = candidates.filter((candidate) => peers.has(candidate) && invites.get(candidate) !== 'DEPARTED');
      const invited = candidates.filter((candidate) => !added.includes(candidate));
      await this.requireOpenToNetworking(tx, invited.filter((candidate) => !peers.has(candidate)));

      const departed = invited.filter((candidate) => invites.get(candidate) === 'DEPARTED');
      if (departed.length) {
        // Use a fresh invitation ID so a previously accepted link cannot rejoin a departed member.
        await tx.chatGroupInvitation.deleteMany({ where: { conversationId: id, recipientId: { in: departed }, status: 'DEPARTED' } });
      }
      if (added.length) {
        await tx.conversationMember.createMany({
          data: added.map((memberId) => ({ conversationId: id, userId: memberId, lastReadAt: new Date() })),
        });
      }
      if (invited.length) {
        await tx.chatGroupInvitation.createMany({
          data: invited.map((recipientId) => ({ conversationId: id, senderId: userId, recipientId })),
        });
      }
      return { added, invited, members };
    });
    this.gateway.emitMessagingRequests([...result.members, ...result.added, ...result.invited]);
    return { added: result.added.length, invited: result.invited.length };
  }

  removeGroupMember(userId: string, id: string, memberId: string) {
    if (memberId === userId) throw new BadRequestException('Use Leave group to remove yourself');
    return this.departGroup(userId, id, memberId);
  }

  leaveGroup(userId: string, id: string) {
    return this.departGroup(userId, id, userId);
  }

  private async departGroup(userId: string, id: string, memberId: string) {
    const result = await this.prisma.$transaction(async (tx) => {
      await this.lockGroup(tx, id);
      const group = await this.requireGroup(tx, userId, id);
      const adminId = groupAdmin(group);
      if (userId !== memberId && adminId !== userId) throw new ForbiddenException('Only the group admin can remove members');
      const { count } = await tx.conversationMember.deleteMany({ where: { conversationId: id, userId: memberId } });
      if (!count) return { removed: false, changed: [] };

      await tx.chatGroupInvitation.upsert({
        where: { conversationId_recipientId: { conversationId: id, recipientId: memberId } },
        update: { status: 'DEPARTED' },
        create: { conversationId: id, recipientId: memberId, senderId: userId, status: 'DEPARTED' },
      });
      await tx.notification.deleteMany({ where: { userId: memberId, type: 'MESSAGE', entityId: id } });
      const remaining = group.members.map(({ userId: peerId }) => peerId).filter((peerId) => peerId !== memberId);
      if (adminId === memberId) {
        await tx.conversation.update({ where: { id }, data: { groupAdminId: remaining[0] ?? null } });
      }
      if (!remaining.length) {
        const pending = group.invites.filter(({ status }) => status === 'PENDING').map(({ recipientId }) => recipientId);
        await tx.chatGroupInvitation.updateMany({ where: { conversationId: id, status: 'PENDING' }, data: { status: 'DECLINED' } });
        return { removed: true, changed: pending };
      }
      return { removed: true, changed: remaining };
    });
    if (result.removed) this.gateway.emitGroupDeparture(memberId, id);
    this.gateway.emitMessagingRequests(result.changed);
    return { ok: true };
  }

  async respondToGroup(userId: string, id: string, action: 'accept' | 'decline') {
    const result = await this.prisma.$transaction(async (tx) => {
      const initial = await tx.chatGroupInvitation.findFirst({ where: { id, recipientId: userId } });
      if (!initial) throw new NotFoundException('Group invitation not found');
      await this.lockGroup(tx, initial.conversationId);
      const members = await tx.conversationMember.findMany({ where: { conversationId: initial.conversationId }, select: { userId: true } });
      const memberIds = members.map((member) => member.userId);
      await lockMessagingUsers(tx, [...new Set([userId, initial.senderId, ...memberIds])]);
      const invite = await tx.chatGroupInvitation.findUnique({ where: { id } });
      if (!invite || invite.status === 'DEPARTED' || !memberIds.length) throw new NotFoundException('Group invitation not found');
      if (action === 'decline') {
        if (invite.status === 'ACCEPTED') throw new ConflictException('You already joined this group');
        await tx.chatGroupInvitation.updateMany({ where: { id, status: 'PENDING' }, data: { status: 'DECLINED' } });
        return { members: [...new Set([userId, ...memberIds])] };
      }
      if (invite.status === 'DECLINED') throw new ConflictException('This invitation is closed');
      const viewer = await tx.user.findFirst({ where: { id: userId, isVerified: true, isApproved: true }, select: { id: true } });
      if (!viewer) throw new ForbiddenException('Messaging is unavailable');
      await this.requireNoBlock(tx, userId, [...new Set([invite.senderId, ...memberIds])].filter((peerId) => peerId !== userId));
      if (invite.status === 'PENDING') {
        await tx.conversationMember.upsert({
          where: { conversationId_userId: { conversationId: invite.conversationId, userId } },
          create: { conversationId: invite.conversationId, userId, lastReadAt: new Date() },
          update: {},
        });
        await tx.chatGroupInvitation.update({ where: { id }, data: { status: 'ACCEPTED' } });
      }
      return { conversationId: invite.conversationId, members: [...new Set([userId, ...memberIds])] };
    });
    this.gateway.emitMessagingRequests(result.members);
    if (result.conversationId) this.gateway.emitMessageChanged(result.members, result.conversationId);
    return { conversationId: result.conversationId };
  }

  private async requireVerifiedUsers(tx: Prisma.TransactionClient, ids: string[]) {
    const users = await lockMessagingUsers(tx, ids);
    if (users.length !== ids.length || users.some(({ isVerified, isApproved }) => !isVerified || !isApproved)) {
      throw new ForbiddenException('Messaging is available to verified students');
    }
  }

  private async requireGroup(db: Pick<Prisma.TransactionClient, 'conversation'>, userId: string, id: string) {
    const group = await db.conversation.findFirst({
      where: { id, groupKey: { not: null }, members: { some: { userId } } }, select: groupRoster,
    });
    if (!group) throw new NotFoundException('Group not found');
    return group;
  }

  private async lockGroup(tx: Prisma.TransactionClient, id: string) {
    const [group] = await tx.$queryRaw<{ id: string }[]>`
      SELECT "id" FROM "Conversation" WHERE "id" = ${id} AND "groupKey" IS NOT NULL FOR NO KEY UPDATE
    `;
    if (!group) throw new NotFoundException('Group not found');
  }

  private async groupPeers(tx: Prisma.TransactionClient, userId: string, selected: string[]) {
    const connections = await tx.connection.findMany({ where: { OR: [
      { userAId: userId, userBId: { in: selected } },
      { userBId: userId, userAId: { in: selected } },
    ] }, select: { userAId: true, userBId: true } });
    return new Set(connections.map((edge) => edge.userAId === userId ? edge.userBId : edge.userAId));
  }

  private async requireNoBlock(tx: Prisma.TransactionClient, userId: string, peerIds: string[]) {
    const blocked = await tx.block.findFirst({ where: messagingBlocks(userId, peerIds), select: { id: true } });
    if (blocked) throw new ForbiddenException('Messaging is unavailable');
  }

  private async requireOpenToNetworking(tx: Prisma.TransactionClient, ids: string[]) {
    if (!ids.length) return;
    const hiddenProfile = await tx.profile.findFirst({
      where: { userId: { in: ids }, openToNetwork: false }, select: { id: true },
    });
    if (hiddenProfile) throw new ForbiddenException('Messaging is unavailable for the selected students');
  }

  private async requireGroupCompatibility(tx: Prisma.TransactionClient, ids: string[], candidates?: string[]) {
    const blocked = await tx.block.findFirst({
      where: {
        blockerId: { in: ids }, blockedId: { in: ids },
        ...(candidates && { OR: [{ blockerId: { in: candidates } }, { blockedId: { in: candidates } }] }),
      }, select: { id: true },
    });
    if (blocked) throw new ForbiddenException('The selected students can’t join this group');
  }

  private async deliverIntro(tx: Prisma.TransactionClient, conversationId: string, request: {
    id: string; senderId: string; content: string;
  }) {
    await tx.message.create({ data: { conversationId, senderId: request.senderId, content: request.content } });
    await tx.directMessageRequest.update({ where: { id: request.id }, data: { status: 'ACCEPTED' } });
  }
}

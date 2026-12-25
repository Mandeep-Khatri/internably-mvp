import { BadRequestException, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { Prisma, Role } from '@prisma/client';
import { PrismaService } from '../prisma/prisma.service';
import { AppleAuthService } from '../auth/apple-auth.service';
import { UpdateMeDto } from './dto/users.dto';

const BIO_CHARACTER_LIMIT = 300;

function connectedTo(userId: string): Prisma.UserWhereInput {
  return {
    OR: [
      { connectionsA: { some: { userBId: userId } } },
      { connectionsB: { some: { userAId: userId } } },
    ],
  };
}

function unblockedWith(userId: string): Prisma.UserWhereInput {
  return {
    blocksInitiated: { none: { blockedId: userId } },
    blocksReceived: { none: { blockerId: userId } },
  };
}

function visiblePeersOf(requesterId: string, id: string, mutual: boolean): Prisma.UserWhereInput {
  const viewerConnection = connectedTo(requesterId);
  const visibility = mutual ? viewerConnection : {
    OR: [{ id: requesterId }, viewerConnection, { profile: { is: { openToNetwork: true } } }],
  };
  return {
    ...unblockedWith(requesterId),
    AND: [connectedTo(id), unblockedWith(id), visibility],
  };
}

@Injectable()
export class UsersService {
  private readonly logger = new Logger(UsersService.name);
  constructor(private readonly prisma: PrismaService, private readonly apple: AppleAuthService) {}

  me(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      include: {
        profile: {
          include: {
            school: true,
            company: true,
            interests: { include: { interest: true } },
          },
        },
      },
    });
  }

  async updateMe(userId: string, dto: UpdateMeDto) {
    await this.prisma.$transaction(async (prisma) => {
      const profile = await prisma.profile.findUnique({
        where: { userId },
        include: { school: true, interests: { include: { interest: true } } },
      });
      if (!profile) throw new NotFoundException('Profile not found');

      const interestNames = dto.interests?.map((name) => name.trim()).filter(Boolean);
      const savedInterest = profile.interests.find(({ interest }) => interest.name.trim())?.interest.name;
      const submittedInterest = interestNames && (interestNames[0] ?? '');
      const requiredFields = [
        ['First name', dto.firstName, profile.firstName],
        ['Last name', dto.lastName, profile.lastName],
        ['University', dto.school, profile.school?.name],
        ['Headline', dto.headline, profile.headline],
        ['Pronouns', dto.pronouns, profile.pronouns],
        ['City', dto.city, profile.city],
        ['Major', dto.major, profile.major],
        ['At least one interest', submittedInterest, savedInterest],
      ] as const;

      const missingFields = requiredFields.filter(([, submitted, saved]) => {
        const value = submitted === undefined ? saved : submitted;
        // Older clients can update an incomplete profile, but cannot clear a required value.
        return !value?.trim() && (dto.completeSetup === true || Boolean(saved?.trim()));
      });
      if (missingFields.length) {
        throw new BadRequestException(missingFields.map(([label]) => `${label} is required.`));
      }

      const bio = dto.bio === profile.bio ? undefined : dto.bio;
      if (typeof bio === 'string' && [...bio].length > BIO_CHARACTER_LIMIT) {
        throw new BadRequestException(`Bio must be ${BIO_CHARACTER_LIMIT} characters or fewer.`);
      }

      const schoolName = dto.school?.trim();
      const school = schoolName ? await prisma.school.upsert({
        where: { name: schoolName },
        create: { name: schoolName },
        update: {},
        select: { id: true },
      }) : undefined;

      const companyName = dto.internshipCompany?.trim();
      const company = companyName ? await prisma.company.upsert({
        where: { name: companyName },
        create: { name: companyName },
        update: {},
        select: { id: true },
      }) : undefined;

      await prisma.profile.update({
        where: { userId },
        data: {
          firstName: dto.firstName?.trim() || undefined,
          lastName: dto.lastName?.trim() || undefined,
          pronouns: dto.pronouns?.trim() || undefined,
          headline: dto.headline?.trim() || undefined,
          bio,
          schoolId: school?.id,
          major: dto.major?.trim() || undefined,
          degree: dto.degree,
          graduationYear: dto.graduationYear,
          city: dto.city?.trim() || undefined,
          hometown: dto.hometown === undefined ? undefined : dto.hometown?.trim() || null,
          companyId: dto.internshipCompany === null ? null : company?.id,
          linkedinUrl: dto.linkedinUrl,
          avatarUrl: dto.avatarUrl,
          bannerUrl: dto.bannerUrl,
          setupCompleted: dto.completeSetup === true ? true : undefined,
          openToNetwork: dto.openToNetwork,
          openToInternship: dto.openToInternship,
          // Serialize interest replacements even when interests are the only field being edited.
          updatedAt: interestNames?.length ? new Date() : undefined,
        },
      });

      if (interestNames?.length) {
        const names = [...new Set(interestNames)];
        await prisma.interest.createMany({ data: names.map((name) => ({ name })), skipDuplicates: true });
        const interests = await prisma.interest.findMany({ where: { name: { in: names } }, select: { id: true } });
        await prisma.userInterest.deleteMany({ where: { profileId: profile.id } });
        await prisma.userInterest.createMany({
          data: interests.map(({ id }) => ({ userId, profileId: profile.id, interestId: id })),
        });
      }
    });

    return this.me(userId);
  }

  async deleteMe(userId: string) {
    const user = await this.prisma.user.findUnique({
      where: { id: userId },
      select: { email: true, appleIdentity: { select: { subject: true, refreshTokenCiphertext: true } } },
    });

    if (!user) {
      return { success: true };
    }

    await this.prisma.$transaction([
      this.prisma.application.deleteMany({
        where: {
          OR: [{ userId }, { email: user.email }],
        },
      }),
      this.prisma.user.delete({ where: { id: userId } }),
    ]);

    if (user.appleIdentity) {
      try {
        await this.apple.revoke(user.appleIdentity.subject, user.appleIdentity.refreshTokenCiphertext);
      } catch {
        this.logger.warn('Could not revoke Apple access after account deletion.');
        return { success: true, appleRevocationPending: true };
      }
    }
    return { success: true };
  }

  async search(userId: string, query: Record<string, string | undefined>) {
    const q = query.q?.trim();
    const terms = q ? q.split(/\s+/).filter(Boolean).slice(0, 5) : [];
    const termFilters: Prisma.UserWhereInput[] = terms.map((term) => ({
      OR: [
        { username: { contains: term, mode: 'insensitive' } },
        { profile: { is: { firstName: { contains: term, mode: 'insensitive' } } } },
        { profile: { is: { lastName: { contains: term, mode: 'insensitive' } } } },
        { profile: { is: { headline: { contains: term, mode: 'insensitive' } } } },
        { profile: { is: { major: { contains: term, mode: 'insensitive' } } } },
        { profile: { is: { school: { is: { name: { contains: term, mode: 'insensitive' } } } } } },
        { profile: { is: { company: { is: { name: { contains: term, mode: 'insensitive' } } } } } },
      ],
    }));

    const where: Prisma.UserWhereInput = {
      id: { not: userId },
      role: Role.USER,
      isApproved: true,
      isVerified: true,
      blocksInitiated: { none: { blockedId: userId } },
      blocksReceived: { none: { blockerId: userId } },
      profile: {
        is: {
          major: query.major,
          city: query.city,
          graduationYear: query.graduationYear ? Number(query.graduationYear) : undefined,
          openToInternship: query.openToInternship === 'true' ? true : undefined,
          openToNetwork: true,
        },
      },
      AND: termFilters.length ? termFilters : undefined,
    };

    return this.prisma.user.findMany({
      where,
      select: {
        id: true,
        username: true,
        profile: { include: { school: true, company: true } },
      },
      orderBy: { createdAt: 'desc' },
      take: 50,
    });
  }

  async suggestions(userId: string) {
    const me = await this.prisma.user.findUnique({ where: { id: userId }, include: { profile: true } });
    if (!me?.profile) return [];
    const myProfile = me.profile;

    const connected = await this.prisma.connection.findMany({
      where: {
        OR: [{ userAId: userId }, { userBId: userId }],
      },
      select: { userAId: true, userBId: true },
    });

    const pendingRequests = await this.prisma.connectionRequest.findMany({
      where: {
        status: 'PENDING',
        OR: [{ fromUserId: userId }, { toUserId: userId }],
      },
      select: { fromUserId: true, toUserId: true },
    });

    const excludedUserIds = new Set<string>([userId]);
    for (const edge of connected) {
      excludedUserIds.add(edge.userAId);
      excludedUserIds.add(edge.userBId);
    }
    for (const req of pendingRequests) {
      excludedUserIds.add(req.fromUserId);
      excludedUserIds.add(req.toUserId);
    }

    const overlapCandidates = await this.prisma.user.findMany({
      where: {
        id: { notIn: [...excludedUserIds] },
        role: Role.USER,
        isApproved: true,
        isVerified: true,
        profile: { is: { openToNetwork: true } },
        OR: [
          { profile: { schoolId: myProfile.schoolId ?? undefined } },
          { profile: { city: myProfile.city ?? undefined } },
          { profile: { major: myProfile.major ?? undefined } },
          { profile: { companyId: myProfile.companyId ?? undefined } },
        ],
      },
      include: { profile: { include: { school: true, company: true } } },
      take: 50,
      orderBy: { createdAt: 'desc' },
    });

    // Score overlap matches so the most relevant peers appear first.
    const scoredOverlap = overlapCandidates
      .map((user) => {
        const profile = user.profile;
        if (!profile) return { user, score: 0 };
        let score = 0;
        if (myProfile.schoolId && profile.schoolId === myProfile.schoolId) score += 4;
        if (myProfile.major && profile.major === myProfile.major) score += 3;
        if (myProfile.city && profile.city === myProfile.city) score += 2;
        if (myProfile.companyId && profile.companyId === myProfile.companyId) score += 1;
        return { user, score };
      })
      .sort((a, b) => b.score - a.score);

    const suggestions = scoredOverlap.map((s) => s.user).slice(0, 20);

    if (suggestions.length < 20) {
      const fallback = await this.prisma.user.findMany({
        where: {
          id: { notIn: [...new Set([...excludedUserIds, ...suggestions.map((u) => u.id)])] },
          role: Role.USER,
          isApproved: true,
          isVerified: true,
          profile: { is: { openToNetwork: true } },
        },
        include: { profile: { include: { school: true, company: true } } },
        orderBy: { createdAt: 'desc' },
        take: 20 - suggestions.length,
      });

      suggestions.push(...fallback);
    }

    return suggestions;
  }

  async profileById(requesterId: string, id: string) {
    const user = await this.prisma.user.findFirst({
      where: { id, ...unblockedWith(requesterId) },
      select: {
        id: true,
        username: true,
        profile: { include: { school: true, company: true, interests: { include: { interest: true } } } },
      },
    });

    if (!user) {
      throw new NotFoundException('User not found');
    }

    const [connectionsCount, mutualConnectionsCount] = await Promise.all([
      this.prisma.user.count({ where: visiblePeersOf(requesterId, id, false) }),
      this.prisma.user.count({ where: visiblePeersOf(requesterId, id, true) }),
    ]);

    return {
      ...user,
      connectionsCount,
      mutualConnectionsCount,
      peerListsEnabled: true,
    };
  }

  async profilePeers(requesterId: string, id: string, mutual: boolean) {
    const requiresConnection = !mutual && requesterId !== id;
    return this.prisma.$transaction(async (tx) => {
      const profile = await tx.user.findFirst({
        where: {
          id,
          ...unblockedWith(requesterId),
          ...(requiresConnection && connectedTo(requesterId)),
        },
        select: { id: true },
      });
      if (!profile) throw new NotFoundException('Peer list unavailable');

      return tx.user.findMany({
        where: visiblePeersOf(requesterId, id, mutual),
        select: {
          id: true,
          username: true,
          profile: { select: { firstName: true, lastName: true, headline: true, avatarUrl: true } },
        },
        orderBy: { username: 'asc' },
      });
    }, { isolationLevel: Prisma.TransactionIsolationLevel.RepeatableRead });
  }
}

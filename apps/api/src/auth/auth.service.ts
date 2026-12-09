import {
  BadRequestException,
  ConflictException,
  Injectable,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { Prisma } from '@prisma/client';
import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { requireAdultConfirmation } from '../common/eligibility';
import { PrismaService } from '../prisma/prisma.service';
import { AppleAuthService, appleTokenHash } from './apple-auth.service';
import { AppleAuthDto, AppleSignupDto, LoginDto, RegisterDto, VerifyAppleSignupDto } from './dto/auth.dto';

const EMAIL_CODE_TTL_MS = 15 * 60_000;
const EMAIL_CODE_RESEND_MS = 60_000;
const EMAIL_CODE_MAX_ATTEMPTS = 5;
const APPLE_SIGNUP_TTL_MS = 30 * 60_000;
const appleUserSelect = { id: true, email: true, role: true, isVerified: true, isApproved: true } as const;
type AppleUser = Prisma.UserGetPayload<{ select: typeof appleUserSelect }>;
type SessionUser = { id: string; email: string; role: 'USER' | 'ADMIN' | 'MODERATOR' };

type GoogleTokenInfo = {
  sub?: string;
  email?: string;
  email_verified?: string | boolean;
  aud?: string;
  given_name?: string;
  family_name?: string;
  name?: string;
  picture?: string;
};

@Injectable()
export class AuthService {
  constructor(
    private readonly prisma: PrismaService,
    private readonly jwtService: JwtService,
    private readonly apple: AppleAuthService,
  ) {}

  private readonly studentOnlyMessage =
    'Internably is currently available only for students with a valid .edu email address.';

  private async signTokens(user: SessionUser, sessionId: string) {
    const payload = { sid: sessionId, sub: user.id, email: user.email, role: user.role };
    const accessToken = await this.jwtService.signAsync(payload, {
      secret: process.env.JWT_ACCESS_SECRET || 'change_me_access',
      expiresIn: process.env.JWT_ACCESS_EXPIRES_IN || '15m',
    });
    const refreshToken = await this.jwtService.signAsync(payload, {
      secret: process.env.JWT_REFRESH_SECRET || 'change_me_refresh',
      expiresIn: process.env.JWT_REFRESH_EXPIRES_IN || '30d',
    });
    return { accessToken, refreshToken };
  }

  private getRefreshSecret() {
    return process.env.JWT_REFRESH_SECRET || 'change_me_refresh';
  }

  private fallbackRefreshExpiry() {
    return new Date(Date.now() + 1000 * 60 * 60 * 24 * 30);
  }

  private async refreshTokenExpiresAt(refreshToken: string) {
    try {
      const decoded = await this.jwtService.verifyAsync<{ exp?: number }>(refreshToken, {
        secret: this.getRefreshSecret(),
      });
      if (decoded?.exp) {
        return new Date(decoded.exp * 1000);
      }
    } catch {
      // Ignore here; caller already validates token where required.
    }
    return this.fallbackRefreshExpiry();
  }

  private async refreshSessionData(userId: string, id: string, refreshToken: string) {
    return {
      id, userId,
      tokenHash: await bcrypt.hash(refreshToken, 10),
      expiresAt: await this.refreshTokenExpiresAt(refreshToken),
    };
  }

  private async startSession(user: SessionUser) {
    const id = crypto.randomUUID();
    const tokens = await this.signTokens(user, id);
    await this.prisma.refreshToken.create({ data: await this.refreshSessionData(user.id, id, tokens.refreshToken) });
    return tokens;
  }

  private async findMatchingActiveRefreshSession(userId: string, refreshToken: string, sessionId?: string) {
    const sessions = await this.prisma.refreshToken.findMany({
      where: {
        userId,
        ...(sessionId && { id: sessionId }),
        revokedAt: null,
        expiresAt: { gt: new Date() },
      },
      orderBy: { createdAt: 'desc' },
    });
    for (const session of sessions) {
      const match = await bcrypt.compare(refreshToken, session.tokenHash);
      if (match) return session;
    }
    return null;
  }

  private async detectRefreshTokenReuse(userId: string, refreshToken: string, sessionId?: string) {
    const revokedSessions = await this.prisma.refreshToken.findMany({
      where: {
        userId,
        ...(sessionId && { id: sessionId }),
        revokedAt: { not: null },
      },
      orderBy: { revokedAt: 'desc' },
      take: 20,
    });
    for (const session of revokedSessions) {
      const reused = await bcrypt.compare(refreshToken, session.tokenHash);
      if (reused) {
        await this.prisma.refreshToken.updateMany({
          where: { userId, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        throw new UnauthorizedException('Refresh token reuse detected. Please login again.');
      }
    }
  }

  private normalizeEmail(email: string) {
    return email.trim().toLowerCase();
  }

  private isEduEmail(email: string) {
    const domain = this.normalizeEmail(email).split('@')[1] ?? '';
    return domain.endsWith('.edu');
  }

  private hashVerificationToken(rawToken: string) {
    return crypto.createHash('sha256').update(rawToken).digest('hex');
  }

  private generateVerificationToken() {
    return crypto.randomBytes(32).toString('hex');
  }

  private hashEmailVerificationCode(email: string, code: string) {
    return crypto
      .createHmac('sha256', process.env.JWT_ACCESS_SECRET || 'change_me_access')
      .update(`email-verification:${this.normalizeEmail(email)}:${code}`)
      .digest('hex');
  }

  private createEmailVerificationCode(email: string, now = new Date()) {
    const code = crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
    return {
      code,
      data: {
        codeHash: this.hashEmailVerificationCode(email, code),
        expiresAt: new Date(now.getTime() + EMAIL_CODE_TTL_MS),
        requestedAt: now,
        attempts: 0,
      },
    };
  }

  private ensureVerificationCodeDelivery() {
    if ((process.env.NODE_ENV || '').toLowerCase() === 'production' && this.getEmailProvider() !== 'resend') {
      throw new ServiceUnavailableException('Verification email delivery is not configured.');
    }
  }

  private generatePasswordResetCode() {
    return crypto.randomInt(0, 1_000_000).toString().padStart(6, '0');
  }

  private hashPasswordResetCode(email: string, code: string) {
    const secret = process.env.JWT_ACCESS_SECRET || 'change_me_access';
    return crypto
      .createHmac('sha256', secret)
      .update(`${this.normalizeEmail(email)}:${code}`)
      .digest('hex');
  }

  private passwordResetResponse() {
    return {
      message: 'If that email exists, a 6-digit password reset code has been sent.',
    };
  }

  private getEmailProvider() {
    return (process.env.EMAIL_PROVIDER || 'mock').trim().toLowerCase();
  }

  private getEmailFromAddress() {
    return (process.env.EMAIL_FROM || 'Internably <no-reply@internably.com>').trim();
  }

  private async sendEmail({
    to,
    subject,
    html,
    text,
  }: {
    to: string;
    subject: string;
    html: string;
    text: string;
  }) {
    const provider = this.getEmailProvider();

    if (provider === 'resend') {
      const apiKey = (process.env.RESEND_API_KEY || '').trim();
      if (!apiKey) {
        throw new BadRequestException('Email provider is configured as resend, but RESEND_API_KEY is missing.');
      }

      const response = await fetch('https://api.resend.com/emails', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          from: this.getEmailFromAddress(),
          to: [to],
          subject,
          html,
          text,
        }),
      });

      if (!response.ok) {
        const details = await response.text();
        throw new BadRequestException(`Email send failed: ${details}`);
      }
      return;
    }

    if (provider === 'mock') {
      // Mock mode for local development without an email provider.
      console.log(`[Internably] email(mock) -> ${to} | ${subject}`);
      console.log(text);
      return;
    }

    throw new BadRequestException(`Unsupported email provider: ${provider}`);
  }

  private getVerificationLink(token: string) {
    const explicitBase = process.env.EMAIL_VERIFICATION_BASE_URL?.trim();
    const apiPublicBase =
      process.env.API_PUBLIC_BASE_URL?.trim() || process.env.PUBLIC_API_BASE_URL?.trim();
    const isProd = (process.env.NODE_ENV || '').toLowerCase() === 'production';
    const defaultBase = isProd
      ? 'https://internably.com/verify-email'
      : `${apiPublicBase || 'http://localhost:4000/api'}/auth/verify-email`;
    const base = explicitBase || defaultBase;
    const separator = base.includes('?') ? '&' : '?';
    return `${base}${separator}token=${encodeURIComponent(token)}`;
  }

  private inferUniversityFromEduEmail(email: string): string | undefined {
    const domain = this.normalizeEmail(email).split('@')[1] ?? '';
    const map: Record<string, string> = {
      'harvard.edu': 'Harvard University',
      'aamu.edu': 'Alabama A&M University',
      'utexas.edu': 'University of Texas',
    };

    for (const [key, school] of Object.entries(map)) {
      if (domain === key || domain.endsWith(`.${key}`)) return school;
    }
    return undefined;
  }

  private async sendVerificationEmail(email: string, token: string) {
    const verificationLink = this.getVerificationLink(token);
    await this.sendEmail({
      to: email,
      subject: 'Verify your Internably account',
      text: `Welcome to Internably.\n\nVerify your email by opening this link:\n${verificationLink}\n\nThis link expires in 24 hours.`,
      html: `
        <div style="font-family:Arial,sans-serif;line-height:1.5;color:#111">
          <h2>Welcome to Internably</h2>
          <p>Verify your email to activate your account.</p>
          <p>
            <a href="${verificationLink}" style="display:inline-block;padding:10px 14px;background:#0E8F2C;color:#F6F3EA;text-decoration:none;border-radius:8px;font-weight:700">
              Verify email
            </a>
          </p>
          <p>If the button does not work, open this link:</p>
          <p><a href="${verificationLink}">${verificationLink}</a></p>
          <p>This link expires in 24 hours.</p>
        </div>
      `,
    });
    return verificationLink;
  }

  private async sendPasswordResetEmail(email: string, code: string) {
    await this.sendEmail({
      to: email,
      subject: 'Reset your Internably password',
      text: `Your Internably password reset code is ${code}.\n\nThis code expires in 15 minutes. If you did not request this, you can ignore this email.`,
      html: `
        <div style="font-family:Arial,sans-serif;line-height:1.5;color:#111">
          <h2>Reset your Internably password</h2>
          <p>Enter this one-time code in the Internably app:</p>
          <p style="font-size:30px;letter-spacing:8px;font-weight:800;margin:20px 0">${code}</p>
          <p>This code expires in 15 minutes.</p>
          <p>If you did not request a password reset, you can ignore this email.</p>
        </div>
      `,
    });
  }

  private async sendVerificationCodeEmail(email: string, code: string) {
    await this.sendEmail({
      to: email,
      subject: 'Verify your Internably account',
      text: `Your Internably email verification code is ${code}.\n\nEnter it in the app within 15 minutes. If you did not request this code, you can ignore this email.`,
      html: `
        <div style="font-family:Arial,sans-serif;line-height:1.5;color:#111">
          <h2>Verify your Internably account</h2>
          <p>Enter this one-time code in the Internably app:</p>
          <p style="font-size:30px;letter-spacing:8px;font-weight:800;margin:20px 0">${code}</p>
          <p>This code expires in 15 minutes.</p>
          <p>If you did not request it, you can ignore this email.</p>
        </div>
      `,
    });
  }

  private async getGoogleTokenInfo(idToken: string): Promise<GoogleTokenInfo> {
    const url = `https://oauth2.googleapis.com/tokeninfo?id_token=${encodeURIComponent(idToken)}`;
    const response = await fetch(url);
    if (!response.ok) {
      throw new UnauthorizedException('Invalid Google token.');
    }
    return (await response.json()) as GoogleTokenInfo;
  }

  private parseGoogleEmailVerified(value: string | boolean | undefined) {
    if (typeof value === 'boolean') return value;
    return value === 'true';
  }

  private async createUniqueUsername(seedValue: string) {
    const cleaned = seedValue
      .toLowerCase()
      .replace(/[^a-z0-9._]/g, '')
      .slice(0, 24);
    const base = cleaned || 'student';
    let candidate = base;
    let counter = 1;

    while (await this.prisma.user.findUnique({ where: { username: candidate } })) {
      counter += 1;
      candidate = `${base}${counter}`;
    }
    return candidate;
  }

  private initialProfile(email: string, username: string) {
    const university = this.inferUniversityFromEduEmail(email);
    return {
      create: {
        firstName: username,
        lastName: '',
        ...(university
          ? { school: { connectOrCreate: { where: { name: university }, create: { name: university } } } }
          : {}),
      },
    };
  }

  private async beginEmailSignup(email: string, username: string, password: string, appleSignupHash: string | null = null) {
    this.ensureVerificationCodeDelivery();
    const signupAttempt = this.generateVerificationToken();
    const passwordHash = await bcrypt.hash(password, 10);
    const now = new Date();
    const { code, data } = this.createEmailVerificationCode(email, now);
    const pending = { username, passwordHash, attemptHash: this.hashVerificationToken(signupAttempt), appleSignupHash, ...data };
    const created = await this.prisma.pendingEmailSignup.createMany({
      data: { email, ...pending },
      skipDuplicates: true,
    });
    if (!created.count) {
      const restarted = await this.prisma.pendingEmailSignup.updateMany({
        where: { email, requestedAt: { lte: new Date(now.getTime() - EMAIL_CODE_RESEND_MS) } },
        data: pending,
      });
      if (!restarted.count) throw new BadRequestException('Please wait a minute before requesting another signup code.');
    }
    await this.sendVerificationCodeEmail(email, code);
    return {
      signupAttempt,
      requiresEmailVerification: true,
      requiresApproval: false,
      message: 'Check your .edu inbox for a 6-digit verification code.',
    };
  }

  async register(dto: RegisterDto) {
    const normalizedEmail = this.normalizeEmail(dto.email);
    if (!this.isEduEmail(normalizedEmail)) {
      throw new BadRequestException(this.studentOnlyMessage);
    }
    requireAdultConfirmation(dto.ageConfirmed);
    const localPart = normalizedEmail.split('@')[0] ?? '';
    const usernameSeed = dto.username?.trim() || localPart;
    const exists = await this.prisma.user.findFirst({
      where: { email: normalizedEmail },
    });
    if (exists) throw new BadRequestException('Email already exists');
    if (dto.verificationMethod === 'code') {
      return this.beginEmailSignup(normalizedEmail, usernameSeed, dto.password);
    }

    // Keep link signup available for clients released before in-app verification.
    const username = await this.createUniqueUsername(usernameSeed);
    const passwordHash = await bcrypt.hash(dto.password, 10);
    const token = this.generateVerificationToken();
    const user = await this.prisma.user.create({
      data: {
        email: normalizedEmail,
        username,
        passwordHash,
        verificationTokenHash: this.hashVerificationToken(token),
        verificationTokenExpiresAt: new Date(Date.now() + 24 * 60 * 60_000),
        // A new .edu signup does not need manual approval. Login still requires inbox verification.
        isApproved: true,
        profile: this.initialProfile(normalizedEmail, username),
      },
    });

    const verificationLink = await this.sendVerificationEmail(user.email, token);
    return {
      userId: user.id,
      requiresEmailVerification: true,
      requiresApproval: false,
      message: 'Check your .edu inbox to verify your email, then log in.',
      verificationLink: process.env.NODE_ENV === 'production' ? undefined : verificationLink,
    };
  }

  async login(dto: LoginDto) {
    const normalizedEmail = this.normalizeEmail(dto.email);
    const user = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (!user) throw new UnauthorizedException('Invalid credentials');
    const ok = await bcrypt.compare(dto.password, user.passwordHash);
    if (!ok) throw new UnauthorizedException('Invalid credentials');
    if (!user.isVerified) {
      throw new UnauthorizedException('Email not verified. Check your .edu inbox and verify your account.');
    }
    if (!user.isApproved) throw new UnauthorizedException('Application not approved yet');

    const tokens = await this.startSession(user);

    return { user, ...tokens };
  }

  appleStatus() {
    return { enabled: this.apple.enabled() };
  }

  appleChallenge(linkUserId?: string) {
    return this.apple.challenge(linkUserId);
  }

  private requireAppleEligible(user: AppleUser | null): asserts user is AppleUser {
    if (!user || !user.isVerified || !user.isApproved || !this.isEduEmail(user.email)) {
      throw new UnauthorizedException('Sign in with Apple requires an active Internably account with a verified .edu email.');
    }
  }

  private async finishAppleLogin(user: AppleUser) {
    this.requireAppleEligible(user);
    const tokens = await this.startSession(user);
    return { status: 'signedIn' as const, ...tokens };
  }

  async appleLogin(dto: AppleAuthDto) {
    const credential = await this.apple.authenticate(dto);
    const { subject, refreshTokenCiphertext } = credential;
    const now = new Date();
    await this.prisma.appleIdentity.deleteMany({ where: { userId: null, signupExpiresAt: { lte: now } } });
    const signupToken = this.generateVerificationToken();
    const grant = { signupTokenHash: appleTokenHash(signupToken), signupExpiresAt: new Date(now.getTime() + APPLE_SIGNUP_TTL_MS), refreshTokenCiphertext };
    const created = await this.prisma.appleIdentity.createMany({ data: { subject, ...grant }, skipDuplicates: true });
    if (created.count) return { status: 'verifySchoolEmail' as const, signupToken };

    const renewed = await this.prisma.appleIdentity.updateMany({ where: { subject, userId: null }, data: grant });
    if (renewed.count) return { status: 'verifySchoolEmail' as const, signupToken };

    const identity = await this.prisma.appleIdentity.findUnique({ where: { subject }, include: { user: { select: appleUserSelect } } });
    const user = identity?.user ?? null;
    this.requireAppleEligible(user);
    const stored = await this.prisma.appleIdentity.updateMany({ where: { subject, userId: user.id }, data: { refreshTokenCiphertext } });
    if (!stored.count) throw new UnauthorizedException('Apple sign-in expired. Please start again.');
    return this.finishAppleLogin(user);
  }

  async appleLinkStatus(userId: string) {
    const identity = await this.prisma.appleIdentity.findUnique({ where: { userId }, select: { userId: true } });
    return { linked: Boolean(identity) };
  }

  async linkApple(userId: string, dto: AppleAuthDto) {
    const user = await this.prisma.user.findUnique({ where: { id: userId }, select: appleUserSelect });
    this.requireAppleEligible(user);
    const { subject, refreshTokenCiphertext } = await this.apple.authenticate(dto, userId);
    try {
      const created = await this.prisma.appleIdentity.createMany({ data: { subject, userId, refreshTokenCiphertext }, skipDuplicates: true });
      if (created.count) return { linked: true };
      const updated = await this.prisma.appleIdentity.updateMany({
        where: { subject, OR: [{ userId: null }, { userId }] },
        data: { userId, refreshTokenCiphertext, signupTokenHash: null, signupExpiresAt: null },
      });
      if (updated.count) return { linked: true };
    } catch (error) {
      if (!(error instanceof Prisma.PrismaClientKnownRequestError) || error.code !== 'P2002') throw error;
    }
    throw new ConflictException('This Apple Account or Internably account is already linked to a different account.');
  }

  private async requireAppleSignup(signupToken: string) {
    this.apple.requireEnabled();
    const signupTokenHash = appleTokenHash(signupToken);
    const grant = await this.prisma.appleIdentity.findFirst({
      where: { signupTokenHash, userId: null, signupExpiresAt: { gt: new Date() } }, select: { subject: true },
    });
    if (!grant) throw new UnauthorizedException('Apple sign-in expired. Please start again.');
    return signupTokenHash;
  }

  async startAppleSignup(dto: AppleSignupDto) {
    const email = this.normalizeEmail(dto.email);
    if (!this.isEduEmail(email)) throw new BadRequestException(this.studentOnlyMessage);
    requireAdultConfirmation(dto.ageConfirmed);
    const hash = await this.requireAppleSignup(dto.signupToken);
    if (await this.prisma.user.findUnique({ where: { email }, select: { id: true } })) {
      throw new ConflictException('This school email already has an Internably account. Sign in as usual, then link Apple in Settings.');
    }
    const existing = await this.prisma.pendingEmailSignup.findUnique({ where: { appleSignupHash: hash }, select: { email: true } });
    if (existing && existing.email !== email) {
      throw new ConflictException('To use a different school email, go back and choose Continue with Apple again.');
    }
    try {
      return await this.beginEmailSignup(email, email.split('@')[0], this.generateVerificationToken(), hash);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') {
        throw new ConflictException('An email code was already requested. Check your inbox or try again in a minute.');
      }
      throw error;
    }
  }

  async verifyAppleSignup(dto: VerifyAppleSignupDto) {
    const email = this.normalizeEmail(dto.email);
    if (!this.isEduEmail(email)) throw new BadRequestException(this.studentOnlyMessage);
    requireAdultConfirmation(dto.ageConfirmed);
    const hash = await this.requireAppleSignup(dto.signupToken);
    const user = await this.completeEmailSignup(email, dto.code, dto.signupAttempt, hash);
    return this.finishAppleLogin(user);
  }

  async verifyEmail(token: string) {
    const tokenHash = this.hashVerificationToken(token);
    const user = await this.prisma.user.findUnique({
      where: { verificationTokenHash: tokenHash },
    });

    if (!user) {
      throw new BadRequestException('Invalid or expired verification token.');
    }

    if (!user.verificationTokenExpiresAt || user.verificationTokenExpiresAt < new Date()) {
      throw new BadRequestException('Verification token has expired.');
    }

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        isVerified: true,
        verificationTokenHash: null,
        verificationTokenExpiresAt: null,
      },
    });

    return { message: 'Email verified successfully. You can now log in.' };
  }

  async resendVerificationEmail(email: string) {
    const normalizedEmail = this.normalizeEmail(email);
    const user = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (!user) {
      return { message: 'If that email exists, a verification link has been sent.' };
    }

    if (user.isVerified) {
      return { message: 'Email is already verified. Please log in.' };
    }

    const rawVerificationToken = this.generateVerificationToken();
    const verificationTokenHash = this.hashVerificationToken(rawVerificationToken);
    const verificationTokenExpiresAt = new Date(Date.now() + 24 * 60 * 60 * 1000);

    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        verificationTokenHash,
        verificationTokenExpiresAt,
      },
    });

    const verificationLink = await this.sendVerificationEmail(normalizedEmail, rawVerificationToken);
    return {
      message: 'Verification email sent. Check your .edu inbox.',
      verificationLink: process.env.NODE_ENV === 'production' ? undefined : verificationLink,
    };
  }

  async resendVerificationCode(email: string, signupAttempt?: string) {
    const normalizedEmail = this.normalizeEmail(email);
    const response = { message: 'If that .edu address is awaiting verification, check its inbox for a code.' };
    if (!this.isEduEmail(normalizedEmail)) return response;
    this.ensureVerificationCodeDelivery();

    if (signupAttempt) {
      const now = new Date();
      const { code, data } = this.createEmailVerificationCode(normalizedEmail, now);
      const refreshed = await this.prisma.pendingEmailSignup.updateMany({
        where: {
          email: normalizedEmail,
          appleSignupHash: null,
          attemptHash: this.hashVerificationToken(signupAttempt),
          requestedAt: { lte: new Date(now.getTime() - EMAIL_CODE_RESEND_MS) },
        },
        data,
      });
      if (refreshed.count) await this.sendVerificationCodeEmail(normalizedEmail, code);
      return response;
    }

    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, isVerified: true },
    });
    if (!user || user.isVerified) return response;

    const now = new Date();
    const { code, data } = this.createEmailVerificationCode(normalizedEmail, now);
    // Only one request can issue a code during each cooldown window, even across API workers.
    const created = await this.prisma.emailVerificationCode.createMany({
      data: { userId: user.id, ...data },
      skipDuplicates: true,
    });
    if (!created.count) {
      const refreshed = await this.prisma.emailVerificationCode.updateMany({
        where: {
          userId: user.id,
          requestedAt: { lte: new Date(now.getTime() - EMAIL_CODE_RESEND_MS) },
          user: { isVerified: false },
        },
        data,
      });
      if (!refreshed.count) return response;
    }

    await this.sendVerificationCodeEmail(normalizedEmail, code);
    return response;
  }

  private invalidEmailVerificationCode() {
    return new BadRequestException('Invalid or expired verification code. You can request a new one.');
  }

  private emailVerificationCodeMatches(email: string, code: string, codeHash: string) {
    const expected = Buffer.from(codeHash, 'hex');
    const received = Buffer.from(this.hashEmailVerificationCode(email, code), 'hex');
    return expected.length === received.length && crypto.timingSafeEqual(expected, received);
  }

  private async completeEmailSignup(email: string, code: string, signupAttempt: string, appleSignupHash: string | null = null) {
    const pending = await this.prisma.pendingEmailSignup.findUnique({ where: { email } });
    const attemptHash = this.hashVerificationToken(signupAttempt);
    if (!pending || (pending.appleSignupHash ?? null) !== appleSignupHash || pending.attemptHash !== attemptHash || pending.expiresAt <= new Date() || pending.attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
      throw this.invalidEmailVerificationCode();
    }

    const activeChallenge = {
      email,
      appleSignupHash,
      attemptHash,
      codeHash: pending.codeHash,
      requestedAt: pending.requestedAt,
      attempts: { lt: EMAIL_CODE_MAX_ATTEMPTS },
      expiresAt: { gt: new Date() },
    };
    if (!this.emailVerificationCodeMatches(email, code, pending.codeHash)) {
      await this.prisma.pendingEmailSignup.updateMany({
        where: activeChallenge,
        data: { attempts: { increment: 1 } },
      });
      throw this.invalidEmailVerificationCode();
    }

    const username = await this.createUniqueUsername(pending.username);
    return this.prisma.$transaction(async (prisma) => {
      const consumed = await prisma.pendingEmailSignup.deleteMany({
        where: { ...activeChallenge, expiresAt: { gt: new Date() } },
      });
      if (!consumed.count) throw this.invalidEmailVerificationCode();
      if (await prisma.user.findUnique({ where: { email }, select: { id: true } })) {
        throw new BadRequestException('Email already exists. Please log in.');
      }
      const user = await prisma.user.create({
        data: {
          email,
          username,
          passwordHash: pending.passwordHash,
          isVerified: true,
          isApproved: true,
          profile: this.initialProfile(email, username),
        },
        select: appleUserSelect,
      });
      if (appleSignupHash) {
        const linked = await prisma.appleIdentity.updateMany({
          where: { signupTokenHash: appleSignupHash, userId: null, signupExpiresAt: { gt: new Date() } },
          data: { userId: user.id, signupTokenHash: null, signupExpiresAt: null },
        });
        if (!linked.count) throw new UnauthorizedException('Apple sign-in expired. Please start again.');
      }
      return user;
    });
  }

  async verifyEmailCode(email: string, code: string, signupAttempt?: string, ageConfirmed?: boolean) {
    const normalizedEmail = this.normalizeEmail(email);
    const invalidCode = () => this.invalidEmailVerificationCode();
    if (!this.isEduEmail(normalizedEmail)) throw invalidCode();
    if (signupAttempt) {
      requireAdultConfirmation(ageConfirmed);
      await this.completeEmailSignup(normalizedEmail, code, signupAttempt);
      return { message: 'Email verified and account created. You can now log in.' };
    }

    const user = await this.prisma.user.findUnique({
      where: { email: normalizedEmail },
      select: { id: true, isVerified: true, emailVerificationCode: true },
    });
    const entry = user?.emailVerificationCode;
    if (!user || user.isVerified || !entry || entry.expiresAt <= new Date() || entry.attempts >= EMAIL_CODE_MAX_ATTEMPTS) {
      throw invalidCode();
    }

    if (!this.emailVerificationCodeMatches(normalizedEmail, code, entry.codeHash)) {
      await this.prisma.emailVerificationCode.updateMany({
        where: {
          userId: user.id,
          codeHash: entry.codeHash,
          requestedAt: entry.requestedAt,
          attempts: { lt: EMAIL_CODE_MAX_ATTEMPTS },
          expiresAt: { gt: new Date() },
        },
        data: { attempts: { increment: 1 } },
      });
      throw invalidCode();
    }

    const verified = await this.prisma.$transaction(async (prisma) => {
      const consumed = await prisma.emailVerificationCode.deleteMany({
        where: {
          userId: user.id,
          codeHash: entry.codeHash,
          requestedAt: entry.requestedAt,
          attempts: { lt: EMAIL_CODE_MAX_ATTEMPTS },
          expiresAt: { gt: new Date() },
        },
      });
      if (!consumed.count) return false;
      const updated = await prisma.user.updateMany({
        where: { id: user.id, isVerified: false },
        data: { isVerified: true, verificationTokenHash: null, verificationTokenExpiresAt: null },
      });
      return updated.count > 0;
    });
    if (!verified) throw invalidCode();

    return { message: 'Email verified successfully. You can now log in.' };
  }

  async googleAuth(idToken: string, ageConfirmed?: boolean) {
    if (!idToken) {
      throw new BadRequestException('Google idToken is required.');
    }

    const tokenInfo = await this.getGoogleTokenInfo(idToken);
    const normalizedEmail = this.normalizeEmail(tokenInfo.email ?? '');
    const emailVerified = this.parseGoogleEmailVerified(tokenInfo.email_verified);

    if (!normalizedEmail || !emailVerified) {
      throw new UnauthorizedException('Google account email is not verified.');
    }
    if (!this.isEduEmail(normalizedEmail)) {
      throw new BadRequestException(this.studentOnlyMessage);
    }

    const configuredClientIds = (process.env.GOOGLE_CLIENT_IDS || process.env.GOOGLE_CLIENT_ID || '')
      .split(',')
      .map((value) => value.trim())
      .filter(Boolean);
    if (configuredClientIds.length > 0 && !configuredClientIds.includes(tokenInfo.aud ?? '')) {
      throw new UnauthorizedException('Google token audience mismatch.');
    }

    const localPart = normalizedEmail.split('@')[0] ?? 'student';
    let user = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });

    if (!user) {
      requireAdultConfirmation(ageConfirmed);
      const username = await this.createUniqueUsername(localPart);
      const passwordHash = await bcrypt.hash(crypto.randomBytes(32).toString('hex'), 10);
      const inferredUniversity = this.inferUniversityFromEduEmail(normalizedEmail);

      const displayName = tokenInfo.name?.trim() ?? '';
      const fallbackFirstName = displayName.split(' ')[0] || localPart;
      const fallbackLastName = displayName.split(' ').slice(1).join(' ') || '';

      user = await this.prisma.user.create({
        data: {
          email: normalizedEmail,
          username,
          passwordHash,
          isVerified: true,
          isApproved: true,
          profile: {
            create: {
              firstName: tokenInfo.given_name?.trim() || fallbackFirstName,
              lastName: tokenInfo.family_name?.trim() || fallbackLastName,
              avatarUrl: tokenInfo.picture ?? null,
              ...(inferredUniversity
                ? {
                    school: {
                      connectOrCreate: {
                        where: { name: inferredUniversity },
                        create: { name: inferredUniversity },
                      },
                    },
                  }
                : {}),
            },
          },
        },
      });
    }

    if (!user.isVerified) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { isVerified: true },
      });
      user.isVerified = true;
    }

    if (!user.isApproved) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: { isApproved: true },
      });
      user.isApproved = true;
    }

    const tokens = await this.startSession(user);

    return { user, ...tokens };
  }

  async refresh(refreshToken: string) {
    try {
      const payload = await this.jwtService.verifyAsync<{ sub: string; email: string; role: SessionUser['role']; sid?: string }>(
        refreshToken,
        { secret: this.getRefreshSecret() },
      );

      const match = await this.findMatchingActiveRefreshSession(payload.sub, refreshToken, payload.sid);
      if (!match) {
        await this.detectRefreshTokenReuse(payload.sub, refreshToken, payload.sid);
        throw new UnauthorizedException('Invalid refresh token');
      }
      const id = crypto.randomUUID();
      const tokens = await this.signTokens({ id: payload.sub, email: payload.email, role: payload.role }, id);
      const session = await this.refreshSessionData(payload.sub, id, tokens.refreshToken);
      await this.prisma.$transaction(async (tx) => {
        const { count } = await tx.refreshToken.updateMany({
          where: { id: match.id, revokedAt: null },
          data: { revokedAt: new Date() },
        });
        if (!count) throw new UnauthorizedException('Invalid refresh token');
        await tx.refreshToken.create({ data: session });
        await tx.pushDevice.updateMany({ where: { sessionId: match.id, userId: payload.sub }, data: { sessionId: id } });
      });
      return tokens;
    } catch (error) {
      if (error instanceof UnauthorizedException) throw error;
      throw new UnauthorizedException('Invalid refresh token');
    }
  }

  async logout(userId: string, refreshToken: string, sessionId?: string) {
    if (sessionId) {
      await this.prisma.refreshToken.updateMany({ where: { id: sessionId, userId, revokedAt: null }, data: { revokedAt: new Date() } });
      return { success: true };
    }
    const sessions = await this.prisma.refreshToken.findMany({ where: { userId, revokedAt: null } });
    for (const session of sessions) {
      const match = await bcrypt.compare(refreshToken, session.tokenHash);
      if (match) {
        await this.prisma.refreshToken.update({ where: { id: session.id }, data: { revokedAt: new Date() } });
        return { success: true };
      }
    }
    return { success: true };
  }

  async me(userId: string) {
    return this.prisma.user.findUnique({
      where: { id: userId },
      include: { profile: true },
    });
  }

  async forgotPassword(email: string) {
    const normalizedEmail = this.normalizeEmail(email);
    const response = this.passwordResetResponse();

    if (
      (process.env.NODE_ENV || '').toLowerCase() === 'production' &&
      this.getEmailProvider() !== 'resend'
    ) {
      throw new ServiceUnavailableException('Password reset email delivery is not configured.');
    }

    const user = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });
    if (!user) return response;

    const now = new Date();
    const cooldownStartedAt = new Date(now.getTime() - 60_000);
    if (user.passwordResetRequestedAt && user.passwordResetRequestedAt > cooldownStartedAt) {
      return response;
    }

    const code = this.generatePasswordResetCode();
    await this.prisma.user.update({
      where: { id: user.id },
      data: {
        passwordResetCodeHash: this.hashPasswordResetCode(normalizedEmail, code),
        passwordResetCodeExpiresAt: new Date(now.getTime() + 15 * 60_000),
        passwordResetRequestedAt: now,
        passwordResetAttempts: 0,
      },
    });

    try {
      await this.sendPasswordResetEmail(normalizedEmail, code);
    } catch (error) {
      await this.prisma.user.update({
        where: { id: user.id },
        data: {
          passwordResetCodeHash: null,
          passwordResetCodeExpiresAt: null,
          passwordResetRequestedAt: null,
          passwordResetAttempts: 0,
        },
      });
      if (error instanceof BadRequestException) throw error;
      console.error('[Internably] Unable to send password reset email', error);
      return response;
    }

    return response;
  }

  async resetPassword(email: string, code: string, newPassword: string) {
    const normalizedEmail = this.normalizeEmail(email);
    const user = await this.prisma.user.findUnique({ where: { email: normalizedEmail } });
    const invalidCode = () => new BadRequestException('Invalid or expired password reset code.');

    if (
      !user?.passwordResetCodeHash ||
      !user.passwordResetCodeExpiresAt ||
      user.passwordResetCodeExpiresAt <= new Date() ||
      user.passwordResetAttempts >= 5
    ) {
      throw invalidCode();
    }

    const providedHash = this.hashPasswordResetCode(normalizedEmail, code);
    const expected = Buffer.from(user.passwordResetCodeHash, 'hex');
    const provided = Buffer.from(providedHash, 'hex');
    const matches = expected.length === provided.length && crypto.timingSafeEqual(expected, provided);

    if (!matches) {
      const nextAttempts = user.passwordResetAttempts + 1;
      await this.prisma.user.update({
        where: { id: user.id },
        data:
          nextAttempts >= 5
            ? {
                passwordResetCodeHash: null,
                passwordResetCodeExpiresAt: null,
                passwordResetAttempts: nextAttempts,
              }
            : { passwordResetAttempts: nextAttempts },
      });
      throw invalidCode();
    }

    const passwordHash = await bcrypt.hash(newPassword, 10);
    const passwordChangedAt = new Date();
    await this.prisma.$transaction([
      this.prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          passwordChangedAt,
          passwordResetCodeHash: null,
          passwordResetCodeExpiresAt: null,
          passwordResetRequestedAt: null,
          passwordResetAttempts: 0,
        },
      }),
      this.prisma.refreshToken.updateMany({
        where: { userId: user.id, revokedAt: null },
        data: { revokedAt: passwordChangedAt },
      }),
    ]);

    return { message: 'Password updated. Please log in with your new password.' };
  }
}

import * as bcrypt from 'bcryptjs';
import * as crypto from 'crypto';
import { AuthService } from './auth.service';

describe('AuthService', () => {
  const prisma = {
    user: {
      findFirst: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      updateMany: jest.fn(),
    },
    pendingEmailSignup: {
      createMany: jest.fn(),
      findUnique: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    emailVerificationCode: {
      createMany: jest.fn(),
      updateMany: jest.fn(),
      deleteMany: jest.fn(),
    },
    refreshToken: {
      findMany: jest.fn(),
      create: jest.fn(),
      updateMany: jest.fn(),
    },
    pushDevice: { updateMany: jest.fn() },
    $transaction: jest.fn(),
  };
  const jwtService = { signAsync: jest.fn(), verifyAsync: jest.fn() };
  let service: AuthService;

  beforeEach(() => {
    jest.resetAllMocks();
    process.env.JWT_ACCESS_SECRET = 'password-reset-test-secret';
    process.env.NODE_ENV = 'test';
    process.env.EMAIL_PROVIDER = 'mock';
    prisma.user.update.mockResolvedValue({});
    prisma.refreshToken.updateMany.mockResolvedValue({ count: 1 });
    prisma.$transaction.mockResolvedValue([]);
    service = new AuthService(prisma as never, jwtService as never, {} as never);
  });

  afterEach(() => {
    jest.restoreAllMocks();
  });

  it('should be defined', () => {
    expect(service).toBeDefined();
  });

  it('moves a device to the new session when rotating a refresh token', async () => {
    const refresh = 'old-refresh-token';
    prisma.refreshToken.findMany.mockResolvedValueOnce([{ id: 'old-session', tokenHash: await bcrypt.hash(refresh, 4) }]);
    jwtService.verifyAsync.mockResolvedValueOnce({ sub: 'viewer', email: 'viewer@example.edu', role: 'USER', sid: 'old-session' });
    jwtService.verifyAsync.mockResolvedValueOnce({ exp: Math.floor(Date.now() / 1000) + 3600 });
    jwtService.signAsync.mockResolvedValueOnce('new-access-token').mockResolvedValueOnce('new-refresh-token');
    prisma.$transaction.mockImplementationOnce(async (callback) => callback(prisma));

    await expect(service.refresh(refresh)).resolves.toEqual({ accessToken: 'new-access-token', refreshToken: 'new-refresh-token' });
    const newSessionId = jwtService.signAsync.mock.calls[0][0].sid;
    expect(newSessionId).toEqual(expect.any(String));
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { id: 'old-session', revokedAt: null }, data: { revokedAt: expect.any(Date) },
    });
    expect(prisma.refreshToken.create).toHaveBeenCalledWith({ data: expect.objectContaining({ id: newSessionId, userId: 'viewer' }) });
    expect(prisma.pushDevice.updateMany).toHaveBeenCalledWith({
      where: { sessionId: 'old-session', userId: 'viewer' }, data: { sessionId: newSessionId },
    });
  });

  it('revokes just the active device session at sign-out even if its access token was refreshed', async () => {
    await expect(service.logout('viewer', 'old-refresh-token', 'current-session')).resolves.toEqual({ success: true });
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { id: 'current-session', userId: 'viewer', revokedAt: null }, data: { revokedAt: expect.any(Date) },
    });
    expect(prisma.refreshToken.findMany).not.toHaveBeenCalled();
  });

  it('rejects a non-.edu email before creating an account', async () => {
    await expect(service.register({ email: 'student@example.com', password: 'ExamplePassword123!', verificationMethod: 'code', ageConfirmed: true }))
      .rejects.toThrow('valid .edu email address');

    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(prisma.pendingEmailSignup.createMany).not.toHaveBeenCalled();
  });

  it.each([undefined, false])('rejects registration when the age confirmation is %s', async (ageConfirmed) => {
    await expect(service.register({ email: 'student@example.edu', password: 'ExamplePassword123!', verificationMethod: 'code', ageConfirmed }))
      .rejects.toThrow('18 years old or older');
    expect(prisma.user.findFirst).not.toHaveBeenCalled();
    expect(prisma.pendingEmailSignup.createMany).not.toHaveBeenCalled();
  });

  it('requires confirmation when completing a pending signup, even if the code was sent earlier', async () => {
    await expect(service.verifyEmailCode('student@example.edu', '123456', 'a'.repeat(64), false))
      .rejects.toThrow('18 years old or older');
    expect(prisma.pendingEmailSignup.findUnique).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  function mockGoogleResponse(email: string, identity: { name?: string; given_name?: string; family_name?: string } = {}) {
    const aud = (process.env.GOOGLE_CLIENT_IDS || process.env.GOOGLE_CLIENT_ID || '')
      .split(',').map((value) => value.trim()).find(Boolean);
    jest.spyOn(global, 'fetch').mockResolvedValue({
      ok: true,
      json: async () => ({ email, email_verified: true, aud, ...identity }),
    } as Response);
    jwtService.signAsync.mockResolvedValueOnce('access-token').mockResolvedValueOnce('refresh-token');
    jwtService.verifyAsync.mockResolvedValue({});
  }

  it('does not create a Google account until the applicant confirms they are 18+', async () => {
    const email = 'new-student@example.edu';
    mockGoogleResponse(email);
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({ id: 'new-google-user', email, role: 'USER', isVerified: true, isApproved: true });

    await expect(service.googleAuth('test-google-token')).rejects.toMatchObject({
      response: expect.objectContaining({ code: 'ADULT_CONFIRMATION_REQUIRED' }),
    });
    expect(prisma.user.create).not.toHaveBeenCalled();
    expect(jwtService.signAsync).not.toHaveBeenCalled();
    await expect(service.googleAuth('test-google-token', true)).resolves.toMatchObject({ accessToken: 'access-token' });
    expect(prisma.user.create).toHaveBeenCalledTimes(1);
    expect(prisma.user.create.mock.calls[0][0].data).not.toHaveProperty('ageConfirmed');
    expect(prisma.user.create.mock.calls[0][0].data).toMatchObject({
      username: 'newstudent',
      profile: { create: { firstName: '', lastName: '' } },
    });
  });

  it('uses the name supplied by Google when creating a profile', async () => {
    const email = 'another-student@example.edu';
    mockGoogleResponse(email, { name: '  Alex   Taylor ' });
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.user.create.mockResolvedValue({ id: 'new-google-user', email, role: 'USER', isVerified: true, isApproved: true });

    await service.googleAuth('test-google-token', true);

    expect(prisma.user.create.mock.calls[0][0].data.profile.create).toMatchObject({
      firstName: 'Alex',
      lastName: 'Taylor',
    });
  });

  it('does not force an existing Google user to repeat signup age confirmation', async () => {
    const email = 'existing-student@example.edu';
    mockGoogleResponse(email);
    prisma.user.findUnique.mockResolvedValue({ id: 'existing-google-user', email, role: 'USER', isVerified: true, isApproved: true });
    await expect(service.googleAuth('test-google-token')).resolves.toMatchObject({ accessToken: 'access-token' });
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('emails a code and creates the student account only after a matching code is submitted', async () => {
    const email = 'student@example.edu';
    const password = 'ExamplePassword123!';
    const logs = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.pendingEmailSignup.createMany.mockResolvedValue({ count: 1 });

    const signup = await service.register({ email, username: 'StudentOne', password, verificationMethod: 'code', ageConfirmed: true });
    const signupAttempt = 'signupAttempt' in signup ? signup.signupAttempt! : '';
    const code = logs.mock.calls.map(([value]) => String(value)).join(' ').match(/verification code is (\d{6})/)?.[1];
    const pending = prisma.pendingEmailSignup.createMany.mock.calls[0][0].data;
    expect(signup).toMatchObject({ requiresEmailVerification: true, requiresApproval: false });
    expect(signup).not.toHaveProperty('userId');
    expect(signup).not.toHaveProperty('code');
    expect(signup).not.toHaveProperty('verificationLink');
    expect(signupAttempt).toMatch(/^[a-f0-9]{64}$/);
    expect(code).toMatch(/^\d{6}$/);
    expect(pending.codeHash).not.toBe(code);
    expect(pending.passwordHash).not.toBe(password);
    expect(await bcrypt.compare(password, pending.passwordHash)).toBe(true);
    expect(prisma.user.create).not.toHaveBeenCalled();

    prisma.pendingEmailSignup.findUnique.mockResolvedValue(pending);
    await expect(service.verifyEmailCode(email, code!, 'a'.repeat(64), true)).rejects.toThrow('Invalid or expired verification code');
    const wrongCode = code === '000000' ? '111111' : '000000';
    await expect(service.verifyEmailCode(email, wrongCode, signupAttempt, true)).rejects.toThrow('Invalid or expired verification code');
    expect(prisma.pendingEmailSignup.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      where: expect.objectContaining({ email, attempts: { lt: 5 }, codeHash: pending.codeHash }),
      data: { attempts: { increment: 1 } },
    }));
    expect(prisma.user.create).not.toHaveBeenCalled();

    prisma.$transaction.mockImplementation(async (callback) => callback(prisma));
    prisma.pendingEmailSignup.deleteMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    await expect(service.verifyEmailCode(email, code!, signupAttempt, true))
      .resolves.toMatchObject({ message: 'Email verified and account created. You can now log in.' });
    expect(prisma.user.create).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({
      email, username: 'studentone', passwordHash: pending.passwordHash, isApproved: true, isVerified: true,
      profile: { create: { firstName: '', lastName: '' } },
    }) }));

    await expect(service.verifyEmailCode(email, code!, signupAttempt, true)).rejects.toThrow('Invalid or expired verification code');
    expect(prisma.user.create).toHaveBeenCalledTimes(1);
  });

  it('does not create an account with an expired signup code or after five failed attempts', async () => {
    const email = 'student@example.edu';
    const attempt = 'b'.repeat(64);
    const attemptHash = crypto.createHash('sha256').update(attempt).digest('hex');
    prisma.pendingEmailSignup.findUnique
      .mockResolvedValueOnce({ attemptHash, expiresAt: new Date(Date.now() - 1000), attempts: 0 })
      .mockResolvedValueOnce({ attemptHash, expiresAt: new Date(Date.now() + 60_000), attempts: 5 });

    await expect(service.verifyEmailCode(email, '123456', attempt, true)).rejects.toThrow('Invalid or expired verification code');
    await expect(service.verifyEmailCode(email, '123456', attempt, true)).rejects.toThrow('Invalid or expired verification code');
    expect(prisma.pendingEmailSignup.deleteMany).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('resends a signup code only for the same pending attempt and after the cooldown', async () => {
    const email = 'student@example.edu';
    const attempt = 'c'.repeat(64);
    const logs = jest.spyOn(console, 'log').mockImplementation(() => undefined);
    prisma.pendingEmailSignup.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });

    const first = await service.resendVerificationCode(email, attempt);
    expect(logs).not.toHaveBeenCalled();
    const second = await service.resendVerificationCode(email, attempt);
    expect(first).toEqual(second);
    expect(prisma.pendingEmailSignup.updateMany).toHaveBeenCalledWith({
      where: {
        email,
        appleSignupHash: null,
        attemptHash: crypto.createHash('sha256').update(attempt).digest('hex'),
        requestedAt: { lte: expect.any(Date) },
      },
      data: expect.objectContaining({ attempts: 0, codeHash: expect.stringMatching(/^[a-f0-9]{64}$/) }),
    });
    expect(logs.mock.calls.map(([value]) => String(value)).join(' ')).toMatch(/verification code is \d{6}/);
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('allows a new .edu student to sign in after email verification without admin approval', async () => {
    const credentials = { email: 'student@example.edu', password: 'ExamplePassword123!' };
    const user = {
      id: 'new-student',
      email: credentials.email,
      role: 'USER',
      isVerified: false,
      isApproved: false,
      passwordHash: '',
      verificationTokenHash: null as string | null,
      verificationTokenExpiresAt: null as Date | null,
    };

    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    prisma.user.findUnique.mockImplementation(async ({ where }) => {
      if (where.email === user.email) return user;
      if (where.verificationTokenHash && where.verificationTokenHash === user.verificationTokenHash) return user;
      return null;
    });
    prisma.user.findFirst.mockResolvedValue(null);
    prisma.user.create.mockImplementation(async ({ data }) => Object.assign(user, data));
    prisma.user.update.mockImplementation(async ({ data }) => Object.assign(user, data));
    jwtService.signAsync.mockResolvedValueOnce('access-token').mockResolvedValueOnce('refresh-token');
    jwtService.verifyAsync.mockResolvedValue({});

    const registration = await service.register({ ...credentials, ageConfirmed: true });
    expect(registration).toMatchObject({ requiresEmailVerification: true, requiresApproval: false });
    await expect(service.login(credentials)).rejects.toThrow('Email not verified');
    expect(jwtService.signAsync).not.toHaveBeenCalled();

    if (!('verificationLink' in registration) || !registration.verificationLink) {
      throw new Error('Expected a verification link for a legacy signup');
    }
    const token = new URL(registration.verificationLink).searchParams.get('token')!;
    await service.verifyEmail(token);

    expect(user).toMatchObject({ isVerified: true, isApproved: true });
    await expect(service.login(credentials)).resolves.toMatchObject({ accessToken: 'access-token' });
    expect(prisma.refreshToken.create).toHaveBeenCalledTimes(1);
  });

  it('still blocks password sign-in for an existing account with approval disabled', async () => {
    const credentials = { email: 'restricted@example.edu', password: 'ExamplePassword123!' };
    prisma.user.findUnique.mockResolvedValue({
      id: 'restricted-student',
      email: credentials.email,
      passwordHash: await bcrypt.hash(credentials.password, 4),
      isVerified: true,
      isApproved: false,
    });

    await expect(service.login(credentials)).rejects.toThrow('Application not approved yet');
    expect(jwtService.signAsync).not.toHaveBeenCalled();
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('creates an expiring reset code without returning the code or token', async () => {
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'student@school.edu',
      passwordResetRequestedAt: null,
    });
    jest.spyOn(console, 'log').mockImplementation(() => undefined);

    const result = await service.forgotPassword(' Student@School.edu ');

    expect(result).toEqual({
      message: 'If that email exists, a 6-digit password reset code has been sent.',
    });
    expect(result).not.toHaveProperty('token');
    expect(result).not.toHaveProperty('code');
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: expect.objectContaining({
        passwordResetCodeHash: expect.stringMatching(/^[a-f0-9]{64}$/),
        passwordResetCodeExpiresAt: expect.any(Date),
        passwordResetRequestedAt: expect.any(Date),
        passwordResetAttempts: 0,
      }),
    });
  });

  it('uses the same response when the email does not exist', async () => {
    prisma.user.findUnique.mockResolvedValue(null);

    const result = await service.forgotPassword('missing@school.edu');

    expect(result.message).toContain('If that email exists');
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('resets the password once and revokes active refresh sessions', async () => {
    const email = 'student@school.edu';
    const code = '123456';
    const codeHash = crypto
      .createHmac('sha256', process.env.JWT_ACCESS_SECRET!)
      .update(`${email}:${code}`)
      .digest('hex');
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email,
      passwordResetCodeHash: codeHash,
      passwordResetCodeExpiresAt: new Date(Date.now() + 60_000),
      passwordResetAttempts: 0,
    });

    const result = await service.resetPassword(email, code, 'NewPassword123!');

    expect(result.message).toContain('Password updated');
    const update = prisma.user.update.mock.calls[0][0];
    expect(await bcrypt.compare('NewPassword123!', update.data.passwordHash)).toBe(true);
    expect(update.data).toEqual(
      expect.objectContaining({
        passwordResetCodeHash: null,
        passwordResetCodeExpiresAt: null,
        passwordResetRequestedAt: null,
        passwordResetAttempts: 0,
        passwordChangedAt: expect.any(Date),
      }),
    );
    expect(prisma.refreshToken.updateMany).toHaveBeenCalledWith({
      where: { userId: 'user-1', revokedAt: null },
      data: { revokedAt: expect.any(Date) },
    });
  });

  it('counts an invalid reset-code attempt', async () => {
    const email = 'student@school.edu';
    const codeHash = crypto
      .createHmac('sha256', process.env.JWT_ACCESS_SECRET!)
      .update(`${email}:123456`)
      .digest('hex');
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email,
      passwordResetCodeHash: codeHash,
      passwordResetCodeExpiresAt: new Date(Date.now() + 60_000),
      passwordResetAttempts: 0,
    });

    await expect(service.resetPassword(email, '654321', 'NewPassword123!')).rejects.toThrow(
      'Invalid or expired password reset code.',
    );
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'user-1' },
      data: { passwordResetAttempts: 1 },
    });
  });
});

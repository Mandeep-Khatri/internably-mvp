import { AuthService } from './auth.service';
import { appleTokenHash } from './apple-auth.service';

describe('Apple school enrollment', () => {
  const prisma = {
    user: { findUnique: jest.fn(), create: jest.fn() },
    pendingEmailSignup: { createMany: jest.fn(), findUnique: jest.fn(), updateMany: jest.fn(), deleteMany: jest.fn() },
    appleIdentity: { createMany: jest.fn(), updateMany: jest.fn(), findFirst: jest.fn(), findUnique: jest.fn(), deleteMany: jest.fn() },
    refreshToken: { create: jest.fn() },
    $transaction: jest.fn(),
  };
  const jwt = { signAsync: jest.fn(), verifyAsync: jest.fn() };
  const apple = { authenticate: jest.fn(), requireEnabled: jest.fn() };
  const service = new AuthService(prisma as never, jwt as never, apple as never);
  const credential = { nonce: 'a'.repeat(64), identityToken: 'signed-token', authorizationCode: 'apple-code' };
  const identity = { subject: 'stable-apple-id', refreshTokenCiphertext: 'encrypted' };
  const request = { email: 'student@example.edu', signupToken: 'b'.repeat(64), ageConfirmed: true };
  const verifiedUser = { id: 'student', email: request.email, role: 'USER', isVerified: true, isApproved: true };

  beforeEach(() => {
    jest.resetAllMocks();
    apple.authenticate.mockResolvedValue(identity);
    process.env.EMAIL_PROVIDER = 'mock';
  });
  afterEach(() => jest.restoreAllMocks());

  it('returns a pending grant, not access, for a new Apple identity', async () => {
    prisma.appleIdentity.createMany.mockResolvedValue({ count: 1 });
    const result = await service.appleLogin(credential);
    expect(result).toEqual({ status: 'verifySchoolEmail', signupToken: expect.stringMatching(/^[a-f0-9]{64}$/) });
    expect(prisma.appleIdentity.createMany).toHaveBeenCalledWith(expect.objectContaining({
      data: expect.objectContaining({ ...identity, signupTokenHash: appleTokenHash((result as { signupToken: string }).signupToken) }),
    }));
    expect(jwt.signAsync).not.toHaveBeenCalled();
    expect(prisma.user.create).not.toHaveBeenCalled();
  });

  it('signs a returning student in by Apple subject, ignoring the Apple email', async () => {
    apple.authenticate.mockResolvedValue({ ...identity, email: 'relay@privaterelay.appleid.com' });
    prisma.appleIdentity.createMany.mockResolvedValue({ count: 0 });
    prisma.appleIdentity.updateMany.mockResolvedValueOnce({ count: 0 }).mockResolvedValueOnce({ count: 1 });
    prisma.appleIdentity.findUnique.mockResolvedValue({ user: verifiedUser });
    jwt.signAsync.mockResolvedValueOnce('access').mockResolvedValueOnce('refresh');
    await expect(service.appleLogin(credential)).resolves.toEqual({ status: 'signedIn', accessToken: 'access', refreshToken: 'refresh' });
    expect(prisma.appleIdentity.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { subject: identity.subject } }));
    expect(prisma.user.findUnique).not.toHaveBeenCalled();
  });

  it('refuses Apple sessions for an ineligible account', async () => {
    prisma.appleIdentity.createMany.mockResolvedValue({ count: 0 });
    prisma.appleIdentity.updateMany.mockResolvedValue({ count: 0 });
    prisma.appleIdentity.findUnique.mockResolvedValue({ user: { ...verifiedUser, isVerified: false } });
    await expect(service.appleLogin(credential)).rejects.toThrow('verified .edu');
    expect(jwt.signAsync).not.toHaveBeenCalled();
  });

  it('requires a school inbox, age confirmation, and a live Apple grant before sending a code', async () => {
    await expect(service.startAppleSignup({ ...request, email: 'student@example.com' })).rejects.toThrow('valid .edu');
    await expect(service.startAppleSignup({ ...request, ageConfirmed: false })).rejects.toThrow('18 years old');
    prisma.appleIdentity.findFirst.mockResolvedValue(null);
    await expect(service.startAppleSignup(request)).rejects.toThrow('expired');
    expect(prisma.pendingEmailSignup.createMany).not.toHaveBeenCalled();
  });

  it('requires existing users to link while signed in and never moves an Apple identity between accounts', async () => {
    prisma.appleIdentity.findFirst.mockResolvedValue(identity);
    prisma.user.findUnique.mockResolvedValue(verifiedUser);
    await expect(service.startAppleSignup(request)).rejects.toThrow('link Apple in Settings');
    expect(prisma.pendingEmailSignup.createMany).not.toHaveBeenCalled();
    prisma.appleIdentity.createMany.mockResolvedValue({ count: 0 });
    prisma.appleIdentity.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.linkApple(verifiedUser.id, credential)).rejects.toThrow('already linked');
    expect(apple.authenticate).toHaveBeenCalledWith(credential, verifiedUser.id);
    expect(prisma.appleIdentity.updateMany.mock.calls[0][0].where).toEqual({ subject: identity.subject, OR: [{ userId: null }, { userId: verifiedUser.id }] });
  });

  it('only creates the account and links Apple in the same transaction after the correct school code', async () => {
    const log = jest.spyOn(console, 'log').mockImplementation(() => {});
    prisma.appleIdentity.findFirst.mockResolvedValue(identity);
    prisma.user.findUnique.mockResolvedValue(null);
    prisma.pendingEmailSignup.findUnique.mockResolvedValue(null);
    prisma.pendingEmailSignup.createMany.mockResolvedValue({ count: 1 });
    const { signupAttempt } = await service.startAppleSignup(request);
    const code = log.mock.calls.flat().join(' ').match(/code is (\d{6})/)![1];
    const pending = prisma.pendingEmailSignup.createMany.mock.calls[0][0].data;
    expect(pending.appleSignupHash).toBe(appleTokenHash(request.signupToken));
    prisma.pendingEmailSignup.findUnique.mockResolvedValue(pending);
    await expect(service.verifyEmailCode(request.email, code, signupAttempt, true)).rejects.toThrow('Invalid or expired');
    await expect(service.verifyAppleSignup({ ...request, signupAttempt, code: code === '000000' ? '111111' : '000000' })).rejects.toThrow('Invalid or expired');
    expect(prisma.pendingEmailSignup.updateMany).toHaveBeenCalledWith(expect.objectContaining({ data: { attempts: { increment: 1 } } }));
    expect(prisma.user.create).not.toHaveBeenCalled();

    prisma.$transaction.mockImplementation((run) => run(prisma));
    prisma.pendingEmailSignup.deleteMany.mockResolvedValueOnce({ count: 1 }).mockResolvedValueOnce({ count: 0 });
    prisma.user.create.mockResolvedValue(verifiedUser);
    prisma.appleIdentity.updateMany.mockResolvedValue({ count: 1 });
    jwt.signAsync.mockResolvedValueOnce('access').mockResolvedValueOnce('refresh');
    await expect(service.verifyAppleSignup({ ...request, signupAttempt, code })).resolves.toMatchObject({ status: 'signedIn' });
    await expect(service.verifyAppleSignup({ ...request, signupAttempt, code })).rejects.toThrow('Invalid or expired');
    expect(prisma.user.create).toHaveBeenCalledTimes(1);
    expect(prisma.appleIdentity.updateMany).toHaveBeenCalledWith(expect.objectContaining({
      data: { userId: 'student', signupTokenHash: null, signupExpiresAt: null },
    }));
  });
});

import { JwtService } from '@nestjs/jwt';
import { generateKeyPairSync, randomBytes } from 'node:crypto';
import { AppleAuthService, appleTokenHash } from './apple-auth.service';

describe('Sign in with Apple token validation', () => {
  const issuer = 'https://appleid.apple.com';
  const bundleId = 'com.example.test';
  const nonce = 'a'.repeat(64);
  const subject = 'apple-subject';
  const jwt = new JwtService();
  const rsa = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const ec = generateKeyPairSync('ec', { namedCurve: 'prime256v1', privateKeyEncoding: { type: 'pkcs8', format: 'pem' }, publicKeyEncoding: { type: 'spki', format: 'pem' } });
  const prisma = { appleAuthNonce: { create: jest.fn(), findFirst: jest.fn(), deleteMany: jest.fn() } };
  let service: AppleAuthService;
  const config = {
    APPLE_SIGN_IN_ENABLED: 'true', APPLE_CLIENT_ID: bundleId, APPLE_TEAM_ID: 'test-team', APPLE_KEY_ID: 'test-key',
    APPLE_PRIVATE_KEY: ec.privateKey, APPLE_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString('base64'),
  };
  const previous = Object.fromEntries(Object.keys(config).map((key) => [key, process.env[key]]));

  beforeEach(() => {
    jest.resetAllMocks();
    Object.assign(process.env, config);
    service = new AppleAuthService(prisma as never, jwt);
    prisma.appleAuthNonce.findFirst.mockResolvedValue({ hash: appleTokenHash(nonce) });
    prisma.appleAuthNonce.deleteMany.mockResolvedValue({ count: 1 });
  });
  afterEach(() => {
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    jest.restoreAllMocks();
  });

  function idToken({ audience = bundleId, tokenNonce = nonce, appleSubject = subject } = {}) {
    return jwt.sign({ nonce: tokenNonce }, {
      privateKey: rsa.privateKey.export({ type: 'pkcs8', format: 'pem' }), algorithm: 'RS256', keyid: 'provider-key', issuer, audience, subject: appleSubject, expiresIn: '3m',
    });
  }

  function mockApple(exchangedToken = idToken()) {
    return jest.spyOn(global, 'fetch').mockImplementation(async (url) => {
      if (url === `${issuer}/auth/keys`) return Response.json({ keys: [{ ...rsa.publicKey.export({ format: 'jwk' }), kid: 'provider-key' }] });
      if (url === `${issuer}/auth/token`) return Response.json({ id_token: exchangedToken, refresh_token: 'test-apple-refresh-token' });
      if (url === `${issuer}/auth/revoke`) return new Response(null, { status: 200 });
      throw new Error('Unexpected Apple URL');
    });
  }

  it('fails closed without feature configuration', async () => {
    delete process.env.APPLE_TOKEN_ENCRYPTION_KEY;
    expect(service.enabled()).toBe(false);
    await expect(service.challenge()).rejects.toThrow('temporarily unavailable');
    expect(prisma.appleAuthNonce.create).not.toHaveBeenCalled();
  });

  it('validates an actual signed JWT, consumes the challenge, and can revoke the encrypted refresh token', async () => {
    const provider = mockApple();
    const result = await service.authenticate({ nonce, identityToken: idToken(), authorizationCode: 'code' }, 'existing-student');
    expect(result.subject).toBe(subject);
    expect(result.refreshTokenCiphertext).not.toContain('test-apple-refresh-token');
    expect(prisma.appleAuthNonce.deleteMany).toHaveBeenCalledWith({ where: { hash: appleTokenHash(nonce), linkUserId: 'existing-student', expiresAt: { gt: expect.any(Date) } } });
    const [url, request] = provider.mock.calls[1];
    expect(url).toBe(`${issuer}/auth/token`);
    expect((request!.body as URLSearchParams).get('grant_type')).toBe('authorization_code');
    const clientSecret = (request!.body as URLSearchParams).get('client_secret');
    expect(jwt.verify(clientSecret!, { publicKey: ec.publicKey, algorithms: ['ES256'], issuer: config.APPLE_TEAM_ID, audience: issuer, subject: bundleId })).toBeDefined();
    await service.revoke(subject, result.refreshTokenCiphertext);
    expect((provider.mock.calls[2][1]!.body as URLSearchParams).get('token')).toBe('test-apple-refresh-token');
  });

  it.each([{ audience: 'another-app' }, { tokenNonce: 'not-ours' }])('rejects a valid Apple signature with the wrong binding: %j', async (binding) => {
    const provider = mockApple();
    await expect(service.authenticate({ nonce, identityToken: idToken(binding), authorizationCode: 'code' })).rejects.toThrow('could not be verified');
    expect(provider).toHaveBeenCalledTimes(1);
    expect(prisma.appleAuthNonce.deleteMany).not.toHaveBeenCalled();
  });

  it('rejects a reused challenge and a grant for a different Apple account', async () => {
    const provider = mockApple(idToken({ appleSubject: 'another-subject' }));
    prisma.appleAuthNonce.deleteMany.mockResolvedValueOnce({ count: 0 });
    await expect(service.authenticate({ nonce, identityToken: idToken(), authorizationCode: 'code' })).rejects.toThrow('expired');
    expect(provider).toHaveBeenCalledTimes(1);
    await expect(service.authenticate({ nonce, identityToken: idToken(), authorizationCode: 'code' })).rejects.toThrow('could not be verified');
  });
});

import { Injectable, ServiceUnavailableException, UnauthorizedException } from '@nestjs/common';
import { JwtService } from '@nestjs/jwt';
import { createCipheriv, createDecipheriv, createHash, createPrivateKey, createPublicKey, randomBytes, type KeyObject } from 'node:crypto';
import { PrismaService } from '../prisma/prisma.service';
import type { AppleAuthDto } from './dto/auth.dto';

const APPLE = 'https://appleid.apple.com';
const TIMEOUT = 8_000;
const NONCE_TTL = 5 * 60_000;

export function appleTokenHash(value: string) {
  return createHash('sha256').update(value).digest('hex');
}

function unavailable() {
  return new ServiceUnavailableException('Apple sign-in is temporarily unavailable. You can still sign in with your .edu email.');
}

@Injectable()
export class AppleAuthService {
  private keys = new Map<string, KeyObject>();
  private keysFetchedAt = 0;
  private loadingKeys?: Promise<void>;

  constructor(private readonly prisma: PrismaService, private readonly jwt: JwtService) {}

  private config() {
    const clientId = process.env.APPLE_CLIENT_ID?.trim();
    const teamId = process.env.APPLE_TEAM_ID?.trim();
    const keyId = process.env.APPLE_KEY_ID?.trim();
    const pem = process.env.APPLE_PRIVATE_KEY?.replace(/\\n/g, '\n').trim();
    const rawKey = process.env.APPLE_TOKEN_ENCRYPTION_KEY?.trim();
    const encryptionKey = Buffer.from(rawKey ?? '', 'base64');
    if (!clientId || !teamId || !keyId || !pem || encryptionKey.length !== 32) throw unavailable();
    let signingKey: KeyObject;
    try {
      signingKey = createPrivateKey(pem);
    } catch {
      throw unavailable();
    }
    if (signingKey.asymmetricKeyType !== 'ec' || signingKey.asymmetricKeyDetails?.namedCurve !== 'prime256v1') throw unavailable();
    return { clientId, teamId, keyId, signingKey, encryptionKey };
  }

  enabled() {
    if (process.env.APPLE_SIGN_IN_ENABLED !== 'true') return false;
    try {
      this.config();
      return true;
    } catch {
      return false;
    }
  }

  requireEnabled() {
    if (!this.enabled()) throw unavailable();
  }

  async challenge(linkUserId?: string) {
    this.requireEnabled();
    const now = new Date();
    const nonce = randomBytes(32).toString('hex');
    await this.prisma.appleAuthNonce.deleteMany({ where: { expiresAt: { lte: now } } });
    await this.prisma.appleAuthNonce.create({
      data: { hash: appleTokenHash(nonce), linkUserId, expiresAt: new Date(now.getTime() + NONCE_TTL) },
    });
    return { nonce };
  }

  private async providerRequest(path: '/auth/keys' | '/auth/token' | '/auth/revoke', body?: URLSearchParams) {
    let response: Response;
    try {
      response = await fetch(APPLE + path, { method: body ? 'POST' : 'GET', body, signal: AbortSignal.timeout(TIMEOUT) });
    } catch {
      throw unavailable();
    }
    if (response.status >= 500 || response.status === 429) throw unavailable();
    return response;
  }

  private async refreshKeys() {
    const response = await this.providerRequest('/auth/keys');
    if (!response.ok) throw unavailable();
    const document = await response.json().catch(() => null) as { keys?: Array<{ kty?: string; kid?: string; n?: string; e?: string }> } | null;
    const keys = new Map<string, KeyObject>();
    for (const key of Array.isArray(document?.keys) ? document.keys : []) {
      if (key?.kty !== 'RSA' || !key.kid || !key.n || !key.e) continue;
      try {
        keys.set(key.kid, createPublicKey({ key: { kty: 'RSA', n: key.n, e: key.e }, format: 'jwk' }));
      } catch { /* Ignore unsupported key material. */ }
    }
    if (!keys.size) throw unavailable();
    this.keys = keys;
    this.keysFetchedAt = Date.now();
  }

  private async verifyIdentity(token: string, clientId: string, nonce?: string) {
    const invalid = () => new UnauthorizedException('Apple sign-in could not be verified. Please try again.');
    if (token.length > 8192 || token.split('.').length !== 3) throw invalid();
    let header: { alg?: string; kid?: string } | null;
    try {
      header = JSON.parse(Buffer.from(token.split('.')[0], 'base64url').toString('utf8'));
    } catch {
      throw invalid();
    }
    if (header?.alg !== 'RS256' || typeof header.kid !== 'string' || header.kid.length > 128) throw invalid();
    const age = Date.now() - this.keysFetchedAt;
    if (age > 60 * 60_000 || (!this.keys.has(header.kid) && age > 60_000)) {
      this.loadingKeys ??= this.refreshKeys().finally(() => { this.loadingKeys = undefined; });
      await this.loadingKeys;
    }
    const key = this.keys.get(header.kid);
    if (!key) throw invalid();
    try {
      const claims = await this.jwt.verifyAsync<{ sub?: string; exp?: number; nonce?: string }>(token, {
        publicKey: key.export({ type: 'spki', format: 'pem' }), algorithms: ['RS256'], issuer: APPLE, audience: clientId,
      });
      if (!Number.isFinite(claims.exp) || typeof claims.sub !== 'string' || !claims.sub || claims.sub.length > 255 || (nonce !== undefined && claims.nonce !== nonce)) throw invalid();
      return claims.sub;
    } catch {
      throw invalid();
    }
  }

  private clientSecret(config: ReturnType<AppleAuthService['config']>) {
    return this.jwt.signAsync({}, {
      privateKey: config.signingKey.export({ type: 'pkcs8', format: 'pem' }),
      algorithm: 'ES256', keyid: config.keyId, issuer: config.teamId, subject: config.clientId,
      audience: APPLE, expiresIn: '5m',
    });
  }

  async authenticate(dto: AppleAuthDto, linkUserId?: string) {
    this.requireEnabled();
    const config = this.config();
    const nonce = { hash: appleTokenHash(dto.nonce), linkUserId: linkUserId ?? null, expiresAt: { gt: new Date() } };
    if (!(await this.prisma.appleAuthNonce.findFirst({ where: nonce, select: { hash: true } }))) {
      throw new UnauthorizedException('Apple sign-in expired. Please start again.');
    }
    const subject = await this.verifyIdentity(dto.identityToken, config.clientId, dto.nonce);
    const consumed = await this.prisma.appleAuthNonce.deleteMany({ where: { ...nonce, expiresAt: { gt: new Date() } } });
    if (!consumed.count) throw new UnauthorizedException('Apple sign-in expired. Please start again.');

    const response = await this.providerRequest('/auth/token', new URLSearchParams({
      client_id: config.clientId, client_secret: await this.clientSecret(config), grant_type: 'authorization_code', code: dto.authorizationCode,
    }));
    if (!response.ok) throw new UnauthorizedException('Apple sign-in could not be completed. Please try again.');
    const result = await response.json().catch(() => null) as { id_token?: unknown; refresh_token?: unknown } | null;
    if (typeof result?.id_token !== 'string' || typeof result.refresh_token !== 'string' || !result.refresh_token || result.refresh_token.length > 4096
      || await this.verifyIdentity(result.id_token, config.clientId) !== subject) {
      throw new UnauthorizedException('Apple sign-in could not be verified. Please try again.');
    }
    const iv = randomBytes(12);
    const cipher = createCipheriv('aes-256-gcm', config.encryptionKey, iv);
    cipher.setAAD(Buffer.from(subject));
    const ciphertext = Buffer.concat([cipher.update(result.refresh_token, 'utf8'), cipher.final()]);
    const refreshTokenCiphertext = [iv, cipher.getAuthTag(), ciphertext].map((value) => value.toString('base64url')).join('.');
    return { subject, refreshTokenCiphertext };
  }

  async revoke(subject: string, encryptedToken: string) {
    const config = this.config();
    const [iv, tag, ciphertext] = encryptedToken.split('.').map((value) => Buffer.from(value, 'base64url'));
    const decipher = createDecipheriv('aes-256-gcm', config.encryptionKey, iv);
    decipher.setAAD(Buffer.from(subject));
    decipher.setAuthTag(tag);
    const token = Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
    const response = await this.providerRequest('/auth/revoke', new URLSearchParams({
      client_id: config.clientId, client_secret: await this.clientSecret(config), token, token_type_hint: 'refresh_token',
    }));
    if (!response.ok) throw unavailable();
  }
}

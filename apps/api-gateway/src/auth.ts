import crypto from 'node:crypto';
import type { FastifyRequest } from 'fastify';

export interface AuthTokenPayload {
  sub: string;
  name: string;
  iat: number;
  exp: number;
}

const DEFAULT_TTL_SEC = 60 * 60 * 24 * 7; // 7 days

/**
 * Compact HMAC-SHA256 signed JWT-style session token service.
 * Prevents authorId/playerId spoofing and enforces session/billing ownership.
 */
export class SessionAuthService {
  private readonly secret: Buffer;

  constructor(secretOverride?: string) {
    const raw = secretOverride || process.env.AUTH_SECRET;
    this.secret = raw
      ? crypto.createHash('sha256').update(raw).digest()
      : crypto.randomBytes(32);
  }

  signToken(userId: string, name: string, ttlSeconds = DEFAULT_TTL_SEC): string {
    const now = Math.floor(Date.now() / 1000);
    const header = Buffer.from(JSON.stringify({ alg: 'HS256', typ: 'JWT' })).toString('base64url');
    const payload = Buffer.from(
      JSON.stringify({ sub: userId, name, iat: now, exp: now + ttlSeconds } satisfies AuthTokenPayload)
    ).toString('base64url');
    const sig = crypto
      .createHmac('sha256', this.secret)
      .update(`${header}.${payload}`)
      .digest('base64url');
    return `${header}.${payload}.${sig}`;
  }

  verifyToken(token: string): AuthTokenPayload | null {
    const parts = token.split('.');
    if (parts.length !== 3) return null;
    const [header, payload, sig] = parts;
    const expected = crypto
      .createHmac('sha256', this.secret)
      .update(`${header}.${payload}`)
      .digest('base64url');
    const sigBuf = Buffer.from(sig);
    const expBuf = Buffer.from(expected);
    if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
      return null;
    }
    try {
      const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as AuthTokenPayload;
      const now = Math.floor(Date.now() / 1000);
      if (!decoded.sub || typeof decoded.exp !== 'number' || decoded.exp < now) {
        return null;
      }
      return decoded;
    } catch {
      return null;
    }
  }

  extractFromRequest(req: FastifyRequest): AuthTokenPayload | null {
    const authHeader = req.headers.authorization;
    if (!authHeader || !authHeader.startsWith('Bearer ')) return null;
    return this.verifyToken(authHeader.slice(7).trim());
  }

  verifyBillingSignature(rawPayload: string, signatureHeader: string | undefined, secret: string): boolean {
    if (!signatureHeader) return false;
    const expected = crypto.createHmac('sha256', secret).update(rawPayload).digest('hex');
    const got = Buffer.from(signatureHeader.trim());
    const exp = Buffer.from(expected);
    return got.length === exp.length && crypto.timingSafeEqual(got, exp);
  }
}

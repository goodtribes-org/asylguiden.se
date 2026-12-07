import { createHash, timingSafeEqual } from 'node:crypto';
import type { IncomingMessage } from 'node:http';

function sha256(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/**
 * Server-to-server bearer-token check.
 *
 * Both sides are hashed before the constant-time compare, so the comparison is
 * always over 32 bytes: neither the length nor a matching prefix of a configured
 * token leaks through response timing. Every configured token is compared (no
 * early exit) for the same reason.
 */
export class TokenAuth {
  private readonly digests: Buffer[];

  constructor(tokens: string[]) {
    if (tokens.length === 0) throw new Error('TokenAuth needs at least one token');
    this.digests = tokens.map(sha256);
  }

  /**
   * Returns a stable, non-secret caller id (a short hash prefix) for a valid
   * request, or null. Missing and wrong tokens are deliberately indistinguishable.
   */
  authenticate(req: IncomingMessage): string | null {
    const presented = extractBearer(req.headers.authorization);
    const digest = sha256(presented ?? '');
    let matched = false;
    for (const expected of this.digests) {
      if (timingSafeEqual(digest, expected)) matched = true;
    }
    if (!matched || presented === null) return null;
    return digest.toString('hex').slice(0, 12);
  }
}

export function extractBearer(header: string | undefined): string | null {
  if (!header) return null;
  const match = /^Bearer\s+(\S+)\s*$/i.exec(header);
  return match ? match[1] : null;
}

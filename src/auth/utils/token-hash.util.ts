import { safeEqual, sha256 } from '../../crypto/hashing';

// Hashes a token using SHA-256
export function hashToken(token: string): string {
  return sha256(token);
}

// Verifies a token against its stored hash
export function verifyTokenHash(token: string, expectedHash: string): boolean {
  return safeEqual(hashToken(token), expectedHash);
}

import { type BinaryToTextEncoding, createHash, createHmac, timingSafeEqual } from 'node:crypto';

// Hashes a value with SHA-256; hex unless another encoding is asked for
export function sha256(value: string | Buffer, encoding: BinaryToTextEncoding = 'hex'): string {
  return createHash('sha256').update(value).digest(encoding);
}

// Hashes a value with SHA-512; hex unless another encoding is asked for
export function sha512(value: string | Buffer, encoding: BinaryToTextEncoding = 'hex'): string {
  return createHash('sha512').update(value).digest(encoding);
}

// Computes HMAC-SHA256 of a payload with the given key; hex unless another encoding is asked for
export function hmacSha256(
  key: string | Buffer,
  payload: string | Buffer,
  encoding: BinaryToTextEncoding = 'hex',
): string {
  return createHmac('sha256', key).update(payload).digest(encoding);
}

// Compares two strings in constant time; strings of different lengths are simply unequal
export function safeEqual(a: string, b: string): boolean {
  const left = Buffer.from(a, 'utf8');
  const right = Buffer.from(b, 'utf8');
  return left.length === right.length && timingSafeEqual(left, right);
}

// Signs a token with HMAC-SHA256 as "token.signature" (hex signature)
export function signToken(token: string, key: string | Buffer): string {
  return `${token}.${hmacSha256(key, token)}`;
}

// Checks a "token.signature" string made by signToken with the same key; anything malformed is false
export function verifySignedToken(signedToken: string, key: string | Buffer): boolean {
  const dot = signedToken.lastIndexOf('.');
  if (dot <= 0) return false;
  return safeEqual(signedToken.slice(dot + 1), hmacSha256(key, signedToken.slice(0, dot)));
}

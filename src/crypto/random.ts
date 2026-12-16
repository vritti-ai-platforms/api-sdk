import { randomBytes, randomInt } from 'node:crypto';

// Generates a random token from the given number of bytes, URL-safe base64 unless hex is asked for
export function randomToken(bytes = 32, encoding: 'base64url' | 'hex' = 'base64url'): string {
  return randomBytes(bytes).toString(encoding);
}

// Generates a numeric code of the given length (no leading zero) from a uniform cryptographic source
export function randomCode(digits = 6): string {
  if (!Number.isInteger(digits) || digits < 1 || digits > 15) {
    throw new RangeError('randomCode digits must be an integer from 1 to 15.');
  }
  const min = digits === 1 ? 0 : 10 ** (digits - 1);
  return randomInt(min, 10 ** digits).toString();
}

// Generates an upper-case hex code from the given number of random bytes
export function randomHexCode(bytes = 3): string {
  return randomBytes(bytes).toString('hex').toUpperCase();
}

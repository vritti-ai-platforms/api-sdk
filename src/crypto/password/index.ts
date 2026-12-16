import * as argon2 from 'argon2';

// Hashes a password, OTP or backup code with argon2id at argon2's default cost
export function hashPassword(password: string): Promise<string> {
  return argon2.hash(password);
}

// Checks a value against an argon2 hash; a hash in any other format (such as a legacy bcrypt one) never matches
export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  if (!hash.startsWith('$argon2')) return false;
  return argon2.verify(hash, password);
}

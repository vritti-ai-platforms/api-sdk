import { Inject, Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CRYPTO_MODULE_OPTIONS } from './constants';
import { decryptValue, deriveEncryptionKey, encryptValue } from './encryption';
import { hmacSha256, signToken, verifySignedToken } from './hashing';

export interface CryptoModuleOptions {
  encryptionKeyName?: string;
  hmacKeyName?: string;
}

@Injectable()
export class CryptoService {
  private encryptionKey: Buffer | undefined;

  constructor(
    private readonly configService: ConfigService,
    @Inject(CRYPTO_MODULE_OPTIONS) private readonly options: Required<CryptoModuleOptions>,
  ) {}

  // Encrypts a value at rest with AES-256-GCM; returns base64(iv || authTag || ciphertext)
  encrypt(plaintext: string): string {
    return encryptValue(plaintext, this.requireEncryptionKey());
  }

  // Decrypts a value produced by encrypt(); a tampered value or a wrong key fails the GCM auth tag check
  decrypt(ciphertext: string): string {
    return decryptValue(ciphertext, this.requireEncryptionKey());
  }

  // Computes the hex HMAC-SHA256 of a value with the configured HMAC key, for deterministic lookups
  hmac(value: string): string {
    return hmacSha256(this.requireHmacKey(), value);
  }

  // Signs a token with the configured HMAC key as "token.signature"
  signToken(token: string): string {
    return signToken(token, this.requireHmacKey());
  }

  // Checks a "token.signature" string made by signToken()
  verifySignedToken(signedToken: string): boolean {
    return verifySignedToken(signedToken, this.requireHmacKey());
  }

  // Derives the AES key from the configured secret once, on first use
  private requireEncryptionKey(): Buffer {
    this.encryptionKey ??= deriveEncryptionKey(this.configService.getOrThrow<string>(this.options.encryptionKeyName));
    return this.encryptionKey;
  }

  // Reads the configured HMAC secret, failing when it is not set
  private requireHmacKey(): string {
    return this.configService.getOrThrow<string>(this.options.hmacKeyName);
  }
}

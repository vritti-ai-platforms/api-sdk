import { createPrivateKey, createPublicKey, generateKeyPairSync, sign, verify } from 'node:crypto';

export interface Ed25519KeyPair {
  privateKey: string;
  publicKey: string;
}

// Generates an Ed25519 key pair as base64 DER strings (pkcs8 private / spki public)
export function generateEd25519KeyPair(): Ed25519KeyPair {
  const { privateKey, publicKey } = generateKeyPairSync('ed25519');
  return {
    privateKey: privateKey.export({ type: 'pkcs8', format: 'der' }).toString('base64'),
    publicKey: publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
  };
}

// Signs a message with a base64 pkcs8-DER Ed25519 private key and returns the base64 detached signature
export function ed25519Sign(privateKeyBase64: string, message: string | Buffer): string {
  const key = createPrivateKey({ key: Buffer.from(privateKeyBase64, 'base64'), format: 'der', type: 'pkcs8' });
  return sign(null, toBytes(message), key).toString('base64');
}

// Verifies a base64 detached signature against a base64 spki-DER Ed25519 public key; malformed input is false
export function ed25519Verify(publicKeyBase64: string, message: string | Buffer, signatureBase64: string): boolean {
  try {
    const key = createPublicKey({ key: Buffer.from(publicKeyBase64, 'base64'), format: 'der', type: 'spki' });
    return verify(null, toBytes(message), key, Buffer.from(signatureBase64, 'base64'));
  } catch {
    return false;
  }
}

// Reads a string message as UTF-8 bytes
function toBytes(message: string | Buffer): Buffer {
  return typeof message === 'string' ? Buffer.from(message, 'utf8') : message;
}

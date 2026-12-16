import { canonicalStringify } from './canonical';
import { ed25519Sign, ed25519Verify } from './ed25519';

export interface SignedDocument<T> {
  payload: T;
  signature: string;
}

// Signs a payload's canonical JSON with an Ed25519 private key (base64 pkcs8 DER)
export function signDocument<T>(payload: T, privateKeyBase64: string): SignedDocument<T> {
  return { payload, signature: ed25519Sign(privateKeyBase64, canonicalStringify(payload)) };
}

// Verifies a signed document against an Ed25519 public key (base64 spki DER); malformed input is false
export function verifyDocument<T>(doc: SignedDocument<T>, publicKeyBase64: string): boolean {
  return ed25519Verify(publicKeyBase64, canonicalStringify(doc.payload), doc.signature);
}

// Signing module — Ed25519 primitives: keypairs and canonical-JSON document signing
export { canonicalStringify } from './canonical';
export { generateSigningKeyPair, type SignedDocument, signDocument, verifyDocument } from './document';

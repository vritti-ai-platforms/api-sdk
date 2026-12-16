import sodium from 'libsodium-wrappers';

// Seals plaintext to a base64 raw 32-byte X25519 public key with crypto_box_seal; returns base64(ephemeralPub || box)
export async function sealAnonymous(plaintext: string, recipientPublicKeyBase64: string): Promise<string> {
  await sodium.ready;
  const recipient = sodium.from_base64(recipientPublicKeyBase64, sodium.base64_variants.ORIGINAL);
  const sealed = sodium.crypto_box_seal(Buffer.from(plaintext, 'utf8'), recipient);
  return sodium.to_base64(sealed, sodium.base64_variants.ORIGINAL);
}

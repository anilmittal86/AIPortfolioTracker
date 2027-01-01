import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 12;
const KEY_BYTES = 32;
const VERSION_PREFIX = 'v1';

export function parseByokEncryptionKey(rawKey?: string): Buffer {
  const candidate = (rawKey ?? process.env.BYOK_ENCRYPTION_KEY ?? '').trim();
  if (!candidate) {
    throw new Error(
      'BYOK_ENCRYPTION_KEY is not configured. Provide a 64-character hex string or 32-byte base64 key.'
    );
  }

  let buf: Buffer;
  if (/^[0-9a-fA-F]{64}$/.test(candidate)) {
    buf = Buffer.from(candidate, 'hex');
  } else {
    buf = Buffer.from(candidate, 'base64');
  }

  if (buf.length !== KEY_BYTES) {
    throw new Error(
      `BYOK_ENCRYPTION_KEY must decode to exactly ${KEY_BYTES} bytes (got ${buf.length}).`
    );
  }
  return buf;
}

/**
 * Encrypts a user-supplied secret using AES-256-GCM bound to `aadContext` (`${userId}:${provider}`).
 * Format: `v1:<iv_b64>:<tag_b64>:<ciphertext_b64>`
 */
export function encryptUserSecret(
  plaintext: string,
  aadContext: string,
  masterKeyOverride?: string
): string {
  if (!plaintext) {
    throw new Error('Cannot encrypt an empty secret.');
  }
  if (!aadContext.trim()) {
    throw new Error('aadContext is required for AES-256-GCM encryption.');
  }

  const key = parseByokEncryptionKey(masterKeyOverride);
  const iv = randomBytes(IV_BYTES);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  cipher.setAAD(Buffer.from(aadContext, 'utf8'));

  const encrypted = Buffer.concat([
    cipher.update(plaintext, 'utf8'),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();

  return [
    VERSION_PREFIX,
    iv.toString('base64'),
    authTag.toString('base64'),
    encrypted.toString('base64'),
  ].join(':');
}

/**
 * Decrypts a `v1:` AES-256-GCM secret payload, verifying auth tag and `aadContext`.
 */
export function decryptUserSecret(
  payload: string,
  aadContext: string,
  masterKeyOverride?: string
): string {
  const parts = payload.split(':');
  if (parts.length !== 4 || parts[0] !== VERSION_PREFIX) {
    throw new Error('Invalid encrypted secret format.');
  }
  if (!aadContext.trim()) {
    throw new Error('aadContext is required for AES-256-GCM decryption.');
  }

  const [, ivB64, tagB64, cipherB64] = parts;
  const iv = Buffer.from(ivB64, 'base64');
  const authTag = Buffer.from(tagB64, 'base64');
  const ciphertext = Buffer.from(cipherB64, 'base64');

  if (iv.length !== IV_BYTES) {
    throw new Error('Invalid encrypted secret IV length.');
  }

  const key = parseByokEncryptionKey(masterKeyOverride);
  const decipher = createDecipheriv(ALGORITHM, key, iv);
  decipher.setAAD(Buffer.from(aadContext, 'utf8'));
  decipher.setAuthTag(authTag);

  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return decrypted.toString('utf8');
}

export function maskApiKeyLast4(key: string): string {
  const trimmed = key.trim();
  if (trimmed.length <= 4) return trimmed;
  return trimmed.slice(-4);
}

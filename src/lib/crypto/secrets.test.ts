import { randomBytes } from 'node:crypto';
import { afterEach, describe, expect, it } from 'vitest';
import {
  decryptUserSecret,
  encryptUserSecret,
  maskApiKeyLast4,
  parseByokEncryptionKey,
} from './secrets';

describe('AES-256-GCM BYOK secret encryption', () => {
  const originalEnv = { ...process.env };
  const hexKey = randomBytes(32).toString('hex');
  const b64Key = randomBytes(32).toString('base64');

  afterEach(() => {
    process.env = { ...originalEnv };
  });

  it('accepts 64-char hex or 32-byte base64 master keys and rejects missing or wrong lengths', () => {
    expect(parseByokEncryptionKey(hexKey).length).toBe(32);
    expect(parseByokEncryptionKey(b64Key).length).toBe(32);
    expect(() => parseByokEncryptionKey('')).toThrow(/not configured/i);
    expect(() => parseByokEncryptionKey('abcd1234')).toThrow(/32 bytes/i);
  });

  it('round-trips encryption with unique random IVs per call and rejects tampering and cross-user AAD', () => {
    process.env.BYOK_ENCRYPTION_KEY = hexKey;
    const secret = 'sk-or-v1-super-secret-token-9876543210';
    const userAAad = '11111111-1111-4111-8111-111111111111:openrouter';
    const userBAad = '22222222-2222-4222-8222-222222222222:openrouter';

    const c1 = encryptUserSecret(secret, userAAad);
    const c2 = encryptUserSecret(secret, userAAad);

    expect(c1.startsWith('v1:')).toBe(true);
    expect(c2.startsWith('v1:')).toBe(true);
    expect(c1).not.toBe(c2); // Fresh random IV each time
    expect(c1).not.toContain(secret);

    expect(decryptUserSecret(c1, userAAad)).toBe(secret);
    expect(decryptUserSecret(c2, userAAad)).toBe(secret);

    // Cross-user AAD mismatch must fail
    expect(() => decryptUserSecret(c1, userBAad)).toThrow();

    // Tampered ciphertext must fail GCM authentication
    const parts = c1.split(':');
    const tamperedBytes = Buffer.from(parts[3], 'base64');
    tamperedBytes[0] ^= 0xff;
    const tampered = [parts[0], parts[1], parts[2], tamperedBytes.toString('base64')].join(':');
    expect(() => decryptUserSecret(tampered, userAAad)).toThrow();

    // Tampered auth tag must fail
    const badTag = Buffer.from(parts[2], 'base64');
    badTag[0] ^= 0xff;
    const tamperedTag = [parts[0], parts[1], badTag.toString('base64'), parts[3]].join(':');
    expect(() => decryptUserSecret(tamperedTag, userAAad)).toThrow();
  });

  it('masks API keys safely to last 4 characters', () => {
    expect(maskApiKeyLast4('sk-or-v1-abcdef1234')).toBe('1234');
    expect(maskApiKeyLast4('  sk-or-v1-xyz9  ')).toBe('xyz9');
  });
});

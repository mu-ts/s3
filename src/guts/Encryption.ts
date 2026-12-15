import { CipherGCM, createCipheriv, createDecipheriv, createHash, DecipherGCM, randomBytes } from 'crypto';

const ALGORITHM = 'aes-256-gcm';
const IV_BYTES = 16;
const AUTH_TAG_BYTES = 16;
const PAYLOAD_PATTERN: RegExp = /^[0-9a-f]{32}\.[0-9a-f]{32}\.[0-9a-f]*$/;

/**
 * AES-256-GCM encryption for attributes marked with @encrypt. The configured secret
 * is hashed with SHA-256 so any secret length yields the 32 byte key the cipher needs.
 * Payloads are `iv.authTag.ciphertext`, each hex encoded.
 */
export class Encryption {
  private constructor() { }

  public static encrypt(value: string, secret: string): string {
    const iv: Buffer = randomBytes(IV_BYTES);
    const cipher: CipherGCM = createCipheriv(ALGORITHM, this.key(secret), iv, { authTagLength: AUTH_TAG_BYTES });
    const encrypted: Buffer = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
    return `${iv.toString('hex')}.${cipher.getAuthTag().toString('hex')}.${encrypted.toString('hex')}`;
  }

  public static decrypt(payload: string, secret: string): string {
    if (!this.isPayload(payload)) throw new Error('Value is not an encrypted payload.');
    const [iv, authTag, encrypted] = payload.split('.');
    const decipher: DecipherGCM = createDecipheriv(ALGORITHM, this.key(secret), Buffer.from(iv, 'hex'), { authTagLength: AUTH_TAG_BYTES });
    decipher.setAuthTag(Buffer.from(authTag, 'hex'));
    return Buffer.concat([decipher.update(Buffer.from(encrypted, 'hex')), decipher.final()]).toString('utf8');
  }

  public static isPayload(value: string): boolean {
    return PAYLOAD_PATTERN.test(value);
  }

  private static key(secret: string): Buffer {
    if (typeof secret !== 'string' || secret.length === 0) throw new Error('An encryption secret is required for @encrypt attributes.');
    return createHash('sha256').update(secret, 'utf8').digest();
  }
}

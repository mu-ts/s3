import { CipherGCM, DecipherGCM, createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'crypto';

const ALGORITHM: 'aes-256-gcm' = 'aes-256-gcm';
const VERSION: string = 'v1';
const KEY_INFO: string = 'mu-ts/s3 encrypt';
const KEY_BYTES: number = 32;
const IV_BYTES: number = 12;
const TAG_BYTES: number = 16;
const HEX: RegExp = /^(?:[0-9a-f]{2})*$/;

/**
 * Authenticated encryption for attributes marked with @encrypt.
 *
 * Stored values look like `v1.<ivHex>.<authTagHex>.<ciphertextHex>`. The key is derived
 * from the decorator secret with HKDF-SHA256 and the property name is bound in as
 * additional authenticated data, so a ciphertext cannot be moved to another property.
 */
export class FieldCipher {
  private constructor() { }

  public static encrypt(secret: string | undefined, property: string, plaintext: string): string {
    const iv: Buffer = randomBytes(IV_BYTES);
    const cipher: CipherGCM = createCipheriv(ALGORITHM, this.key(secret), iv, { authTagLength: TAG_BYTES });
    cipher.setAAD(Buffer.from(property, 'utf8'));
    const encrypted: Buffer = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
    return [VERSION, iv.toString('hex'), cipher.getAuthTag().toString('hex'), encrypted.toString('hex')].join('.');
  }

  public static decrypt(secret: string | undefined, property: string, stored: string): string {
    const parts: string[] = stored.split('.');
    if (parts.length !== 4 || parts[0] !== VERSION || !parts.slice(1).every((part: string) => HEX.test(part))) {
      throw new Error(`Encrypted attribute '${property}' is not in a recognized format.`);
    }
    const iv: Buffer = Buffer.from(parts[1], 'hex');
    const tag: Buffer = Buffer.from(parts[2], 'hex');
    if (iv.length !== IV_BYTES || tag.length !== TAG_BYTES) {
      throw new Error(`Encrypted attribute '${property}' is not in a recognized format.`);
    }
    const decipher: DecipherGCM = createDecipheriv(ALGORITHM, this.key(secret), iv, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(property, 'utf8'));
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(Buffer.from(parts[3], 'hex')), decipher.final()]).toString('utf8');
  }

  private static key(secret: string | undefined): Buffer {
    if (typeof secret !== 'string' || secret.length === 0) {
      throw new Error('@encrypt requires a non-empty secret.');
    }
    return Buffer.from(hkdfSync('sha256', Buffer.from(secret, 'utf8'), Buffer.alloc(0), Buffer.from(KEY_INFO, 'utf8'), KEY_BYTES));
  }
}

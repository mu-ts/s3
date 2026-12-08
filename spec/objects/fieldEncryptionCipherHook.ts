import { createRequire } from 'module';
import type { createCipheriv as CreateCipherivFn } from 'crypto';

/**
 * Serializer.ts imports createCipheriv from 'crypto'. ts-node compiles that import
 * to a CommonJS require, so the writable exports object from require('crypto') is
 * the one the save path calls. The ESM namespace object only exposes a getter.
 */
const nodeRequire: NodeRequire = createRequire(__filename);
const nodeCrypto: { createCipheriv: typeof CreateCipherivFn } = nodeRequire('crypto');

type CreateCipheriv = typeof nodeCrypto.createCipheriv;

const realCreateCipheriv: CreateCipheriv = nodeCrypto.createCipheriv.bind(nodeCrypto) as CreateCipheriv;

let failNextGcm: boolean = false;

/**
 * The next aes-256-gcm createCipheriv call throws, then the flag clears.
 * Other algorithms, including the helper that builds planted ciphertext, stay real.
 */
export function failNextAesGcm(): void {
  failNextGcm = true;
}

export function clearAesGcmFailure(): void {
  failNextGcm = false;
}

nodeCrypto.createCipheriv = ((...args: Parameters<CreateCipheriv>): ReturnType<CreateCipheriv> => {
  const algorithm: string = String(args[0]);
  if (failNextGcm && algorithm === 'aes-256-gcm') {
    failNextGcm = false;
    throw new Error('encryption failed');
  }
  return realCreateCipheriv(...args);
}) as CreateCipheriv;

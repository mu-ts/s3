import { expect } from 'chai';
import { createCipheriv, createDecipheriv, hkdfSync, randomBytes, type CipherGCM, type DecipherGCM } from 'crypto';
import { Readable } from 'stream';
import { suite, test } from '@testdeck/mocha';

import './fieldEncryptionCipherHook';
import { clearAesGcmFailure, failNextAesGcm } from './fieldEncryptionCipherHook';
import { bucket, encode, encrypt, getObject, id, ignore, putObject, tag } from '../../src';
import { Client } from '../../src/guts/Client';
import { putObjectStream } from '../../src/objects/streams/put.stream';

/**
 * Contract for @encrypt / @ignore / @tag / @encode on the public save and load paths.
 *
 * Ciphertext for an encrypted field is the string
 *   v1.<ivHex>.<authTagHex>.<ciphertextHex>
 * where:
 * - the algorithm is AES-256-GCM
 * - iv is 12 bytes and is new for every encryption
 * - authTag is 16 bytes
 * - the key is 32 bytes from HKDF-SHA256
 *     ikm: UTF-8 bytes of the decorator secret
 *     salt: empty
 *     info: UTF-8 bytes of FIELD_KEY_INFO
 * - the GCM additional data is the UTF-8 property name
 * - the plaintext is UTF-8
 * A field marked with both @encrypt and @encode('base64') stores the base64 of that
 * UTF-8 ciphertext string. Encoding runs after encryption.
 * @ignore fields are absent from the object body and from metadata, including when a
 * previously stored body still contains them.
 * @tag fields are absent from the body and present in metadata.
 * putObject(instance) uses the instance constructor for those rules. putObject(instance, Class)
 * uses Class. If AES-256-GCM setup throws, the save rejects and does not call S3 send.
 * getObject decrypts encrypted fields and drops ignored fields. A bad auth tag rejects the load.
 * Encryption uses Node crypto createCipheriv('aes-256-gcm', key, iv) so a throw from that
 * call rejects the save before S3 send.
 */

const FIELD_KEY_INFO: string = 'mu-ts/s3 encrypt';
const SECRET: string = 'test-encrypt-secret';
const OTHER_SECRET: string = 'other-test-encrypt-secret';

const originalInstance: typeof Client.instance = Client.instance.bind(Client);

interface StoredObject {
  body: string;
  metadata: Record<string, string>;
}

interface CapturedPut {
  bucket: string;
  key: string;
  body: string;
  metadata: Record<string, string>;
}

/**
 * Records the Body and Metadata putObject places on PutObjectCommand.
 * GetObjectCommand returns those same bytes. This double does not rewrite the body.
 * @aws-sdk/client-s3 3.379.1 se_PutObjectCommand assigns input.Body to the HTTP body
 * unchanged when SSE customer keys are unset, which is how putObject calls it.
 */
class MemoryBucket {
  public readonly puts: CapturedPut[] = [];

  private readonly objects: Map<string, StoredObject> = new Map();

  private readonly originalSend: Client['send'];

  public constructor() {
    Client.instance = originalInstance;
    const client: Client = Client.instance();
    this.originalSend = client.send.bind(client);
    client.send = this.dispatch.bind(this) as Client['send'];
  }

  public seed(bucketName: string, key: string, body: string, metadata: Record<string, string> = {}): void {
    this.objects.set(`${bucketName}/${key}`, { body, metadata });
  }

  public restore(): void {
    const client: Client = originalInstance();
    client.send = this.originalSend;
    Client.instance = originalInstance;
  }

  private async dispatch(command: { readonly input: Record<string, unknown> }): Promise<unknown> {
    const name: string = command.constructor.name;
    const input: Record<string, unknown> = command.input;
    if (name === 'PutObjectCommand') {
      const body: string = await decodeBody(input.Body);
      const metadata: Record<string, string> = { ...((input.Metadata as Record<string, string>) || {}) };
      const bucketName: string = String(input.Bucket);
      const key: string = String(input.Key);
      this.objects.set(`${bucketName}/${key}`, { body, metadata });
      this.puts.push({ bucket: bucketName, key, body, metadata });
      return { $metadata: { httpStatusCode: 200, requestId: 'test-request' } };
    }
    if (name === 'GetObjectCommand') {
      const hit: StoredObject | undefined = this.objects.get(`${String(input.Bucket)}/${String(input.Key)}`);
      if (!hit) {
        throw new Error(`missing object ${String(input.Bucket)}/${String(input.Key)}`);
      }
      return {
        $metadata: { httpStatusCode: 200, requestId: 'test-request' },
        Body: objectBody(hit.body),
        Metadata: hit.metadata,
      };
    }
    throw new Error(`unexpected command ${name}`);
  }
}

function deriveFieldKey(secret: string): Buffer {
  return Buffer.from(hkdfSync(
    'sha256',
    Buffer.from(secret, 'utf8'),
    Buffer.alloc(0),
    Buffer.from(FIELD_KEY_INFO, 'utf8'),
    32,
  ));
}

function openField(secret: string, property: string, stored: string): string {
  const parts: string[] = stored.split('.');
  if (parts.length !== 4 || parts[0] !== 'v1') {
    throw new Error('unexpected ciphertext format');
  }
  const iv: Buffer = Buffer.from(parts[1], 'hex');
  const tag: Buffer = Buffer.from(parts[2], 'hex');
  const data: Buffer = Buffer.from(parts[3], 'hex');
  if (iv.length !== 12 || tag.length !== 16 || parts[1] !== iv.toString('hex') || parts[3] !== data.toString('hex')) {
    throw new Error('unexpected iv, tag, or ciphertext encoding');
  }
  const decipher: DecipherGCM = createDecipheriv('aes-256-gcm', deriveFieldKey(secret), iv) as DecipherGCM;
  decipher.setAAD(Buffer.from(property, 'utf8'));
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(data), decipher.final()]).toString('utf8');
}

function sealField(secret: string, property: string, plaintext: string): string {
  const iv: Buffer = randomBytes(12);
  const cipher: CipherGCM = createCipheriv('aes-256-gcm', deriveFieldKey(secret), iv) as CipherGCM;
  cipher.setAAD(Buffer.from(property, 'utf8'));
  const data: Buffer = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()]);
  const tag: Buffer = cipher.getAuthTag();
  return `v1.${iv.toString('hex')}.${tag.toString('hex')}.${data.toString('hex')}`;
}

function tamperCiphertext(stored: string): string {
  const parts: string[] = stored.split('.');
  const hex: string = parts[3];
  const last: string = hex[hex.length - 1];
  parts[3] = `${hex.slice(0, -1)}${last === '0' ? '1' : '0'}`;
  return parts.join('.');
}

function objectBody(payload: string): Readable {
  const bytes: Buffer = Buffer.from(payload, 'utf8');
  const stream: Readable & { transformToString?: (encoding?: BufferEncoding) => Promise<string> } = Readable.from([bytes]);
  stream.transformToString = async (encoding?: BufferEncoding): Promise<string> => bytes.toString(encoding ?? 'utf8');
  return stream;
}

async function decodeBody(body: unknown): Promise<string> {
  if (typeof body === 'string') return body;
  if (Buffer.isBuffer(body)) return body.toString('utf8');
  if (body instanceof Uint8Array) return Buffer.from(body).toString('utf8');
  if (body && typeof (body as { transformToString?: unknown }).transformToString === 'function') {
    return (body as { transformToString: () => Promise<string> }).transformToString();
  }
  if (body instanceof Readable) {
    const chunks: Buffer[] = [];
    for await (const chunk of body) {
      chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
    }
    return Buffer.concat(chunks).toString('utf8');
  }
  throw new Error(`unexpected object body type ${typeof body}`);
}

function assertHidden(stored: string, metadata: Record<string, string>, secretValue: string): void {
  expect(stored.includes(secretValue)).to.equal(false);
  expect(JSON.stringify(metadata).includes(secretValue)).to.equal(false);
}

@suite
export class FieldEncryptionSpec {
  @test
  public async oneArgumentSaveEncryptsOmitsIgnoredAndTagsAndRoundTrips(): Promise<void> {
    const plaintext: string = 'street-value-not-for-storage';
    const hidden: string = 'should-never-be-stored';
    const group: string = 'cohort-a';

    @bucket('one-arg-user-bucket')
    class OneArgUser {
      @id('uuid')
      public id: string = '';

      public name: string = '';

      @encrypt(SECRET)
      public address: string = '';

      @ignore()
      public recoveryCode: string = '';

      @tag()
      public group: string = '';
    }

    const bucketDouble: MemoryBucket = new MemoryBucket();
    try {
      const first: OneArgUser = new OneArgUser();
      first.name = 'Ada';
      first.address = plaintext;
      first.recoveryCode = hidden;
      first.group = group;
      await putObject(first);

      const second: OneArgUser = new OneArgUser();
      second.name = 'Ada';
      second.address = plaintext;
      second.recoveryCode = hidden;
      second.group = group;
      await putObject(second);

      expect(bucketDouble.puts.length).to.equal(2);
      for (const put of bucketDouble.puts) {
        const parsed: Record<string, unknown> = JSON.parse(put.body);
        expect(parsed.name).to.equal('Ada');
        assertHidden(put.body, put.metadata, plaintext);
        assertHidden(put.body, put.metadata, hidden);
        expect(String(parsed.address)).to.not.equal(plaintext);
        expect(openField(SECRET, 'address', String(parsed.address))).to.equal(plaintext);
        expect(() => openField(OTHER_SECRET, 'address', String(parsed.address))).to.throw();
        expect(parsed).to.not.have.property('recoveryCode');
        expect(parsed).to.not.have.property('group');
        expect(put.metadata.group).to.equal(group);
      }
      const firstAddress: string = String(JSON.parse(bucketDouble.puts[0].body).address);
      const secondAddress: string = String(JSON.parse(bucketDouble.puts[1].body).address);
      expect(firstAddress).to.not.equal(secondAddress);

      const loaded: OneArgUser | undefined = await getObject<OneArgUser>(bucketDouble.puts[0].key, OneArgUser);
      expect(loaded).to.not.equal(undefined);
      expect(loaded!.address).to.equal(plaintext);
      expect(loaded!.name).to.equal('Ada');
      expect(JSON.stringify(loaded).includes(hidden)).to.equal(false);
      expect(loaded!.group).to.equal(group);
    } finally {
      bucketDouble.restore();
    }
  }

  @test
  public async classArgumentSaveEncryptsTheSameWay(): Promise<void> {
    const plaintext: string = 'street-value-not-for-storage';

    @bucket('class-arg-user-bucket')
    class ClassArgUser {
      @id('uuid')
      public id: string = '';

      @encrypt(SECRET)
      public address: string = '';
    }

    const bucketDouble: MemoryBucket = new MemoryBucket();
    try {
      const user: ClassArgUser = new ClassArgUser();
      user.address = plaintext;
      await putObject(user, ClassArgUser);
      expect(bucketDouble.puts.length).to.equal(1);
      const parsed: Record<string, unknown> = JSON.parse(bucketDouble.puts[0].body);
      assertHidden(bucketDouble.puts[0].body, bucketDouble.puts[0].metadata, plaintext);
      expect(openField(SECRET, 'address', String(parsed.address))).to.equal(plaintext);
    } finally {
      bucketDouble.restore();
    }
  }

  @test
  public async oneArgumentSaveEncodesPlainFields(): Promise<void> {
    const nickname: string = 'nickname-plain';

    @bucket('encode-user-bucket')
    class EncodeUser {
      @id('uuid')
      public id: string = '';

      @encode('base64')
      public nickname: string = '';
    }

    const bucketDouble: MemoryBucket = new MemoryBucket();
    try {
      const user: EncodeUser = new EncodeUser();
      user.nickname = nickname;
      await putObject(user);
      const parsed: Record<string, unknown> = JSON.parse(bucketDouble.puts[0].body);
      expect(parsed.nickname).to.equal(Buffer.from(nickname, 'utf8').toString('base64'));
      expect(bucketDouble.puts[0].body.includes(nickname)).to.equal(false);
    } finally {
      bucketDouble.restore();
    }
  }

  @test
  public async oneArgumentSaveEncryptsThenEncodes(): Promise<void> {
    const plaintext: string = 'street-value-not-for-storage';

    @bucket('encrypt-encode-user-bucket')
    class EncryptEncodeUser {
      @id('uuid')
      public id: string = '';

      @encode('base64')
      @encrypt(SECRET)
      public address: string = '';
    }

    const bucketDouble: MemoryBucket = new MemoryBucket();
    try {
      const user: EncryptEncodeUser = new EncryptEncodeUser();
      user.address = plaintext;
      await putObject(user);
      const stored: string = String(JSON.parse(bucketDouble.puts[0].body).address);
      const packed: string = Buffer.from(stored, 'base64').toString('utf8');
      expect(bucketDouble.puts[0].body.includes(plaintext)).to.equal(false);
      expect(openField(SECRET, 'address', packed)).to.equal(plaintext);
    } finally {
      bucketDouble.restore();
    }
  }

  @test
  public async getObjectDecryptsAndDropsIgnoredFieldsStillPresentInTheBody(): Promise<void> {
    const plaintext: string = 'street-value-not-for-storage';
    const hidden: string = 'should-never-be-stored';

    @bucket('planted-user-bucket')
    class PlantedUser {
      @id('uuid')
      public id: string = '';

      @encrypt(SECRET)
      public address: string = '';

      @ignore()
      public recoveryCode: string = '';
    }

    const bucketDouble: MemoryBucket = new MemoryBucket();
    try {
      const body: string = JSON.stringify({
        id: 'planted-id',
        address: sealField(SECRET, 'address', plaintext),
        recoveryCode: hidden,
      });
      bucketDouble.seed('planted-user-bucket', 'planted-id', body);
      const loaded: PlantedUser | undefined = await getObject<PlantedUser>('planted-id', PlantedUser);
      expect(loaded).to.not.equal(undefined);
      expect(loaded!.address).to.equal(plaintext);
      expect(JSON.stringify(loaded).includes(hidden)).to.equal(false);
    } finally {
      bucketDouble.restore();
    }
  }

  @test
  public async getObjectRejectsATamperedCiphertext(): Promise<void> {
    const plaintext: string = 'street-value-not-for-storage';

    @bucket('tamper-user-bucket')
    class TamperUser {
      @id('uuid')
      public id: string = '';

      @encrypt(SECRET)
      public address: string = '';
    }

    const bucketDouble: MemoryBucket = new MemoryBucket();
    try {
      const body: string = JSON.stringify({
        id: 'tamper-id',
        address: tamperCiphertext(sealField(SECRET, 'address', plaintext)),
      });
      bucketDouble.seed('tamper-user-bucket', 'tamper-id', body);
      let loaded: TamperUser | undefined;
      let rejected: boolean = false;
      try {
        loaded = await getObject<TamperUser>('tamper-id', TamperUser);
      } catch {
        rejected = true;
      }
      expect(rejected).to.equal(true);
      expect(loaded).to.equal(undefined);
    } finally {
      bucketDouble.restore();
    }
  }

  @test
  public async saveDoesNotUploadWhenEncryptionThrows(): Promise<void> {
    @bucket('fail-closed-user-bucket')
    class FailClosedUser {
      @id('uuid')
      public id: string = '';

      @encrypt(SECRET)
      public address: string = '';
    }

    const bucketDouble: MemoryBucket = new MemoryBucket();
    failNextAesGcm();
    try {
      const user: FailClosedUser = new FailClosedUser();
      user.address = 'street-value-not-for-storage';
      let rejected: boolean = false;
      try {
        await putObject(user);
      } catch {
        rejected = true;
      }
      expect(rejected).to.equal(true);
      expect(bucketDouble.puts.length).to.equal(0);
    } finally {
      clearAesGcmFailure();
      bucketDouble.restore();
    }
  }

  @test
  public async putObjectStreamSavesEncryptedInstances(): Promise<void> {
    const plaintext: string = 'stream-street-value';

    @bucket('stream-user-bucket')
    class StreamUser {
      @id('uuid')
      public id: string = '';

      @encrypt(SECRET)
      public address: string = '';

      @ignore()
      public recoveryCode: string = '';
    }

    const bucketDouble: MemoryBucket = new MemoryBucket();
    try {
      const user: StreamUser = new StreamUser();
      user.address = plaintext;
      user.recoveryCode = 'should-never-be-stored';
      const stream: ReturnType<typeof putObjectStream> = putObjectStream(1);
      await new Promise<void>((resolve, reject) => {
        stream.write(user as unknown as never, (error?: Error | null) => {
          if (error) reject(error);
          else resolve();
        });
      });
      stream.end();
      expect(bucketDouble.puts.length).to.equal(1);
      const parsed: Record<string, unknown> = JSON.parse(bucketDouble.puts[0].body);
      expect(parsed).to.not.have.property('recoveryCode');
      assertHidden(bucketDouble.puts[0].body, bucketDouble.puts[0].metadata, plaintext);
      expect(openField(SECRET, 'address', String(parsed.address))).to.equal(plaintext);
    } finally {
      bucketDouble.restore();
    }
  }
}

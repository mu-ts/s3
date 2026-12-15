import { expect } from 'chai';
import { suite, test } from '@testdeck/mocha';
import { Readable } from 'stream';
import { GetObjectCommand, PutObjectCommand } from '@aws-sdk/client-s3';

import { bucket, encode, encrypt, getObject, id, putObject, tag } from '../../src';
import { Client } from '../../src/guts/Client';
import { Encryption } from '../../src/guts/Encryption';
import { Serializer } from '../../src/guts/Serializer';

@bucket('encrypted-object-spec-bucket')
class EncryptedUser {
  @id('uuid')
  public id?: string;

  public name: string = '';

  @encrypt('user-secret')
  public ssn?: string;

  @encrypt('user-secret')
  public score?: number;

  @encrypt('user-secret')
  public verified?: boolean;

  @encrypt('user-secret')
  public roles?: string[];

  @encrypt('user-secret')
  public createdAt?: Date;

  @encode('base64')
  @encrypt('user-secret')
  public token?: string;

  @tag()
  @encrypt('tag-secret')
  public email?: string;
}

class InMemoryS3Client {
  public readonly stored: Map<string, { body: string; metadata: Record<string, string> }> = new Map();
  private readonly serializer: Serializer = new Serializer();

  public async send(command: any): Promise<any> {
    if (command instanceof PutObjectCommand) {
      const { Key, Body, Metadata } = command.input;
      this.stored.set(Key as string, {
        body: Body as string,
        metadata: { ...(Metadata || {}) },
      });
      return {};
    }

    if (command instanceof GetObjectCommand) {
      const entry = this.stored.get(command.input.Key as string);
      if (!entry) return {};
      return {
        Body: Readable.from([entry.body]),
        Metadata: entry.metadata,
      };
    }

    throw new Error(`Unexpected command: ${command?.constructor?.name}`);
  }

  public getSerializer(): Serializer {
    return this.serializer;
  }
}

@suite
export class GetObjectSpec {
  private originalInstance!: typeof Client.instance;

  public before(): void {
    this.originalInstance = Client.instance;
  }

  public after(): void {
    Client.instance = this.originalInstance;
  }

  @test
  public async putAndGetRoundTripDecryptsBodyAndTags(): Promise<void> {
    const mock: InMemoryS3Client = new InMemoryS3Client();
    Client.instance = () => mock as any as Client;

    const createdAt: Date = new Date('2026-12-15T06:20:00.000Z');
    const user: EncryptedUser = new EncryptedUser();
    user.name = 'Alice';
    user.ssn = '123-45-6789';
    user.score = 99;
    user.verified = true;
    user.roles = ['admin', 'billing'];
    user.createdAt = createdAt;
    user.token = 'tok_live_123';
    user.email = 'alice@example.com';

    const saved: EncryptedUser = await putObject(user);
    const stored = mock.stored.get(saved.id as string)!;

    expect(stored.body).to.not.include('123-45-6789');
    expect(stored.body).to.not.include('tok_live_123');
    expect(Encryption.isPayload(stored.metadata.email)).to.be.true;
    expect(stored.metadata.email).to.not.equal('alice@example.com');

    const loaded: EncryptedUser | undefined = await getObject<EncryptedUser>(saved.id as string, EncryptedUser);

    expect(loaded).to.not.be.undefined;
    expect(loaded!.name).to.equal('Alice');
    expect(loaded!.ssn).to.equal('123-45-6789');
    expect(loaded!.score).to.equal(99);
    expect(loaded!.verified).to.equal(true);
    expect(loaded!.roles).to.deep.equal(['admin', 'billing']);
    expect(loaded!.createdAt).to.be.instanceOf(Date);
    expect(loaded!.createdAt?.toISOString()).to.equal(createdAt.toISOString());
    expect(loaded!.token).to.equal('tok_live_123');
    expect(loaded!.email).to.equal('alice@example.com');

    // Re-saving a loaded object should not double-encrypt ciphertext.
    const resaved: EncryptedUser = await putObject(loaded!, EncryptedUser);
    const reloaded: EncryptedUser | undefined = await getObject<EncryptedUser>(resaved.id as string, EncryptedUser);
    expect(reloaded!.ssn).to.equal('123-45-6789');
    expect(reloaded!.score).to.equal(99);
    expect(reloaded!.email).to.equal('alice@example.com');
  }

  @test
  public async getObjectReadsLegacyPlaintextMetadataTags(): Promise<void> {
    const mock: InMemoryS3Client = new InMemoryS3Client();
    mock.stored.set('legacy-1', {
      body: JSON.stringify({ id: 'legacy-1', name: 'Bob', ssn: 'plain-ssn' }),
      metadata: { email: 'bob@example.com' },
    });
    Client.instance = () => mock as any as Client;

    const loaded: EncryptedUser | undefined = await getObject<EncryptedUser>('legacy-1', EncryptedUser);

    expect(loaded).to.not.be.undefined;
    expect(loaded!.name).to.equal('Bob');
    expect(loaded!.ssn).to.equal('plain-ssn');
    expect(loaded!.email).to.equal('bob@example.com');
  }
}

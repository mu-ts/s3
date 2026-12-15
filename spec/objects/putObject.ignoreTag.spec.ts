import { Readable } from 'stream';

import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3';
import { expect } from 'chai';
import { suite, test } from '@testdeck/mocha';

import { bucket, getObject, headObject, id, ignore, putObject, tag } from '../../src';
import { BucketRegistry } from '../../src/guts/BucketRegistry';
import { Client } from '../../src/guts/Client';

/**
 * Placeholder field values. These are not credentials.
 * The ignored value is what a save must drop from the object body and from user metadata.
 */
const IGNORED_AND_TAGGED = 'ignored-field-placeholder';
const IGNORE_ONLY = 'ignore-only-placeholder';
const TAGGED_ONLY = 'visible-tag-placeholder';
const BODY_FIELD = 'visible-body-placeholder';

interface StoredObject {
  body: string;
  userMetadata: Record<string, string>;
}

interface CapturedRequest {
  method: string;
  hostname: string;
  path: string;
  headers: Record<string, string | string[] | undefined>;
  body?: unknown;
}

/**
 * Stands in for Amazon S3's user-metadata behavior documented in
 * "Working with object metadata": a PUT stores x-amz-meta-* headers with the
 * object, and GET and HEAD return that same prefix. ASCII values are returned
 * unchanged. The library and @aws-sdk/client-s3 3.379.1 perform every other step.
 */
class UserMetadataStore {
  private readonly objects = new Map<string, StoredObject>();

  public async handle(request: CapturedRequest): Promise<{ response: { statusCode: number; headers: Record<string, string>; body: Readable } }> {
    const objectKey: string = `${request.hostname}${request.path.split('?')[0]}`;
    if (request.method === 'PUT') {
      const body: string = await readBody(request.body);
      const userMetadata: Record<string, string> = {};
      for (const [name, value] of Object.entries(request.headers)) {
        if (name.toLowerCase().startsWith('x-amz-meta-') && value !== undefined) {
          userMetadata[name.toLowerCase()] = Array.isArray(value) ? value.join(',') : `${value}`;
        }
      }
      this.objects.set(objectKey, { body, userMetadata });
      return response(200, { etag: '"stored"' }, '');
    }

    const stored: StoredObject | undefined = this.objects.get(objectKey);
    if (!stored) {
      return response(404, {}, '');
    }
    return response(200, {
      ...stored.userMetadata,
      etag: '"stored"',
      'content-type': 'application/json',
      'content-length': `${Buffer.byteLength(stored.body)}`,
    }, stored.body);
  }
}

function response(statusCode: number, headers: Record<string, string>, body: string): { response: { statusCode: number; headers: Record<string, string>; body: Readable } } {
  return {
    response: {
      statusCode,
      headers,
      body: Readable.from(body ? [Buffer.from(body)] : []),
    },
  };
}

async function readBody(body: unknown): Promise<string> {
  if (body == null) return '';
  if (typeof body === 'string') return body;
  if (Buffer.isBuffer(body)) return body.toString('utf8');
  if (body instanceof Uint8Array) return Buffer.from(body).toString('utf8');
  const chunks: Buffer[] = [];
  for await (const chunk of body as AsyncIterable<Buffer | string | Uint8Array>) {
    if (typeof chunk === 'string') chunks.push(Buffer.from(chunk));
    else chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  return Buffer.concat(chunks).toString('utf8');
}

function installStore(): { client: S3Client } {
  const store: UserMetadataStore = new UserMetadataStore();
  const client: S3Client = new S3Client({
    region: 'us-east-1',
    credentials: {
      accessKeyId: 'placeholder-access-key',
      secretAccessKey: 'placeholder-secret-key',
    },
    requestHandler: store,
  });
  const libraryClient: Client = new (Client as unknown as new () => Client)();
  (libraryClient as unknown as { client: S3Client }).client = client;
  Client.instance = () => libraryClient;
  return { client };
}

function metadataValues(metadata: Record<string, string> | undefined): string[] {
  return Object.entries(metadata || {})
    .filter(([key]) => key !== '_etag')
    .map(([, value]) => value);
}

@suite
export class PutObjectIgnoreTagSpec {
  @test
  public async dropsIgnoredFieldWhenTagIsAppliedFirst(): Promise<void> {
    @bucket('ignored-tag-first-bucket')
    class TagThenIgnoreRecord {
      @id('uuid')
      public id?: string;

      @tag()
      @ignore()
      public recoverySecret: string;

      @tag()
      public groupLabel: string;

      @ignore()
      public droppedNote: string;

      public displayName: string;

      public constructor() {
        this.recoverySecret = '';
        this.groupLabel = '';
        this.droppedNote = '';
        this.displayName = '';
      }
    }

    await this.assertIgnoredFieldIsNotStored(TagThenIgnoreRecord, 'plain-with-class');
  }

  @test
  public async dropsIgnoredFieldWhenIgnoreIsAppliedFirst(): Promise<void> {
    @bucket('ignore-then-tag-bucket')
    class IgnoreThenTagRecord {
      @id('uuid')
      public id?: string;

      @ignore()
      @tag()
      public recoverySecret: string;

      @tag()
      public groupLabel: string;

      @ignore()
      public droppedNote: string;

      public displayName: string;

      public constructor() {
        this.recoverySecret = '';
        this.groupLabel = '';
        this.droppedNote = '';
        this.displayName = '';
      }
    }

    await this.assertIgnoredFieldIsNotStored(IgnoreThenTagRecord, 'plain-with-class');
  }

  @test
  public async dropsIgnoredFieldWhenPutObjectOmitsTheClass(): Promise<void> {
    @bucket('instance-save-bucket')
    class InstanceSaveRecord {
      @id('uuid')
      public id?: string;

      @tag()
      @ignore()
      public recoverySecret: string;

      @tag()
      public groupLabel: string;

      @ignore()
      public droppedNote: string;

      public displayName: string;

      public constructor() {
        this.recoverySecret = '';
        this.groupLabel = '';
        this.droppedNote = '';
        this.displayName = '';
      }
    }

    await this.assertIgnoredFieldIsNotStored(InstanceSaveRecord, 'instance');
  }

  private async assertIgnoredFieldIsNotStored(recordClass: new () => {
    id?: string;
    recoverySecret: string;
    groupLabel: string;
    droppedNote: string;
    displayName: string;
  }, saveMode: 'plain-with-class' | 'instance'): Promise<void> {
    const { client } = installStore();
    const record = new recordClass();
    record.recoverySecret = IGNORED_AND_TAGGED;
    record.groupLabel = TAGGED_ONLY;
    record.droppedNote = IGNORE_ONLY;
    record.displayName = BODY_FIELD;

    const saved = saveMode === 'plain-with-class'
      ? await putObject({ ...record }, recordClass)
      : await putObject(record);

    const key: string = saved.id as string;
    const bucketName: string = BucketRegistry.getBucketName(recordClass);

    const loaded = await client.send(new GetObjectCommand({ Bucket: bucketName, Key: key }));
    const bodyText: string = await loaded.Body!.transformToString();
    const body = JSON.parse(bodyText) as Record<string, unknown>;
    const head = await headObject(key, recordClass);
    const reloaded = await getObject<Record<string, unknown>>(key, recordClass);

    expect(body.displayName, 'non-ignored field').to.equal(BODY_FIELD);
    expect(metadataValues(loaded.Metadata), 'tagged field remains metadata').to.include(TAGGED_ONLY);
    expect(metadataValues(head), 'tagged field remains metadata').to.include(TAGGED_ONLY);

    expect(body, 'object body').to.not.have.property('recoverySecret');
    expect(body, 'object body').to.not.have.property('droppedNote');
    expect(bodyText, 'object body').to.not.contain(IGNORED_AND_TAGGED);
    expect(bodyText, 'object body').to.not.contain(IGNORE_ONLY);

    expect(metadataValues(loaded.Metadata), 'GetObject user metadata').to.not.include(IGNORED_AND_TAGGED);
    expect(metadataValues(loaded.Metadata), 'GetObject user metadata').to.not.include(IGNORE_ONLY);
    expect(Object.keys(loaded.Metadata || {}).map((name) => name.toLowerCase()), 'GetObject user metadata keys').to.not.include('recoverysecret');

    expect(metadataValues(head), 'HeadObject user metadata').to.not.include(IGNORED_AND_TAGGED);
    expect(metadataValues(head), 'HeadObject user metadata').to.not.include(IGNORE_ONLY);

    expect(JSON.stringify(reloaded), 'reloaded object').to.not.contain(IGNORED_AND_TAGGED);
    expect(JSON.stringify(reloaded), 'reloaded object').to.not.contain(IGNORE_ONLY);
  }
}

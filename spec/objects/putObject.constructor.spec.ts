import { expect } from 'chai';
import { suite, test } from '@testdeck/mocha';
import { S3Client } from '@aws-sdk/client-s3';

import { bucket, putObject } from '../../src';
import { Client } from '../../src/guts/Client';
import { putObjectStream } from '../../src/objects/streams/put.stream';

/**
 * Captured transport request. The AWS SDK builds this from PutObjectCommand
 * input and hands it to the request handler, which is the last step before
 * bytes leave the process.
 */
interface CapturedPut {
  method: string;
  hostname: string;
  path: string;
  body: string;
}

/**
 * Placeholder values so the SDK's default env credential provider can sign
 * without reading a developer profile or the instance metadata service.
 * They are not credentials for any account.
 */
const PLACEHOLDER_ACCESS_KEY_ID: string = 'placeholder-access-key-id';
const PLACEHOLDER_SECRET_ACCESS_KEY: string = 'placeholder-secret-access-key';

const MEMBER_BUCKET: string = 'member-records';
const ORDER_BUCKET: string = 'order-records';
const CHOSEN_BUCKET: string = 'chosen-records';
const PATH_STYLE_BUCKET: string = 'chosen.records';
const RECORD_MARKER: string = 'Ada Lovelace';

function selectsBucket(request: CapturedPut, bucketName: string): boolean {
  const host: string = request.hostname.toLowerCase();
  const name: string = bucketName.toLowerCase();
  if (host === name || host.startsWith(`${name}.`)) return true;
  const segments: string[] = request.path.split('/').filter((segment: string) => segment.length > 0);
  return segments.some((segment: string) => {
    try {
      return decodeURIComponent(segment) === bucketName;
    } catch {
      return segment === bucketName;
    }
  });
}

async function readBody(body: unknown): Promise<string> {
  if (typeof body === 'string') return body;
  if (Buffer.isBuffer(body)) return body.toString('utf8');
  if (body instanceof Uint8Array) return Buffer.from(body).toString('utf8');
  return '';
}

/**
 * Runs save calls against the real client and serializer, and stops the
 * request at the SDK transport handler.
 */
async function capturePuts(run: () => Promise<unknown>): Promise<{ requests: CapturedPut[]; error?: unknown }> {
  const requests: CapturedPut[] = [];
  const previousFactory: typeof Client.instance = Client.instance;
  const previousRegion: string | undefined = process.env.AWS_REGION;
  const previousAccessKeyId: string | undefined = process.env.AWS_ACCESS_KEY_ID;
  const previousSecretAccessKey: string | undefined = process.env.AWS_SECRET_ACCESS_KEY;

  process.env.AWS_REGION = previousRegion || 'us-east-1';
  if (!previousAccessKeyId || !previousSecretAccessKey) {
    process.env.AWS_ACCESS_KEY_ID = PLACEHOLDER_ACCESS_KEY_ID;
    process.env.AWS_SECRET_ACCESS_KEY = PLACEHOLDER_SECRET_ACCESS_KEY;
  }

  (Client as unknown as { _instance?: Client })._instance = undefined;

  Client.instance = (() => {
    const created: Client = new (Client as unknown as new () => Client)();
    const s3: S3Client = (created as unknown as { client: S3Client }).client;
    s3.config.requestHandler = {
      handle: async (request: { method?: string; hostname?: string; path?: string; body?: unknown }) => {
        requests.push({
          method: request.method || '',
          hostname: request.hostname || '',
          path: request.path || '',
          body: await readBody(request.body),
        });
        return {
          response: {
            statusCode: 200,
            headers: { etag: '"captured"' },
            body: new Uint8Array(),
          },
        };
      },
      metadata: { handlerProtocol: 'http/1.1' },
    } as S3Client['config']['requestHandler'];
    return created;
  }) as typeof Client.instance;

  try {
    await run();
    return { requests };
  } catch (error: unknown) {
    return { requests, error };
  } finally {
    Client.instance = previousFactory;
    (Client as unknown as { _instance?: Client })._instance = undefined;
    if (previousRegion === undefined) delete process.env.AWS_REGION;
    else process.env.AWS_REGION = previousRegion;
    if (previousAccessKeyId === undefined) delete process.env.AWS_ACCESS_KEY_ID;
    else process.env.AWS_ACCESS_KEY_ID = previousAccessKeyId;
    if (previousSecretAccessKey === undefined) delete process.env.AWS_SECRET_ACCESS_KEY;
    else process.env.AWS_SECRET_ACCESS_KEY = previousSecretAccessKey;
  }
}

function parsedRequest(bucketName: string): { constructor: string; displayName: string } {
  return JSON.parse(`{"constructor":${JSON.stringify(bucketName)},"displayName":${JSON.stringify(RECORD_MARKER)}}`);
}

function savedRecords(requests: CapturedPut[]): CapturedPut[] {
  return requests.filter((request: CapturedPut) => request.method === 'PUT' && request.body.includes(RECORD_MARKER));
}

/**
 * A save may refuse the object, or it may persist it to the bucket registered
 * for the class. It must not address a bucket taken from an own constructor
 * property.
 */
function expectNoCallerChosenBucket(captured: { requests: CapturedPut[]; error?: unknown }, forbiddenBucket: string, registeredBucket?: string): void {
  const planted: string[] = captured.requests
    .filter((request: CapturedPut) => selectsBucket(request, forbiddenBucket))
    .map((request: CapturedPut) => `${request.method} ${request.hostname}${request.path} includesRecord=${request.body.includes(RECORD_MARKER)}`);
  expect(planted).to.deep.equal([]);

  const saves: CapturedPut[] = savedRecords(captured.requests);
  expect(saves.some((request: CapturedPut) => selectsBucket(request, forbiddenBucket))).to.equal(false);

  if (captured.error !== undefined) {
    expect(saves).to.deep.equal([]);
    return;
  }

  expect(saves.length).to.be.greaterThan(0);
  if (registeredBucket) {
    for (const request of saves) {
      expect(selectsBucket(request, registeredBucket)).to.equal(true);
    }
  }
}

@bucket(MEMBER_BUCKET)
class MemberRecord {
  public displayName?: string;
}

@bucket(ORDER_BUCKET)
class OrderRecord {
  public displayName?: string;
}

@suite
export class PutObjectConstructorBucketSpec {
  @test
  public async classInstanceWithoutAConstructorPropertyUsesItsRegisteredBucket(): Promise<void> {
    const record: MemberRecord = new MemberRecord();
    record.displayName = RECORD_MARKER;

    const captured = await capturePuts(() => putObject(record));

    expect(captured.error).to.equal(undefined);
    expectNoCallerChosenBucket(captured, CHOSEN_BUCKET, MEMBER_BUCKET);
  }

  @test
  public async requestFieldsCopiedOntoAClassInstanceCannotChooseTheBucket(): Promise<void> {
    const request: { constructor: string; displayName: string } = parsedRequest(CHOSEN_BUCKET);
    const record: MemberRecord = Object.assign(new MemberRecord(), request);
    expect(Object.prototype.hasOwnProperty.call(record, 'constructor')).to.equal(true);
    expect(record.constructor).to.equal(CHOSEN_BUCKET);

    const captured = await capturePuts(() => putObject(record));

    expectNoCallerChosenBucket(captured, CHOSEN_BUCKET, MEMBER_BUCKET);
  }

  @test
  public async requestFieldsCannotRedirectASaveIntoAnotherRegisteredBucket(): Promise<void> {
    const request: { constructor: string; displayName: string } = parsedRequest(ORDER_BUCKET);
    const record: MemberRecord = Object.assign(new MemberRecord(), request);

    const captured = await capturePuts(() => putObject(record));

    expectNoCallerChosenBucket(captured, ORDER_BUCKET, MEMBER_BUCKET);
  }

  @test
  public async parsedRequestSavedWithoutAClassCannotChooseTheBucket(): Promise<void> {
    const request: object = parsedRequest(CHOSEN_BUCKET);

    const captured = await capturePuts(() => putObject(request));

    expectNoCallerChosenBucket(captured, CHOSEN_BUCKET);
  }

  @test
  public async dottedConstructorBucketCannotBeSelectedEither(): Promise<void> {
    const request: { constructor: string; displayName: string } = parsedRequest(PATH_STYLE_BUCKET);
    const record: MemberRecord = Object.assign(new MemberRecord(), request);

    const captured = await capturePuts(() => putObject(record));

    expectNoCallerChosenBucket(captured, PATH_STYLE_BUCKET, MEMBER_BUCKET);
  }

  @test
  public async explicitClassArgumentIsNotOverriddenByAConstructorProperty(): Promise<void> {
    const request: { constructor: string; displayName: string } = parsedRequest(CHOSEN_BUCKET);
    const record: MemberRecord = Object.assign(new MemberRecord(), request);

    const captured = await capturePuts(() => putObject(record, MemberRecord));

    expect(captured.error).to.equal(undefined);
    expectNoCallerChosenBucket(captured, CHOSEN_BUCKET, MEMBER_BUCKET);
  }

  @test
  public async streamedSaveCannotChooseTheBucketFromAConstructorProperty(): Promise<void> {
    const request: { constructor: string; displayName: string } = parsedRequest(CHOSEN_BUCKET);
    const record: MemberRecord = Object.assign(new MemberRecord(), request);

    const captured = await capturePuts(() => new Promise((resolve, reject) => {
      const stream = putObjectStream(1);
      stream.on('error', () => undefined);
      stream.write(record, (error?: Error | null) => {
        if (error) reject(error);
        else resolve(undefined);
      });
    }));

    expectNoCallerChosenBucket(captured, CHOSEN_BUCKET, MEMBER_BUCKET);
  }
}

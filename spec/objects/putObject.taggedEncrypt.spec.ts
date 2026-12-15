import { expect } from 'chai';
import { suite, test } from '@testdeck/mocha';
import { PutObjectCommand, PutObjectCommandInput } from '@aws-sdk/client-s3';

import { bucket, encrypt, id, putObject, tag } from '../../src';
import { Client } from '../../src/guts/Client';
import { putObjectStream } from '../../src/objects/streams/put.stream';

/**
 * Security property: a string field marked for encryption must not be readable
 * by a storage principal who can read the object body or user metadata.
 * These tests fail while a tagged field is copied into the upload in the clear.
 */
const protocol = require('@aws-sdk/client-s3/dist-cjs/protocols/Aws_restXml');

const createClient: typeof Client.instance = Client.instance.bind(Client);
const PLACEHOLDER_KEY: string = 'placeholder-key-not-a-secret';

interface UploadedObject {
  wire: string;
  readerMetadata: string[];
}

@suite
export class PutObjectTaggedEncryptSpec {
  @test
  public async explicitClassTagOutsideEncrypt(): Promise<void> {
    const fieldValue: string = 'member-88421-private-field';
    @bucket('tagged-encrypt-explicit-tag-outside')
    class TaggedEncryptExplicitTagOutside {
      @id('uuid')
      public id?: string;

      @tag()
      @encrypt(PLACEHOLDER_KEY)
      public accountNumber: string = '';
    }

    const record: TaggedEncryptExplicitTagOutside = new TaggedEncryptExplicitTagOutside();
    record.accountNumber = fieldValue;

    const uploaded: UploadedObject[] = await captureUploads(() => putObject(record, TaggedEncryptExplicitTagOutside));
    assertFieldHidden(uploaded, fieldValue);
  }

  @test
  public async explicitClassEncryptOutsideTag(): Promise<void> {
    const fieldValue: string = 'member-55019-private-field';
    @bucket('tagged-encrypt-explicit-encrypt-outside')
    class TaggedEncryptExplicitEncryptOutside {
      @id('uuid')
      public id?: string;

      @encrypt(PLACEHOLDER_KEY)
      @tag()
      public accountNumber: string = '';
    }

    const record: { accountNumber: string } = { accountNumber: fieldValue };
    const uploaded: UploadedObject[] = await captureUploads(() => putObject(record, TaggedEncryptExplicitEncryptOutside));
    assertFieldHidden(uploaded, fieldValue);
  }

  @test
  public async constructedInstanceWithoutClassArgument(): Promise<void> {
    const fieldValue: string = 'member-77104-private-field';
    @bucket('tagged-encrypt-constructed')
    class TaggedEncryptConstructed {
      @id('uuid')
      public id?: string;

      @tag()
      @encrypt(PLACEHOLDER_KEY)
      public accountNumber: string = '';
    }

    const record: TaggedEncryptConstructed = new TaggedEncryptConstructed();
    record.accountNumber = fieldValue;

    const uploaded: UploadedObject[] = await captureUploads(() => putObject(record));
    assertFieldHidden(uploaded, fieldValue);
  }

  @test
  public async streamOfConstructedInstance(): Promise<void> {
    const fieldValue: string = 'member-33018-private-field';
    @bucket('tagged-encrypt-stream')
    class TaggedEncryptStream {
      @id('uuid')
      public id?: string;

      @encrypt(PLACEHOLDER_KEY)
      @tag()
      public accountNumber: string = '';
    }

    const record: TaggedEncryptStream = new TaggedEncryptStream();
    record.accountNumber = fieldValue;
    const stream = putObjectStream(1);

    const uploaded: UploadedObject[] = await captureUploads(() => new Promise((resolve, reject) => {
      stream.write(record, (error?: Error | null) => {
        if (error) reject(error);
        else resolve(undefined);
      });
    }));
    assertFieldHidden(uploaded, fieldValue);
  }
}

/**
 * Runs a save against the real serializer and tag copier, and records every
 * PutObject command handed to the client. A throw before any command is sent
 * does not expose the field. A command that was sent is kept even if a later
 * step throws.
 */
async function captureUploads(save: () => Promise<unknown>): Promise<UploadedObject[]> {
  const serializer = createClient().getSerializer();
  const sent: PutObjectCommand[] = [];
  const original: typeof Client.instance = Client.instance;
  Client.instance = (() => ({
    getSerializer: () => serializer,
    send: async (command: PutObjectCommand) => {
      sent.push(command);
      return {};
    },
  })) as typeof Client.instance;

  try {
    await save();
  } catch {
    // Refusing the save is safe when no command below contains the field.
  } finally {
    Client.instance = original;
  }

  return Promise.all(sent.map((command: PutObjectCommand) => readableUpload(command)));
}

/**
 * Turns the command the library built into the request headers and body the
 * S3 client serializer emits, then reads those headers back the way HeadObject
 * and GetObject do. Endpoint resolution only supplies the host; it does not
 * rewrite user metadata.
 */
async function readableUpload(command: PutObjectCommand): Promise<UploadedObject> {
  const input: PutObjectCommandInput = command.input;
  const request = await protocol.se_PutObjectCommand(input, {
    endpoint: async () => ({ hostname: 's3.amazonaws.com', protocol: 'https', path: '' }),
  });
  const headers: Record<string, string> = request.headers || {};
  const body: string = request.body === undefined || request.body === null
    ? ''
    : typeof request.body === 'string'
      ? request.body
      : Buffer.isBuffer(request.body)
        ? request.body.toString('utf8')
        : `${request.body}`;

  const head = await protocol.de_HeadObjectCommand({
    statusCode: 200,
    headers,
  }, {});
  const got = await protocol.de_GetObjectCommand({
    statusCode: 200,
    headers,
    body: body === '' ? undefined : body,
  }, {
    sdkStreamMixin: (data: unknown) => data,
  });

  const readerMetadata: string[] = [
    ...Object.values(input.Metadata || {}),
    ...Object.values(head.Metadata || {}),
    ...Object.values(got.Metadata || {}),
  ].map((value: unknown) => `${value}`);

  return {
    wire: `${JSON.stringify(headers)}\n${body}\n${JSON.stringify(input.Metadata || {})}`,
    readerMetadata,
  };
}

function assertFieldHidden(uploaded: UploadedObject[], fieldValue: string): void {
  uploaded.forEach((object: UploadedObject) => {
    expect(
      object.wire.includes(fieldValue),
      'a reader of the uploaded object must not see the encrypted field',
    ).to.equal(false);
    object.readerMetadata.forEach((value: string) => {
      expect(
        value.includes(fieldValue),
        'user metadata returned by HeadObject or GetObject must not contain the encrypted field',
      ).to.equal(false);
    });
  });
}

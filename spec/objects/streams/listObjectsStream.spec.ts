import { expect } from 'chai';
import { suite, test } from '@testdeck/mocha';
import { Readable } from 'stream';

import { bucket, encrypt } from '../../../src';
import { Client } from '../../../src/guts/Client';
import { FieldCipher } from '../../../src/guts/FieldCipher';
import { Serializer } from '../../../src/guts/Serializer';
import { listObjectsStream } from '../../../src/objects/streams/listObjectsStream';

class RecordingClient {
  constructor(private readonly respond: (command: { constructor: { name: string } }) => any) {}

  public async send(command: { constructor: { name: string } }): Promise<any> {
    return Promise.resolve(this.respond(command));
  }

  public getSerializer(): Serializer {
    return new Serializer();
  }
}

function install(body: Record<string, string>): void {
  let listed: boolean = false;
  Client.instance = () => new RecordingClient((command: { constructor: { name: string } }) => {
    if (command.constructor.name === 'ListObjectsV2Command') {
      if (listed) return { KeyCount: 0 };
      listed = true;
      return {
        KeyCount: 1,
        Contents: [{ Key: 'stream-1', LastModified: new Date(), Size: 10, ETag: '"etag"' }],
      };
    }
    return {
      Body: Readable.from([JSON.stringify(body)]),
      Metadata: {},
    };
  }) as any as Client;
}

@suite
export class ListObjectsStreamSpec {
  @test
  public async loadsInstancesOfTheRequestedClass(): Promise<void> {
    @bucket('stream-users')
    class StreamUser {
      @encrypt('stream-secret')
      public ssn: string = '';

      public name: string = '';
    }

    install({
      id: 'stream-1',
      name: 'Ada',
      ssn: FieldCipher.encrypt('stream-secret', 'ssn', '123-45-6789'),
    });

    const stream: Readable = listObjectsStream(StreamUser, undefined, true);
    const loaded: StreamUser = await new Promise((resolve, reject) => {
      stream.once('data', (object: StreamUser) => {
        stream.destroy();
        resolve(object);
      });
      stream.once('error', reject);
    });

    expect(loaded).to.be.instanceOf(StreamUser);
    expect(loaded.ssn).to.equal('123-45-6789');
    expect(loaded.name).to.equal('Ada');
  }

  @test
  public async failedLoadDestroysTheStream(): Promise<void> {
    @bucket('stream-fail-users')
    class StreamFailUser {
      @encrypt('stream-secret')
      public ssn: string = '';
    }

    const stored: string = FieldCipher.encrypt('stream-secret', 'ssn', '123-45-6789');
    const parts: string[] = stored.split('.');
    parts[3] = (parts[3].charAt(0) === 'a' ? 'b' : 'a') + parts[3].slice(1);
    install({ id: 'stream-1', ssn: parts.join('.') });

    const stream: Readable = listObjectsStream(StreamFailUser, undefined, true);
    const thrown: unknown = await new Promise((resolve, reject) => {
      stream.once('error', resolve);
      stream.once('data', () => reject(new Error('stream emitted an object that failed authentication')));
    });

    expect(thrown).to.be.instanceOf(Error);
    expect((thrown as Error).message).to.match(/authentic/i);
  }
}

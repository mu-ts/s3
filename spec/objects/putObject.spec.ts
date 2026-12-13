import { expect } from 'chai';
import { suite, test } from '@testdeck/mocha';

import { bucket, putObject } from '../../src';
import { BucketRegistry } from '../../src/guts/BucketRegistry';
import { Client } from '../../src/guts/Client';

const UNREGISTERED_CLASS_ERROR: string = 'putObject() could not determine a class decorated with @bucket() for this object. Pass the class as the second argument.';

interface SentPut {
  input: {
    Bucket?: string;
    Key?: string;
  };
}

class RecordingClient {
  public readonly commands: SentPut[] = [];

  public async send(command: SentPut): Promise<Record<string, never>> {
    this.commands.push(command);
    return {};
  }

  public getSerializer(): { serialize(body: object, clazz?: Function): string } {
    return {
      serialize: (body: object): string => JSON.stringify(body),
    };
  }
}

function install(client: RecordingClient): () => void {
  const original: typeof Client.instance = Client.instance;
  Client.instance = () => client as any as Client;
  return () => {
    Client.instance = original;
  };
}

async function expectRejectedBeforePersist(object: object): Promise<void> {
  const client: RecordingClient = new RecordingClient();
  const restore: () => void = install(client);
  try {
    let thrown: unknown;
    try {
      await putObject(object);
    } catch (error: unknown) {
      thrown = error;
    }
    expect(thrown).to.be.instanceOf(Error);
    expect((thrown as Error).message).to.equal(UNREGISTERED_CLASS_ERROR);
    expect(client.commands).to.have.length(0);
    expect(object).to.not.have.property('id');
  } finally {
    restore();
  }
}

@suite
export class PutObjectSpec {

  @test
  public async rejectsOwnConstructorProperty(): Promise<void> {
    @bucket('injected-constructor-bucket')
    class InjectedConstructorUser {
      public name: string = 'ada';
    }

    const injected: { name: string } = { name: 'ada' };
    Object.defineProperty(injected, 'constructor', {
      configurable: true,
      enumerable: true,
      value: InjectedConstructorUser,
    });

    await expectRejectedBeforePersist(injected);
  }

  @test
  public async rejectsSwappedPrototype(): Promise<void> {
    @bucket('proto-swap-bucket')
    class ProtoSwapUser {
      public name: string = 'ada';
    }

    const forgedConstructor: Function = function ProtoSwapUser(): void {
      return undefined;
    };
    const swapped: { name: string } = { name: 'ada' };
    Object.setPrototypeOf(swapped, { constructor: forgedConstructor });

    expect(BucketRegistry.isRegistered(ProtoSwapUser)).to.equal(true);
    expect(BucketRegistry.isRegistered(forgedConstructor)).to.equal(false);
    await expectRejectedBeforePersist(swapped);
  }

  @test
  public async rejectsUndecoratedObject(): Promise<void> {
    const plain: { name: string } = { name: 'ada' };
    await expectRejectedBeforePersist(plain);
  }

  @test
  public async persistsRegisteredInstance(): Promise<void> {
    @bucket('registered-instance-bucket')
    class RegisteredInstanceUser {
      public id?: string;
      public name: string = 'ada';
    }

    const user: RegisteredInstanceUser = new RegisteredInstanceUser();
    const client: RecordingClient = new RecordingClient();
    const restore: () => void = install(client);
    try {
      const stored: RegisteredInstanceUser = await putObject(user);
      expect(stored).to.equal(user);
      expect(user.id).to.be.a('string').and.not.empty;
      expect(client.commands).to.have.length(1);
      expect(client.commands[0].input.Bucket).to.equal('registered-instance-bucket');
      expect(client.commands[0].input.Key).to.equal(user.id);
    } finally {
      restore();
    }
  }

  @test
  public async usesExplicitClassInsteadOfInjectedConstructor(): Promise<void> {
    @bucket('explicit-class-bucket')
    class ExplicitClassUser {
      public id?: string;
    }

    @bucket('decoy-constructor-bucket')
    class DecoyConstructorUser {
    }

    const plain: { id?: string } = {};
    Object.defineProperty(plain, 'constructor', {
      configurable: true,
      enumerable: true,
      value: DecoyConstructorUser,
    });

    const client: RecordingClient = new RecordingClient();
    const restore: () => void = install(client);
    try {
      await putObject(plain, ExplicitClassUser);
      expect(client.commands).to.have.length(1);
      expect(client.commands[0].input.Bucket).to.equal('explicit-class-bucket');
      expect(client.commands[0].input.Key).to.equal(plain.id);
    } finally {
      restore();
    }
  }

}

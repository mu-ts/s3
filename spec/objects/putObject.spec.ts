import { expect } from 'chai';
import { suite, test } from '@testdeck/mocha';

import { PutObjectCommandInput, PutObjectCommandOutput } from '@aws-sdk/client-s3';

import { bucket, encode, encrypt, id, ignore, putObject, tag } from '../../src';
import { Client } from '../../src/guts/Client';
import { Serializer } from '../../src/guts/Serializer';
import { MockClient } from '../mock/MockClient';

@suite
export class PutObjectSpec {
  private originalInstance!: typeof Client.instance;

  public before(): void {
    this.originalInstance = Client.instance;
  }

  public after(): void {
    Client.instance = this.originalInstance;
  }

  @test
  public async classlessSaveAppliesIgnoreTagEncodeAndEncrypt(): Promise<void> {
    @bucket('put-object-classless-bucket')
    class PutObjectUser {
      @id('uuid')
      public id!: string;

      public name: string = 'Ada';

      @ignore()
      public internalNote: string = 'do-not-store';

      @tag()
      public group: string = 'engineering';

      @ignore()
      @tag()
      public ignoredTag: string = 'must-not-leak';

      @encode('base64')
      public encodedValue: string = 'hello-world';

      @encrypt('short-secret')
      public secretValue: string = 'top-secret';
    }

    const mockClient: MockClient = new MockClient({} as PutObjectCommandOutput);
    Client.instance = () => mockClient as any as Client;

    const user: PutObjectUser = new PutObjectUser();
    await putObject(user);

    const input: PutObjectCommandInput = mockClient.lastCommand.input;
    const body: Record<string, any> = JSON.parse(input.Body as string);

    expect(input.Bucket).to.equal('put-object-classless-bucket');
    expect(body.name).to.equal('Ada');
    expect(body).to.not.have.property('internalNote');
    expect(body).to.not.have.property('group');
    expect(body).to.not.have.property('ignoredTag');
    expect(body.encodedValue).to.equal(Buffer.from('hello-world', 'utf8').toString('base64'));
    expect(body.secretValue).to.be.a('string').and.not.equal('top-secret');
    expect(body.secretValue).to.match(/^[0-9a-f]{32}\.[0-9a-f]+$/);

    expect(input.Metadata).to.have.property('group', 'engineering');
    expect(input.Metadata).to.not.have.property('ignoredTag');
    expect(input.Metadata).to.not.have.property('internalNote');

    const deserialized: PutObjectUser = new Serializer().deserialize<PutObjectUser>(input.Body as string, PutObjectUser);
    expect(deserialized.encodedValue).to.equal('hello-world');
    expect(deserialized.secretValue).to.equal('top-secret');
  }

  @test
  public async encryptAndEncodeCombinedRoundTrips(): Promise<void> {
    const key32 = '0123456789abcdef0123456789abcdef';

    @bucket('put-object-combo-bucket')
    class ComboRecord {
      @id('uuid')
      public id!: string;

      @encode('base64')
      @encrypt(key32)
      public payload: string = 'sensitive-data';
    }

    const mockClient: MockClient = new MockClient({} as PutObjectCommandOutput);
    Client.instance = () => mockClient as any as Client;

    await putObject(new ComboRecord());

    const bodyStr: string = mockClient.lastCommand.input.Body as string;
    const body: Record<string, any> = JSON.parse(bodyStr);

    expect(body.payload).to.be.a('string').and.not.equal('sensitive-data');
    expect(Buffer.from(body.payload, 'base64').toString('utf8')).to.match(/^[0-9a-f]{32}\.[0-9a-f]+$/);

    const deserialized: ComboRecord = new Serializer().deserialize<ComboRecord>(bodyStr, ComboRecord);
    expect(deserialized.payload).to.equal('sensitive-data');
  }

  @test
  public async subclassInheritsParentDecoratorsOnSave(): Promise<void> {
    @bucket('parent-save-bucket')
    class BaseRecord {
      @id('uuid')
      public id!: string;

      @ignore()
      public parentIgnored: string = 'hidden';

      @tag()
      public parentTag: string = 'tier-1';

      @tag()
      public childOverriddenIgnored: string = 'should-not-leak';

      @encrypt('parent-secret')
      public parentSecret: string = 'classified';
    }

    @bucket('child-save-bucket')
    class ChildRecord extends BaseRecord {
      @ignore()
      public declare childOverriddenIgnored: string;

      public childField: string = 'visible';
    }

    const mockClient: MockClient = new MockClient({} as PutObjectCommandOutput);
    Client.instance = () => mockClient as any as Client;

    await putObject(new ChildRecord());

    const input: PutObjectCommandInput = mockClient.lastCommand.input;
    const body: Record<string, any> = JSON.parse(input.Body as string);

    expect(input.Bucket).to.equal('child-save-bucket');
    expect(body.childField).to.equal('visible');
    expect(body).to.not.have.property('parentIgnored');
    expect(body).to.not.have.property('parentTag');
    expect(body).to.not.have.property('childOverriddenIgnored');
    expect(body.parentSecret).to.be.a('string').and.not.equal('classified');
    expect(body.parentSecret).to.match(/^[0-9a-f]{32}\.[0-9a-f]+$/);

    expect(input.Metadata).to.have.property('parentTag', 'tier-1');
    expect(input.Metadata).to.not.have.property('childOverriddenIgnored');
    expect(input.Metadata).to.not.have.property('parentIgnored');

    const deserialized: ChildRecord = new Serializer().deserialize<ChildRecord>(input.Body as string, ChildRecord);
    expect(deserialized.parentSecret).to.equal('classified');
  }
}

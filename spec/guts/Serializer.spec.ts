import { expect } from 'chai';
import { suite, test } from '@testdeck/mocha';

import { bucket, encode, encrypt, ignore, tag } from '../../src';
import { Encryption } from '../../src/guts/Encryption';
import { Serializer } from '../../src/guts/Serializer';

@bucket('serializer-spec-bucket')
class SerializerRecord {
  public plain: string = '';

  @encrypt('body-secret')
  public secretText?: string;

  @encrypt('body-secret')
  public numericString?: string;

  @encrypt('body-secret')
  public booleanString?: string;

  @encrypt('body-secret')
  public count?: number;

  @encrypt('body-secret')
  public active?: boolean;

  @encrypt('body-secret')
  public items?: (string | number | boolean)[];

  @encrypt('body-secret')
  public nested?: { key: string; total: number };

  @encrypt('body-secret')
  public createdAt?: Date;

  @encrypt('body-secret')
  public nullable: string | null = null;

  @encode('base64')
  @encrypt('body-secret')
  public encodedSecret?: string;

  @tag()
  public taggedField?: string;

  @ignore()
  public ignoredField?: string;
}

@suite
export class SerializerSpec {
  private readonly serializer: Serializer = new Serializer();

  @test
  public encryptsAndRestoresTypesOnRoundTrip(): void {
    const createdAt: Date = new Date('2026-12-15T06:20:00.000Z');
    const record: SerializerRecord = new SerializerRecord();
    record.plain = 'visible';
    record.secretText = 'top-secret';
    record.numericString = '42';
    record.booleanString = 'true';
    record.count = 42;
    record.active = true;
    record.items = [1, 'two', false];
    record.nested = { key: 'value', total: 7 };
    record.createdAt = createdAt;
    record.nullable = null;
    record.encodedSecret = 'encoded-and-encrypted';
    record.taggedField = 'in-metadata';
    record.ignoredField = 'never-stored';

    const serialized: string = this.serializer.serialize(record, SerializerRecord);
    const raw: Record<string, any> = JSON.parse(serialized);

    expect(raw.plain).to.equal('visible');
    expect(Encryption.isPayload(raw.secretText)).to.be.true;
    expect(Encryption.isPayload(raw.count)).to.be.true;
    expect(Encryption.isPayload(raw.active)).to.be.true;
    expect(Encryption.isPayload(raw.items)).to.be.true;
    expect(Encryption.isPayload(raw.nested)).to.be.true;
    expect(Encryption.isPayload(raw.createdAt)).to.be.true;
    expect(raw.nullable).to.be.null;
    expect(serialized).to.not.include('top-secret');
    expect(serialized).to.not.include('encoded-and-encrypted');
    expect(raw).to.not.have.property('taggedField');
    expect(raw).to.not.have.property('ignoredField');

    const restored: SerializerRecord = this.serializer.deserialize<SerializerRecord>(serialized, SerializerRecord);

    expect(restored.plain).to.equal('visible');
    expect(restored.secretText).to.equal('top-secret');
    expect(restored.numericString).to.equal('42');
    expect(restored.booleanString).to.equal('true');
    expect(restored.count).to.equal(42);
    expect(restored.active).to.equal(true);
    expect(restored.items).to.deep.equal([1, 'two', false]);
    expect(restored.nested).to.deep.equal({ key: 'value', total: 7 });
    expect(restored.createdAt).to.be.instanceOf(Date);
    expect(restored.createdAt?.toISOString()).to.equal(createdAt.toISOString());
    expect(restored.nullable).to.be.null;
    expect(restored.encodedSecret).to.equal('encoded-and-encrypted');
  }
}

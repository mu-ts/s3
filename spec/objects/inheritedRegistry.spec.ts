import { expect } from 'chai';
import { suite, test } from '@testdeck/mocha';

import { bucket, deleteObject, encode, encrypt, existsObject, headObject, id, ignore, listObjects, listVersions, putObject, tag } from '../../src';
import { BucketRegistry } from '../../src/guts/BucketRegistry';
import { Client } from '../../src/guts/Client';
import { Constructor } from '../../src/guts/model/Constructor';
import { Serializer } from '../../src/guts/Serializer';

const PARENT_BUCKET = 'parent-record-bucket';
const CHILD_BUCKET = 'child-record-bucket';
const OBJECT_KEY = 'inherited-object-key';
const CHILD_KEY = 'child-object-key';
const TOKEN = 'visible-token';
const GROUP = 'visible-group';
const NOTE = 'visible-note';
const ADDRESS = 'visible-address';
const NAME = 'ada';
const EXTRA = 'child-field';
const LOCAL = 'visible-local';
const PLACEHOLDER_SECRET = 'placeholder-secret';

interface CapturedCommand {
  input?: {
    Bucket?: string;
    Key?: string;
    Body?: string;
    Metadata?: Record<string, string>;
  };
}

/**
 * Records the command putObject hands to the S3 client. The client is replaced
 * so the test observes the bucket, key, and body the library built. Nothing is
 * sent to a real bucket.
 */
function captureCommands(): { sent: CapturedCommand[]; restore: () => void } {
  const original: () => Client = Client.instance;
  const sent: CapturedCommand[] = [];
  const serializer: Serializer = new Serializer();
  Client.instance = (() => ({
    send: async (command: CapturedCommand) => {
      sent.push(command);
      return {};
    },
    getSerializer: () => serializer,
  })) as unknown as () => Client;
  return {
    sent,
    restore: () => {
      Client.instance = original;
    },
  };
}

function noteEncoding(): string {
  return Buffer.from(NOTE, 'utf8').toString('hex');
}

@suite
export class InheritedRegistrySpec {
  @test
  public async declaringClassOmitsIgnoredAndTaggedFields(): Promise<void> {
    @bucket(PARENT_BUCKET)
    class DeclaringParent {
      @id(() => OBJECT_KEY)
      public recordKey: string = '';

      @ignore()
      public token: string = '';

      @tag()
      public group: string = '';

      @encode('hex')
      public note: string = '';

      public name: string = '';
    }

    const capture = captureCommands();
    try {
      const parent = new DeclaringParent();
      parent.token = TOKEN;
      parent.group = GROUP;
      parent.note = NOTE;
      parent.name = NAME;

      await putObject(parent, DeclaringParent);

      const input = capture.sent[0].input;
      const body = JSON.parse(String(input?.Body));
      expect(input?.Bucket).to.equal(PARENT_BUCKET);
      expect(input?.Key).to.equal(OBJECT_KEY);
      expect(body.token).to.equal(undefined);
      expect(body.group).to.equal(undefined);
      expect(body.note).to.equal(noteEncoding());
      expect(body.name).to.equal(NAME);
      expect(body.recordKey).to.equal(OBJECT_KEY);
      expect(input?.Metadata?.group).to.equal(GROUP);
      expect(String(input?.Body)).to.not.include(TOKEN);
    } finally {
      capture.restore();
    }
  }

  @test
  public async subclassSaveDropsParentSecretsAndKeepsParentBucket(): Promise<void> {
    @bucket(PARENT_BUCKET)
    class ChainParent {
      @id(() => OBJECT_KEY)
      public recordKey: string = '';

      @ignore()
      public token: string = '';

      @tag()
      public group: string = '';

      @encode('hex')
      public note: string = '';

      public name: string = '';
    }

    class ChainChild extends ChainParent {
      @ignore()
      public localSecret: string = '';

      public extra: string = '';
    }

    const capture = captureCommands();
    try {
      const child = new ChainChild();
      child.token = TOKEN;
      child.group = GROUP;
      child.note = NOTE;
      child.name = NAME;
      child.localSecret = LOCAL;
      child.extra = EXTRA;

      await putObject(child, ChainChild);

      const input = capture.sent[0].input;
      const body = JSON.parse(String(input?.Body));
      expect(body.token).to.equal(undefined);
      expect(body.localSecret).to.equal(undefined);
      expect(String(input?.Body)).to.not.include(TOKEN);
      expect(String(input?.Body)).to.not.include(LOCAL);
      expect(input?.Bucket).to.equal(PARENT_BUCKET);
      expect(input?.Key).to.equal(OBJECT_KEY);
      expect(body.recordKey).to.equal(OBJECT_KEY);
      expect(body.id).to.equal(undefined);
      expect(body.group).to.equal(undefined);
      expect(body.note).to.equal(noteEncoding());
      expect(body.name).to.equal(NAME);
      expect(body.extra).to.equal(EXTRA);
      expect(input?.Metadata?.group).to.equal(GROUP);
      expect(String(input?.Body)).to.not.include(GROUP);
      expect(String(input?.Body)).to.not.include(NOTE);

      expect(BucketRegistry.getBucketName(ChainChild)).to.equal(PARENT_BUCKET);
      expect(BucketRegistry.getId(ChainChild).attribute).to.equal('recordKey');
      expect(BucketRegistry.getAttributes(ChainChild, 'token').ignored).to.equal(true);
      expect(BucketRegistry.getAttributes(ChainChild, 'localSecret').ignored).to.equal(true);
      expect(BucketRegistry.getAttributes(ChainChild, 'group').tag).to.equal(true);
      expect(BucketRegistry.getAttributes(ChainChild, 'note').encoded).to.equal(true);
    } finally {
      capture.restore();
    }
  }

  @test
  public async subclassSaveWithoutExplicitClassUsesParentRules(): Promise<void> {
    @bucket(PARENT_BUCKET)
    class ImplicitParent {
      @id(() => OBJECT_KEY)
      public recordKey: string = '';

      @ignore()
      public token: string = '';

      @tag()
      public group: string = '';

      @encode('hex')
      public note: string = '';

      public name: string = '';
    }

    class ImplicitChild extends ImplicitParent {
      public extra: string = '';
    }

    const capture = captureCommands();
    try {
      const child = new ImplicitChild();
      child.token = TOKEN;
      child.group = GROUP;
      child.note = NOTE;
      child.name = NAME;
      child.extra = EXTRA;

      await putObject(child);

      const input = capture.sent[0].input;
      const body = JSON.parse(String(input?.Body));
      expect(body.token).to.equal(undefined);
      expect(String(input?.Body)).to.not.include(TOKEN);
      expect(String(input?.Body)).to.not.include(NOTE);
      expect(input?.Bucket).to.equal(PARENT_BUCKET);
      expect(input?.Key).to.equal(OBJECT_KEY);
      expect(body.group).to.equal(undefined);
      expect(body.note).to.equal(noteEncoding());
      expect(body.name).to.equal(NAME);
      expect(body.extra).to.equal(EXTRA);
      expect(input?.Metadata?.group).to.equal(GROUP);
    } finally {
      capture.restore();
    }
  }

  @test
  public async grandchildSaveWalksPastAnIntermediateClass(): Promise<void> {
    @bucket(PARENT_BUCKET)
    class GrandParent {
      @id(() => OBJECT_KEY)
      public recordKey: string = '';

      @ignore()
      public token: string = '';

      @tag()
      public group: string = '';

      @encode('hex')
      public note: string = '';

      public name: string = '';
    }

    class GrandMiddle extends GrandParent {
      @ignore()
      public localSecret: string = '';
    }

    class GrandChild extends GrandMiddle {
      public extra: string = '';
    }

    const capture = captureCommands();
    try {
      const child = new GrandChild();
      child.token = TOKEN;
      child.group = GROUP;
      child.note = NOTE;
      child.name = NAME;
      child.localSecret = LOCAL;
      child.extra = EXTRA;

      await putObject(child, GrandChild);

      const input = capture.sent[0].input;
      const body = JSON.parse(String(input?.Body));
      expect(body.token).to.equal(undefined);
      expect(String(input?.Body)).to.not.include(TOKEN);
      expect(input?.Bucket).to.equal(PARENT_BUCKET);
      expect(input?.Key).to.equal(OBJECT_KEY);
      expect(body.localSecret).to.equal(undefined);
      expect(body.group).to.equal(undefined);
      expect(body.note).to.equal(noteEncoding());
      expect(body.extra).to.equal(EXTRA);
      expect(input?.Metadata?.group).to.equal(GROUP);
      expect(String(input?.Body)).to.not.include(TOKEN);
      expect(String(input?.Body)).to.not.include(LOCAL);

      expect(BucketRegistry.getAttributes(GrandChild, 'token').ignored).to.equal(true);
      expect(BucketRegistry.getAttributes(GrandChild, 'localSecret').ignored).to.equal(true);
      expect(BucketRegistry.getBucketName(GrandChild)).to.equal(PARENT_BUCKET);
    } finally {
      capture.restore();
    }
  }

  @test
  public async subclassBucketWinsButParentFieldRulesStillApply(): Promise<void> {
    @bucket(PARENT_BUCKET)
    class OwnedParent {
      @id(() => OBJECT_KEY)
      public recordKey: string = '';

      @ignore()
      public token: string = '';

      @tag()
      public group: string = '';

      @encode('hex')
      public note: string = '';

      public name: string = '';
    }

    @bucket(CHILD_BUCKET)
    class OwnedChild extends OwnedParent {
      @id(() => CHILD_KEY)
      public recordKey: string = '';

      public extra: string = '';
    }

    const capture = captureCommands();
    try {
      const child = new OwnedChild();
      child.token = TOKEN;
      child.group = GROUP;
      child.note = NOTE;
      child.name = NAME;
      child.extra = EXTRA;

      await putObject(child, OwnedChild);

      const input = capture.sent[0].input;
      const body = JSON.parse(String(input?.Body));
      expect(input?.Bucket).to.equal(CHILD_BUCKET);
      expect(input?.Key).to.equal(CHILD_KEY);
      expect(body.recordKey).to.equal(CHILD_KEY);
      expect(body.token).to.equal(undefined);
      expect(body.group).to.equal(undefined);
      expect(body.note).to.equal(noteEncoding());
      expect(body.name).to.equal(NAME);
      expect(body.extra).to.equal(EXTRA);
      expect(input?.Metadata?.group).to.equal(GROUP);
      expect(String(input?.Body)).to.not.include(TOKEN);
      expect(String(input?.Body)).to.not.include(NOTE);
    } finally {
      capture.restore();
    }
  }

  @test
  public async subclassEncryptIsNotStoredAsPlaintext(): Promise<void> {
    @bucket(PARENT_BUCKET)
    class EncryptParent {
      @id(() => OBJECT_KEY)
      public recordKey: string = '';

      @encrypt(PLACEHOLDER_SECRET)
      public address: string = '';

      public name: string = '';
    }

    class EncryptChild extends EncryptParent {}

    @bucket(CHILD_BUCKET)
    class EncryptChildBucket extends EncryptParent {}

    class EncryptMiddle extends EncryptParent {}

    class EncryptGrandchild extends EncryptMiddle {}

    const cases: Array<{ label: string; object: EncryptParent; clazz?: Constructor; bucket: string }> = [];

    const passed = new EncryptChild();
    passed.address = ADDRESS;
    passed.name = NAME;
    cases.push({ label: 'explicit subclass', object: passed, clazz: EncryptChild, bucket: PARENT_BUCKET });

    const implicit = new EncryptChild();
    implicit.address = ADDRESS;
    implicit.name = NAME;
    cases.push({ label: 'implicit subclass', object: implicit, clazz: undefined, bucket: PARENT_BUCKET });

    const otherBucket = new EncryptChildBucket();
    otherBucket.address = ADDRESS;
    otherBucket.name = NAME;
    cases.push({ label: 'subclass bucket', object: otherBucket, clazz: EncryptChildBucket, bucket: CHILD_BUCKET });

    const grandchild = new EncryptGrandchild();
    grandchild.address = ADDRESS;
    grandchild.name = NAME;
    cases.push({ label: 'grandchild', object: grandchild, clazz: EncryptGrandchild, bucket: PARENT_BUCKET });

    for (const item of cases) {
      const capture = captureCommands();
      try {
        let rejected = false;
        try {
          if (item.clazz) await putObject(item.object, item.clazz);
          else await putObject(item.object);
        } catch {
          rejected = true;
        }

        if (rejected) {
          expect(capture.sent, item.label).to.have.length(0);
          continue;
        }

        const input = capture.sent[0].input;
        const raw = String(input?.Body);
        const body = JSON.parse(raw);
        expect(raw, item.label).to.not.include(ADDRESS);
        expect(raw, item.label).to.not.include(PLACEHOLDER_SECRET);
        expect(input?.Bucket, item.label).to.equal(item.bucket);
        expect(body.name, item.label).to.equal(NAME);
        expect(body.address, item.label).to.not.equal(ADDRESS);
        expect(body.address, item.label).to.be.a('string');
      } finally {
        capture.restore();
      }
    }

    expect(BucketRegistry.getAttributes(EncryptChild, 'address').encrypted).to.equal(true);
    expect(BucketRegistry.getAttributes(EncryptChildBucket, 'address').encrypted).to.equal(true);
    expect(BucketRegistry.getAttributes(EncryptGrandchild, 'address').encrypted).to.equal(true);
    expect(BucketRegistry.getBucketName(EncryptChild)).to.equal(PARENT_BUCKET);
    expect(BucketRegistry.getBucketName(EncryptChildBucket)).to.equal(CHILD_BUCKET);
  }

  @test
  public async otherObjectHelpersUseTheParentBucket(): Promise<void> {
    @bucket(PARENT_BUCKET)
    class RouteParent {}

    class RouteMiddle extends RouteParent {}

    class RouteChild extends RouteMiddle {}

    const capture = captureCommands();
    try {
      await deleteObject('object-id', RouteChild);
      await headObject('object-id', RouteChild);
      await existsObject('object-id', RouteChild);
      await listObjects(RouteChild);
      await listVersions(RouteChild);

      expect(capture.sent).to.have.length(5);
      for (const command of capture.sent) {
        expect(command.input?.Bucket).to.equal(PARENT_BUCKET);
      }
      expect(BucketRegistry.getBucketName(RouteChild)).to.equal(PARENT_BUCKET);
    } finally {
      capture.restore();
    }
  }
}

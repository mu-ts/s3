import { test, suite } from '@testdeck/mocha';
import { expect } from 'chai';
import { BucketRegistry } from '../../../src/guts/BucketRegistry';
import { Serializer } from '../../../src/guts/Serializer';
import { Tagged } from '../../../src/guts/Tagged';
import { encrypt } from '../../../src/objects/decorators/encrypt';
import { ignore } from '../../../src/objects/decorators/ignore';
import { tag } from '../../../src/objects/decorators/tag';

@suite
export class BucketRegistrySpec {
 
  @test
  public register(): void {
    class BucketRegistryClazz {
    }
    BucketRegistry.register(BucketRegistryClazz, 'test-bucket-registry');
    expect(BucketRegistry.getBucketName(BucketRegistryClazz)).to.equal('test-bucket-registry');
    expect(BucketRegistry.getClazz('test-bucket-registry')).to.not.be.undefined;
  }

  @test
  public attributes(): void {
    class BucketRegistryClazz {
    }
    BucketRegistry.setAttributes(BucketRegistryClazz, 'name', { ignored: true });
    expect(BucketRegistry.getAttributes(BucketRegistryClazz, 'name')).to.have.property('ignored').that.equals(true)
  }

  @test
  public tagDoesNotBypassProtection(): void {
    class TaggedParent {
      @tag()
      public secret: string = 'parent-secret';
    }
    class IgnoredChild extends TaggedParent {
      @ignore()
      public secret: string = 'child-secret';
    }

    const ignored = BucketRegistry.getAttributes(IgnoredChild, 'secret');
    expect(ignored.ignored).to.equal(true);
    expect(ignored).to.not.have.property('tag');
    expect(Tagged.tags({ secret: 'child-secret' }, IgnoredChild)).to.deep.equal({});
    const ignoredBody: string = new Serializer().serialize({ secret: 'child-secret', name: 'ada' }, IgnoredChild);
    expect(ignoredBody).to.not.contain('child-secret');
    expect(JSON.parse(ignoredBody)).to.deep.equal({ name: 'ada' });

    class IgnoredParent {
      @ignore()
      public secret: string = '';
    }
    class TaggedIgnoredChild extends IgnoredParent {
      @tag()
      public secret: string = 'tagged-secret';
    }

    const stillIgnored = BucketRegistry.getAttributes(TaggedIgnoredChild, 'secret');
    expect(stillIgnored.ignored).to.equal(true);
    expect(stillIgnored).to.not.have.property('tag');
    expect(Tagged.tags({ secret: 'tagged-secret' }, TaggedIgnoredChild)).to.deep.equal({});

    class EncryptedParent {
      @encrypt('little')
      public secret: string = '';
    }
    class TaggedEncryptedChild extends EncryptedParent {
      @tag()
      public secret: string = 'encrypted-secret';
    }

    const encrypted = BucketRegistry.getAttributes(TaggedEncryptedChild, 'secret');
    expect(encrypted.encrypted).to.equal(true);
    expect(encrypted.encryptSecret).to.equal('little');
    expect(encrypted).to.not.have.property('tag');
    expect(Tagged.tags({ secret: 'encrypted-secret' }, TaggedEncryptedChild)).to.deep.equal({});

    class EncryptedChild extends TaggedParent {
      @encrypt('little')
      public secret: string = '';
    }

    const encryptedOverTag = BucketRegistry.getAttributes(EncryptedChild, 'secret');
    expect(encryptedOverTag.encrypted).to.equal(true);
    expect(encryptedOverTag).to.not.have.property('tag');
    expect(Tagged.tags({ secret: 'encrypted-secret' }, EncryptedChild)).to.deep.equal({});

    class GroupParent {
      @tag()
      public group: string = '';
    }
    class GroupChild extends GroupParent {}

    expect(BucketRegistry.getAttributes(GroupChild, 'group').tag).to.equal(true);
    expect(Tagged.tags({ group: 'ops' }, GroupChild)).to.deep.equal({ group: 'ops' });
  }

  @test
  public id(): void {
    class BucketRegistryClazz {};
    BucketRegistry.setId(BucketRegistryClazz, 'name', 'uuid');
    const { attribute, strategy } = BucketRegistry.getId(BucketRegistryClazz);
    expect(attribute).to.equal('name');
    expect(strategy).to.equal('uuid');
  }
}

import { expect } from 'chai';
import { suite, test } from '@testdeck/mocha';

import { bucket, encrypt, tag } from '../../src';
import { Encryption } from '../../src/guts/Encryption';
import { Tagged } from '../../src/guts/Tagged';

@bucket('tagged-spec-bucket')
class TaggedRecord {
  @tag()
  public label: string = '';

  @tag()
  @encrypt('tag-secret')
  public secretTag: string = '';
}

@suite
export class TaggedSpec {

  @test
  public encryptsTaggedAttributesAndStripsDiacriticsOnPlainTags(): void {
    const record: TaggedRecord = new TaggedRecord();
    record.label = 'café';
    record.secretTag = 'ssn-123-45-6789';

    const tags: Record<string, string> = Tagged.tags(record, TaggedRecord);

    expect(tags.label).to.equal('cafe');
    expect(tags.secretTag).to.not.equal('ssn-123-45-6789');
    expect(Encryption.isPayload(tags.secretTag)).to.be.true;
    expect(Encryption.decrypt(tags.secretTag, 'tag-secret')).to.equal('ssn-123-45-6789');
  }
}

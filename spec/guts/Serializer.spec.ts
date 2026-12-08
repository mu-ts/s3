import { expect } from 'chai';
import { suite, test } from '@testdeck/mocha';

import { Serializer } from '../../src/guts/Serializer';
import { FieldCipher } from '../../src/guts/FieldCipher';
import { encrypt } from '../../src/objects/decorators/encrypt';
import { ignore } from '../../src/objects/decorators/ignore';

@suite
export class SerializerSpec {
  @test
  public encryptsAndDropsIgnoredFields(): void {
    class SerializerSecureUser {
      @encrypt('serializer-secret')
      public ssn: string = '';

      @ignore()
      public password: string = '';

      public name: string = '';
    }

    const user: SerializerSecureUser = new SerializerSecureUser();
    user.ssn = '123-45-6789';
    user.password = 's3cret';
    user.name = 'Ada';

    const serializer: Serializer = new Serializer();
    const parsed: Record<string, string> = JSON.parse(serializer.serialize(user));
    expect(parsed.name).to.equal('Ada');
    expect(parsed).to.not.have.property('password');
    expect(parsed.ssn).to.not.equal('123-45-6789');
    expect(FieldCipher.decrypt('serializer-secret', 'ssn', parsed.ssn)).to.equal('123-45-6789');

    parsed.password = 's3cret';
    const restored: Record<string, string> = serializer.restore(parsed, SerializerSecureUser);
    expect(restored.ssn).to.equal('123-45-6789');
    expect(restored.name).to.equal('Ada');
    expect(restored).to.not.have.property('password');
  }

  @test
  public appliesInheritedAttributesAndLetsTheSubclassWin(): void {
    class SerializerParent {
      @encrypt('parent-secret')
      public ssn: string = '';

      @ignore()
      public draft: string = '';

      public name: string = '';
    }

    class SerializerChild extends SerializerParent {
      @encrypt('child-secret')
      public ssn: string = '';

      @encrypt('badge-secret')
      public badge: string = '';
    }

    const child: SerializerChild = new SerializerChild();
    child.ssn = 'parent-value';
    child.badge = 'badge-value';
    child.draft = 'do-not-save';
    child.name = 'Ada';

    const serializer: Serializer = new Serializer();
    const parsed: Record<string, string> = JSON.parse(serializer.serialize(child));
    expect(parsed).to.not.have.property('draft');
    expect(parsed.name).to.equal('Ada');
    expect(() => FieldCipher.decrypt('parent-secret', 'ssn', parsed.ssn)).to.throw();
    expect(FieldCipher.decrypt('child-secret', 'ssn', parsed.ssn)).to.equal('parent-value');
    expect(FieldCipher.decrypt('badge-secret', 'badge', parsed.badge)).to.equal('badge-value');

    const restored: Record<string, string> = serializer.restore(parsed, SerializerChild);
    expect(restored.ssn).to.equal('parent-value');
    expect(restored.badge).to.equal('badge-value');
    expect(restored).to.not.have.property('draft');
  }

  @test
  public rejectsAValueThatFailsAuthentication(): void {
    class SerializerAuthUser {
      @encrypt('auth-secret')
      public ssn: string = '';
    }

    const user: SerializerAuthUser = new SerializerAuthUser();
    user.ssn = '123-45-6789';
    const serializer: Serializer = new Serializer();
    const parsed: { ssn: string } = JSON.parse(serializer.serialize(user));
    const parts: string[] = parsed.ssn.split('.');
    parts[3] = (parts[3].charAt(0) === 'a' ? 'b' : 'a') + parts[3].slice(1);
    parsed.ssn = parts.join('.');

    expect(() => serializer.restore(parsed, SerializerAuthUser)).to.throw(/authentic/i);
  }
}

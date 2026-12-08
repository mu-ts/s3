import { expect } from 'chai';
import { suite, test } from '@testdeck/mocha';

import { FieldCipher } from '../../src/guts/FieldCipher';

@suite
export class FieldCipherSpec {
  @test
  public roundTrip(): void {
    const stored: string = FieldCipher.encrypt('field-secret', 'ssn', '123-45-6789');
    expect(stored.startsWith('v1.')).to.equal(true);
    expect(stored).to.not.equal('123-45-6789');
    expect(FieldCipher.decrypt('field-secret', 'ssn', stored)).to.equal('123-45-6789');
  }

  @test
  public rejectsACiphertextMovedToAnotherProperty(): void {
    const stored: string = FieldCipher.encrypt('field-secret', 'ssn', '123-45-6789');
    expect(() => FieldCipher.decrypt('field-secret', 'account', stored)).to.throw();
  }

  @test
  public rejectsATamperedCiphertext(): void {
    const stored: string = FieldCipher.encrypt('field-secret', 'ssn', '123-45-6789');
    expect(() => FieldCipher.decrypt('field-secret', 'ssn', tamper(stored))).to.throw(/authentic/i);
  }

  @test
  public rejectsAnEmptySecret(): void {
    expect(() => FieldCipher.encrypt('', 'ssn', '123-45-6789')).to.throw();
    expect(() => FieldCipher.encrypt(undefined, 'ssn', '123-45-6789')).to.throw();
  }
}

function tamper(stored: string): string {
  const parts: string[] = stored.split('.');
  const ciphertext: string = parts[3];
  parts[3] = (ciphertext.charAt(0) === 'a' ? 'b' : 'a') + ciphertext.slice(1);
  return parts.join('.');
}

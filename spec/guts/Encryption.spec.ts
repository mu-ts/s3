import { expect } from 'chai';
import { suite, test } from '@testdeck/mocha';

import { Encryption } from '../../src/guts/Encryption';

@suite
export class EncryptionSpec {

  @test
  public encryptAndDecryptRoundTrip(): void {
    const encrypted: string = Encryption.encrypt('sensitive-value', 'my-secret');
    expect(encrypted).to.not.equal('sensitive-value');
    expect(Encryption.isPayload(encrypted)).to.be.true;
    expect(Encryption.decrypt(encrypted, 'my-secret')).to.equal('sensitive-value');
  }

  @test
  public encryptUsesRandomIv(): void {
    const first: string = Encryption.encrypt('same-value', 'my-secret');
    const second: string = Encryption.encrypt('same-value', 'my-secret');
    expect(first).to.not.equal(second);
    expect(Encryption.decrypt(first, 'my-secret')).to.equal('same-value');
    expect(Encryption.decrypt(second, 'my-secret')).to.equal('same-value');
  }

  @test
  public isPayloadRejectsNonPayloads(): void {
    expect(Encryption.isPayload('plaintext')).to.be.false;
    expect(Encryption.isPayload('abc.def.ghi')).to.be.false;
    expect(Encryption.isPayload('')).to.be.false;
  }

  @test
  public decryptRejectsInvalidPayloadAndWrongSecret(): void {
    const encrypted: string = Encryption.encrypt('secret-data', 'right-secret');
    expect(() => Encryption.decrypt('not-a-payload', 'right-secret')).to.throw('Value is not an encrypted payload.');
    expect(() => Encryption.decrypt(encrypted, 'wrong-secret')).to.throw();
  }

  @test
  public requiresNonEmptySecret(): void {
    expect(() => Encryption.encrypt('value', '')).to.throw('An encryption secret is required for @encrypt attributes.');
  }
}

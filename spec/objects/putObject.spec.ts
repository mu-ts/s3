import { expect } from 'chai';
import { suite, test } from '@testdeck/mocha';

import { bucket, encrypt, id, ignore, putObject } from '../../src';
import { Client } from '../../src/guts/Client';
import { FieldCipher } from '../../src/guts/FieldCipher';
import { Serializer } from '../../src/guts/Serializer';

class RecordingClient {
  public readonly commands: any[] = [];

  public async send(command: any): Promise<any> {
    this.commands.push(command);
    return Promise.resolve({});
  }

  public getSerializer(): Serializer {
    return new Serializer();
  }
}

@suite
export class PutObjectSpec {
  @test
  public async encryptsAndOmitsIgnoredFields(): Promise<void> {
    @bucket('direct-put-users')
    class DirectPutUser {
      @id(() => 'direct-1')
      public id: string = '';

      @encrypt('direct-secret')
      public ssn: string = '';

      @ignore()
      public password: string = '';

      public name: string = '';
    }

    const client: RecordingClient = new RecordingClient();
    Client.instance = () => client as any as Client;

    const user: DirectPutUser = new DirectPutUser();
    user.ssn = '123-45-6789';
    user.password = 's3cret';
    user.name = 'Ada';
    await putObject(user);

    const body: Record<string, string> = JSON.parse(String(client.commands[0].input.Body));
    expect(body.name).to.equal('Ada');
    expect(body.id).to.equal('direct-1');
    expect(body).to.not.have.property('password');
    expect(body.ssn).to.not.equal('123-45-6789');
    expect(FieldCipher.decrypt('direct-secret', 'ssn', body.ssn)).to.equal('123-45-6789');
  }

  @test
  public async subclassSaveUsesInheritedRules(): Promise<void> {
    @bucket('parent-put-users')
    class ParentPutUser {
      @encrypt('parent-secret')
      public ssn: string = '';

      @ignore()
      public draft: string = '';

      public name: string = '';
    }

    @bucket('child-put-users')
    class ChildPutUser extends ParentPutUser {
      @encrypt('badge-secret')
      public badge: string = '';
    }

    const client: RecordingClient = new RecordingClient();
    Client.instance = () => client as any as Client;

    const employee: ChildPutUser = new ChildPutUser();
    employee.ssn = '123-45-6789';
    employee.badge = 'badge-1';
    employee.draft = 'do-not-save';
    employee.name = 'Ada';
    await putObject(employee);

    const body: Record<string, string> = JSON.parse(String(client.commands[0].input.Body));
    expect(body.name).to.equal('Ada');
    expect(body).to.not.have.property('draft');
    expect(FieldCipher.decrypt('parent-secret', 'ssn', body.ssn)).to.equal('123-45-6789');
    expect(FieldCipher.decrypt('badge-secret', 'badge', body.badge)).to.equal('badge-1');
  }
}

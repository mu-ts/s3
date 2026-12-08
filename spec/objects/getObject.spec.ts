import { expect } from 'chai';
import { suite, test } from '@testdeck/mocha';
import { Readable } from 'stream';

import { bucket, encrypt, getObject, id, ignore, putObject, tag } from '../../src';
import { Client } from '../../src/guts/Client';
import { FieldCipher } from '../../src/guts/FieldCipher';
import { Serializer } from '../../src/guts/Serializer';

class RecordingClient {
  public readonly commands: any[] = [];

  constructor(private readonly output: any = {}) {}

  public async send(command: any): Promise<any> {
    this.commands.push(command);
    return Promise.resolve(typeof this.output === 'function' ? this.output(command) : this.output);
  }

  public getSerializer(): Serializer {
    return new Serializer();
  }
}

@suite
export class GetObjectSpec {
  @test
  public async reloadedObjectKeepsFieldRulesOnSave(): Promise<void> {
    @bucket('reload-users')
    class ReloadUser {
      @id(() => 'reload-1')
      public id: string = '';

      @encrypt('reload-secret')
      public ssn: string = '';

      @ignore()
      public password: string = '';

      @tag()
      public group: string = '';

      public name: string = '';
    }

    const writer: RecordingClient = new RecordingClient();
    Client.instance = () => writer as any as Client;

    const user: ReloadUser = new ReloadUser();
    user.ssn = '123-45-6789';
    user.password = 's3cret';
    user.group = 'admins';
    user.name = 'Ada';
    await putObject(user);

    const saved: { Body: string, Metadata: Record<string, string> } = writer.commands[0].input;
    const stored: Record<string, string> = JSON.parse(String(saved.Body));
    expect(stored).to.not.have.property('password');
    expect(stored.ssn).to.not.equal('123-45-6789');
    stored.password = 's3cret';

    Client.instance = () => new RecordingClient({
      Body: Readable.from([JSON.stringify(stored)]),
      Metadata: saved.Metadata,
    }) as any as Client;

    const loaded: ReloadUser | undefined = await getObject<ReloadUser>('reload-1', ReloadUser);
    expect(loaded).to.be.instanceOf(ReloadUser);
    expect(loaded!.ssn).to.equal('123-45-6789');
    expect(loaded!.name).to.equal('Ada');
    expect(loaded!.group).to.equal('admins');
    expect(loaded!.password).to.equal('');

    // @ts-ignore a bucket name resolves through the class stored at registration
    const byName: ReloadUser | undefined = await getObject<ReloadUser>('reload-1', 'reload-users');
    expect(byName).to.be.instanceOf(ReloadUser);
    expect(byName!.ssn).to.equal('123-45-6789');
    expect(byName!.password).to.equal('');

    loaded!.password = 's3cret';
    loaded!.ssn = '999-00-0000';
    const rewrite: RecordingClient = new RecordingClient();
    Client.instance = () => rewrite as any as Client;
    await putObject(loaded!);

    const resaved: Record<string, string> = JSON.parse(String(rewrite.commands[0].input.Body));
    expect(resaved).to.not.have.property('password');
    expect(resaved.ssn).to.not.equal('999-00-0000');
    expect(FieldCipher.decrypt('reload-secret', 'ssn', resaved.ssn)).to.equal('999-00-0000');
  }

  @test
  public async subclassReloadKeepsItsOwnFieldRules(): Promise<void> {
    @bucket('shared-people')
    class SharedPerson {
      @id(() => 'person-1')
      public id: string = '';

      @encrypt('person-secret')
      public ssn: string = '';

      @ignore()
      public note: string = '';

      public name: string = '';
    }

    @bucket('shared-people')
    class SharedEmployee extends SharedPerson {
      @encrypt('employee-secret')
      public badge: string = '';
    }

    const writer: RecordingClient = new RecordingClient();
    Client.instance = () => writer as any as Client;

    const employee: SharedEmployee = new SharedEmployee();
    employee.ssn = '123-45-6789';
    employee.badge = 'badge-1';
    employee.note = 'do-not-save';
    employee.name = 'Ada';
    await putObject(employee);

    const stored: Record<string, string> = JSON.parse(String(writer.commands[0].input.Body));
    stored.note = 'do-not-save';
    Client.instance = () => new RecordingClient({
      Body: Readable.from([JSON.stringify(stored)]),
      Metadata: {},
    }) as any as Client;

    const loaded: SharedEmployee | undefined = await getObject<SharedEmployee>('person-1', SharedEmployee);
    expect(loaded).to.be.instanceOf(SharedEmployee);
    expect(loaded!.ssn).to.equal('123-45-6789');
    expect(loaded!.badge).to.equal('badge-1');
    expect(loaded!.note).to.equal('');

    loaded!.note = 'do-not-save';
    loaded!.badge = 'badge-2';
    const rewrite: RecordingClient = new RecordingClient();
    Client.instance = () => rewrite as any as Client;
    await putObject(loaded!);

    const resaved: Record<string, string> = JSON.parse(String(rewrite.commands[0].input.Body));
    expect(resaved).to.not.have.property('note');
    expect(FieldCipher.decrypt('person-secret', 'ssn', resaved.ssn)).to.equal('123-45-6789');
    expect(FieldCipher.decrypt('employee-secret', 'badge', resaved.badge)).to.equal('badge-2');
  }

  @test
  public async failedAuthenticationRejectsTheLoad(): Promise<void> {
    @bucket('failed-load-users')
    class FailedLoadUser {
      @encrypt('fail-secret')
      public ssn: string = '';
    }

    const stored: string = FieldCipher.encrypt('fail-secret', 'ssn', '123-45-6789');
    const parts: string[] = stored.split('.');
    parts[3] = (parts[3].charAt(0) === 'a' ? 'b' : 'a') + parts[3].slice(1);

    Client.instance = () => new RecordingClient({
      Body: Readable.from([JSON.stringify({ id: 'fail-1', ssn: parts.join('.') })]),
      Metadata: {},
    }) as any as Client;

    let thrown: unknown;
    try {
      await getObject('fail-1', FailedLoadUser);
    } catch (error: unknown) {
      thrown = error;
    }
    expect(thrown).to.be.instanceOf(Error);
    expect((thrown as Error).message).to.match(/authentic/i);
  }
}

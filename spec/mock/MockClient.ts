import { Serializer } from '../../src/guts/Serializer';

export class MockClient {
  public lastCommand: any;
  private readonly serializer: Serializer = new Serializer();

  constructor(private readonly output: any) {
  }

  public async send(command: any): Promise<any> {
    this.lastCommand = command;
    return Promise.resolve(this.output);
  }

  public getSerializer(): Serializer {
    return this.serializer;
  }
}
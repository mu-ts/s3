import { BucketRegistry } from './BucketRegistry';
import { FieldCipher } from './FieldCipher';
import { AttributeConfiguration } from './model/AttributeConfiguration';
import { Constructor } from './model/Constructor';

/**
 * Serializer that pays attention to the annotations provided to marshall the object
 * into a string that can be persisted.
 */
export class Serializer {
  private readonly dateRegex: RegExp;

  constructor() {
    this.dateRegex = new RegExp(/(\d{4})(?:-?W(\d+)(?:-?(\d+)D?)?|(?:-(\d+))?-(\d+))(?:[T ](\d+):(\d+)(?::(\d+)(?:\.(\d+))?)?)?(?:Z(-?\d*))?/g);
  }

  /**
   * 
   * @param object To be serialized
   * @param clazz to use for serialization instructions, defaults to the object's constructor.
   * @returns 
   */
  public serialize<T>(object: object, clazz?: Function | string): string {
    const definition: Function | undefined = typeof clazz === 'function' ? clazz : object.constructor;
    if (!definition) return JSON.stringify(object);

    let root: unknown;
    let rootSeen: boolean = false;

    return JSON.stringify(object, function (this: unknown, name: string, value: any) {
      if (!rootSeen) {
        rootSeen = true;
        root = value;
        return value;
      }
      if (this !== root) return value;

      const attributes: AttributeConfiguration = BucketRegistry.getAttributes(definition, name);

      if (attributes.ignored) return undefined;
      if (attributes.tag && !attributes.encrypted) return undefined;

      let newValue: any = value;

      /**
       * Encrypt the value.
       */
      if (attributes.encrypted && value !== undefined && value !== null) {
        if (typeof value !== 'string') throw new TypeError(`Encrypted attribute '${name}' must be a string.`);
        newValue = FieldCipher.encrypt(attributes.encryptSecret, name, value);
      }

      /**
       * Encode the current value, after encryption.
       */
      if (attributes.encoded && typeof newValue === 'string') {
        const algorithm: BufferEncoding = attributes.encoding || 'hex';
        newValue = Buffer.from(newValue, 'utf8').toString(algorithm);
      }

      return newValue;
    });
  }

  /**
   * Reverses the attribute handling applied by serialize() on an already parsed body:
   * ignored attributes are dropped, encoded attributes decoded and encrypted attributes
   * decrypted. A value that fails authentication throws.
   *
   * @param object parsed from a persisted body.
   * @param clazz to use for serialization instructions.
   */
  public restore<T>(object: T, clazz?: Function): T {
    if (!clazz || object === null || typeof object !== 'object' || Array.isArray(object)) return object;

    const restored: Record<string, unknown> = Object.fromEntries(Object.entries(object as Record<string, unknown>));

    for (const name of Object.keys(restored)) {
      const attributes: AttributeConfiguration = BucketRegistry.getAttributes(clazz, name);

      if (attributes.ignored) {
        delete restored[name];
        continue;
      }

      if (!attributes.encoded && !attributes.encrypted) continue;

      let value: unknown = restored[name];

      if (attributes.encoded && typeof value === 'string') {
        const algorithm: BufferEncoding = attributes.encoding || 'hex';
        const decoded: Buffer = Buffer.from(value, algorithm);
        /**
         * Bodies saved before encoding was applied hold the raw value; only decode
         * values that are valid output of the configured encoding.
         */
        if (decoded.toString(algorithm) === value) value = decoded.toString('utf8');
      }

      if (attributes.encrypted && value !== undefined && value !== null) {
        if (typeof value !== 'string') throw new TypeError(`Encrypted attribute '${name}' must be a string.`);
        value = FieldCipher.decrypt(attributes.encryptSecret, name, value);
      }

      restored[name] = value;
    }

    return restored as T;
  }

  /**
   *
   * @param body to de-serialize into an object.
   * @param collection (optional) that this object will belong to.
   */
  // @ts-ignore
  public deserialize<T>(_body: string | Buffer, clazz?: Constructor): T {

    const body: string =  typeof _body === 'string' ? _body : _body.toString('utf8');

    /**
     * When there is no class, just parse without any interpretation.
     */
    if (!clazz) return JSON.parse(body);

    const restored: Record<string, unknown> = this.restore(JSON.parse(body), clazz);
    if (restored === null || typeof restored !== 'object') return restored as T;

    /**
     * If the value is a string and it matches date, then parse and set as a Date object.
     */
    const reviver = (_name: string, value: any): any => typeof value === 'string' && this.dateRegex.test(value) ? new Date(value) : value;

    return Object.fromEntries(Object.entries(restored).map(([name, value]: [string, unknown]) => {
      const attributes: AttributeConfiguration = BucketRegistry.getAttributes(clazz, name);
      if (attributes.encoded || attributes.encrypted) return [name, value];
      return [name, JSON.parse(JSON.stringify(value), reviver)];
    })) as T;
  }
}

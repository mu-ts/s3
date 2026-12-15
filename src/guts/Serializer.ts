import { BucketRegistry } from './BucketRegistry';
import { Encryption } from './Encryption';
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
   * @param clazz to use for serialization instructions.
   * @returns 
   */
  public serialize<T>(object: object, clazz?: Function | string): string {
    const serialized: string = JSON.stringify(
      object,
      clazz && typeof clazz !== 'string' ? (name: string, value: any) => {
        /* Filter out redacted fields. */
        const attributes: AttributeConfiguration = BucketRegistry.getAttributes(clazz, name);

        if (attributes.ignored || attributes.tag) return undefined;
        
        let newValue: string = value;

        /**
         * Encrypt the value.
         */
        if (attributes.encrypted && value !== undefined && value !== null) {
          const plaintext: string = typeof value === 'string' ? value : JSON.stringify(value);
          newValue = Encryption.encrypt(plaintext, attributes.encryptSecret as string);
        }

        /**
         * Encode the current value.
         */
        if (attributes.encoded) {
          const algorithm: BufferEncoding = attributes.encoding || 'hex';
          newValue = Buffer.from(newValue, 'utf8').toString(algorithm);
        }

        return newValue;
      } : undefined,
      undefined
    );
    return serialized;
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

    const deserialized: T = JSON.parse(body, (name: string, value: any) => {
      /**
       * If the value is a string and it matches date, then parse and set as a Date object.
       */
      if (typeof value === 'string' && this.dateRegex.test(value)) return new Date(value);
      
      const attributes: AttributeConfiguration = BucketRegistry.getAttributes(clazz, name);

      let newValue: string = value;

      /**
       * If a value was encoded, decode it first.
       */
      if (attributes.encoded) {
        const algorithm: string = attributes.encoding || 'hex';
        newValue = Buffer.from(value, algorithm as BufferEncoding).toString('utf8');
      }

      /**
       * Decrypt an attribute, if it was encrypted.
       */
      if (attributes.encrypted && typeof newValue === 'string') {
        newValue = Encryption.decrypt(newValue, attributes.encryptSecret as string);
      }
      return newValue;
    }) as T;

    return deserialized;
  }
}

import { BucketRegistry } from "./BucketRegistry";
import { Diacritics } from "./Diacritics";
import { Encryption } from "./Encryption";
import { AttributeConfiguration } from "./model/AttributeConfiguration";

export class Tagged {
  private constructor() { }

  public static tags(object: any, clazz: Function): Record<string, string> {
    return Object.keys(object)
      .filter((key: string) => BucketRegistry.getAttributes(clazz, key).tag)
      .filter((key: string) => typeof object[key] === 'string')
      .map((key: string) => ({ [key]: this.value(object[key] as string, BucketRegistry.getAttributes(clazz, key)) }))
      .reduce((tags: Record<string, string>, pair: Record<string, string>) => ({ ...tags, ...pair }), {})
  }

  /**
   * Metadata is readable by anyone who can read the object, so encrypted attributes
   * are stored as ciphertext only.
   */
  private static value(value: string, attributes: AttributeConfiguration): string {
    if (attributes.encrypted) return Encryption.encrypt(value, attributes.encryptSecret as string);
    return Diacritics.remove(value);
  }
}

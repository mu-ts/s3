import { BucketRegistry } from "./BucketRegistry";
import { AttributeConfiguration } from "./model/AttributeConfiguration";
import { Diacritics } from "./Diacritics";

export class Tagged {
  private constructor() { }

  /**
   * Metadata is stored in the clear, so ignored and encrypted attributes are never tags.
   */
  public static tags(object: any, clazz: Function): Record<string, string> {
    return Object.keys(object)
      .filter((key: string) => {
        const attributes: AttributeConfiguration = BucketRegistry.getAttributes(clazz, key);
        return attributes.tag && !attributes.ignored && !attributes.encrypted;
      })
      .filter((key: string) => typeof object[key] === 'string')
      .map((key: string) => ({ [key]: Diacritics.remove(object[key] as string) }))
      .reduce((tags: Record<string, string>, pair: Record<string, string>) => ({ ...tags, ...pair }), {})
  }
}

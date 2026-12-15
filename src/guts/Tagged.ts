import { BucketRegistry } from "./BucketRegistry";
import { Diacritics } from "./Diacritics";

export class Tagged {
  private constructor() { }

  public static tags(object: any, clazz: Function): Record<string, string> {
    return Object.keys(object)
      .filter((key: string) => {
        const { tag, ignored } = BucketRegistry.getAttributes(clazz, key);
        return tag && !ignored;
      })
      .filter((key: string) => typeof object[key] === 'string')
      .map((key: string) => ({ [key]: Diacritics.remove(object[key] as string) }))
      .reduce((tags: Record<string, string>, pair: Record<string, string>) => ({ ...tags, ...pair }), {})
  }
}
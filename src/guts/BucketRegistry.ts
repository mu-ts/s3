import { Logger } from '../utils/Logger';
import { AttributeConfiguration } from './model/AttributeConfiguration';
import { Constructor } from './model/Constructor';
import { IDGenerator } from './model/IDGenerator';
import { UUIDV5 } from './model/UUIDV5';
interface ClazzRegistry {
  constructor?: Constructor;
  bucketName?: string;
  idAttribute?: string;
  idStrategy?: string | IDGenerator | UUIDV5;
  attributes: Record<string, AttributeConfiguration>;
}

/**
 * Configuration is recorded against the class that declared it and resolved by walking
 * the prototype chain, so subclasses inherit bucket, id, and attribute rules from their
 * ancestors. Entries are keyed by constructor identity, not by name, so two classes that
 * share a name never share rules.
 */
export class BucketRegistry {
  private static _instance: BucketRegistry;

  private readonly ledger: Map<Function, ClazzRegistry>;

  private constructor() {
    this.ledger = new Map();
  }

  public static register(clazz: Function, bucket: string): void {
    Logger.trace('register() -->', { clazz, bucket });
    const registry: ClazzRegistry = this.registry(clazz);
    registry.bucketName = bucket;
    registry.constructor = clazz.constructor as Constructor;
    Logger.trace('register() <--', { registry });
  }

  public static getClazz(bucketName: string): Constructor | undefined {
    Logger.trace('getClazz()', { bucketName });
    for (const [clazz, registry] of this.instance().ledger) {
      if (this.getBucketName(clazz) !== bucketName) continue;
      Logger.trace('getClazz()', { registry });
      return registry.constructor!;
    }
    return undefined;
  }

  public static getBucketName(clazz: Function | string): string {
    Logger.trace('getBucketName()', { type: typeof clazz, clazz });
    if (typeof clazz === 'string') return clazz;
    const declared: ClazzRegistry | undefined = this.lineage(clazz)
      .map((ancestor: Function) => this.instance().ledger.get(ancestor))
      .find((registry: ClazzRegistry | undefined) => registry?.bucketName !== undefined);
    Logger.trace('getBucketName()', { registry: declared });
    return declared ? declared.bucketName! : this.displayName(clazz);
  }

  public static setAttributes(clazz: Function, attributeName: string, values: AttributeConfiguration): void {
    Logger.trace('setAttributes()', { clazz, attributeName, values });
    const registry: ClazzRegistry = this.registry(clazz);
    const attribute: AttributeConfiguration = registry.attributes[attributeName] || {};
    registry.attributes[attributeName] = { ...attribute, ...values };
  }

  public static getAttributes(clazz: Function, attributeName: string): AttributeConfiguration {
    Logger.trace('getAttributes()', { clazz, attributeName });
    const merged: AttributeConfiguration = this.lineage(clazz)
      .reverse()
      .map((ancestor: Function) => this.instance().ledger.get(ancestor)?.attributes[attributeName])
      .reduce((merged: AttributeConfiguration, attribute?: AttributeConfiguration) => ({ ...merged, ...attribute }), {});
    /**
     * ignored and encrypted outrank tag. A merged tag would drop the value before
     * encryption and copy the original string into object metadata.
     */
    if (merged.ignored || merged.encrypted) delete merged.tag;
    return merged;
  }

  public static setId(clazz: Function, attributeName: string, config: string | IDGenerator | UUIDV5) {
    const registry: ClazzRegistry = this.registry(clazz);
    registry.idAttribute = attributeName;
    registry.idStrategy = config;
  }

  public static getId(clazz: Function): { attribute: string, strategy?: string | IDGenerator | UUIDV5 } {
    const declared: ClazzRegistry | undefined = this.lineage(clazz)
      .map((ancestor: Function) => this.instance().ledger.get(ancestor))
      .find((registry: ClazzRegistry | undefined) => registry?.idAttribute !== undefined);
    return {
      attribute: declared ? declared.idAttribute! : 'id',
      strategy: declared ? declared.idStrategy : 'uuid',
    }
  }

  private static registry(clazz: Function | Constructor): ClazzRegistry {
    Logger.trace('registry() -->', { clazz });
    const owner: Function = this.owner(clazz);
    if (!this.instance().ledger.has(owner)) this.instance().ledger.set(owner, { attributes: {} } as ClazzRegistry);
    Logger.trace('registry() <--', { [this.displayName(owner)]: this.instance().ledger.get(owner) });
    return this.instance().ledger.get(owner)!;
  }

  /**
   * Class decorators receive the constructor while property decorators receive the
   * prototype, so both are normalized to the constructor.
   */
  private static owner(clazz: Function | object): Function {
    return typeof clazz === 'function' ? clazz : clazz.constructor;
  }

  private static displayName(clazz: Function | object): string {
    return this.owner(clazz).name || this.owner(clazz).constructor.name;
  }

  /**
   * @returns the class followed by each of its ancestors, nearest first.
   */
  private static lineage(clazz: Function | object): Function[] {
    const chain: Function[] = [];
    let current: Function | null = this.owner(clazz);
    while (typeof current === 'function' && current !== Function.prototype && current !== Object) {
      chain.push(current);
      current = Object.getPrototypeOf(current);
    }
    return chain;
  }

  private static instance() {
    if (this._instance) return this._instance;
    this._instance = new BucketRegistry();
    return this._instance;
  }
}

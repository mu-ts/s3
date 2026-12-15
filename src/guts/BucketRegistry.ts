import { Logger } from '../utils/Logger';
import { AttributeConfiguration } from './model/AttributeConfiguration';
import { Constructor } from './model/Constructor';
import { IDGenerator } from './model/IDGenerator';
import { UUIDV5 } from './model/UUIDV5';
interface ClazzRegistry {
  constructor?: Constructor;
  bucketName: string;
  idAttribute: string;
  idStrategy: string | IDGenerator | UUIDV5;
  attributes: Record<string, AttributeConfiguration>;
}

export class BucketRegistry {
  private static _instance: BucketRegistry;

  private readonly ledger: Record<string, ClazzRegistry>;

  private constructor() {
    this.ledger = {};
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
    const clazz: string | undefined = Object.keys(this.instance().ledger).find((key: string) => this.instance().ledger[key].bucketName === bucketName );
    Logger.trace('getClazz()', { clazz });
    if (!clazz) return undefined;
    const registry: ClazzRegistry = this.instance().ledger[clazz];
    Logger.trace('getClazz()', { registry });
    return registry.constructor!;
  }

  public static getBucketName(clazz: Function | string): string {
    Logger.trace('getBucketName()', { type: typeof clazz, clazz });
    if (typeof clazz === 'string') return clazz;
    const registry: ClazzRegistry = this.registry(clazz);
    Logger.trace('getBucketName()', { registry });
    return registry.bucketName;
  }

  public static setAttributes(clazz: Function, attributeName: string, values: AttributeConfiguration): void {
    Logger.trace('setAttributes()', { clazz, attributeName, values });
    const registry: ClazzRegistry = this.registry(clazz);
    const attribute: AttributeConfiguration = registry.attributes[attributeName] || {};
    registry.attributes[attributeName] = { ...attribute, ...values };
  }

  public static getAttributes(clazz: Function, attributeName: string): AttributeConfiguration {
    Logger.trace('getAttributes()', { clazz, attributeName });
    const registry: ClazzRegistry = this.registry(clazz);
    let attribute: AttributeConfiguration = registry.attributes[attributeName] || {};

    /**
     * Decorators register against the declaring class, so a subclass must also
     * honor attribute configuration declared on its ancestors.
     */
    let parent: unknown = typeof clazz === 'function' ? Object.getPrototypeOf(clazz) : undefined;
    while (typeof parent === 'function' && parent !== Function.prototype) {
      const inherited: AttributeConfiguration | undefined = this.instance().ledger[parent.name]?.attributes[attributeName];
      if (inherited) attribute = { ...inherited, ...attribute };
      parent = Object.getPrototypeOf(parent);
    }

    return attribute;
  }

  public static setId(clazz: Function, attributeName: string, config: string | IDGenerator | UUIDV5) {
    const registry: ClazzRegistry = this.registry(clazz);
    registry.idAttribute = attributeName;
    registry.idStrategy = config;
  }

  public static getId(clazz: Function): { attribute: string, strategy?: string | IDGenerator | UUIDV5 } {
    const registry: ClazzRegistry = this.registry(clazz);
    const { idAttribute , idStrategy } = registry;
    return {
      attribute: idAttribute,
      strategy: idStrategy,
    }
  }

  private static registry(clazz: Function | Constructor): ClazzRegistry {
    Logger.trace('registry() -->', { clazz });
    let name: string = clazz.name || clazz.constructor.name;
    if (name === 'Function') name = clazz.constructor.name;
    if (!this.instance().ledger[name]) this.instance().ledger[name] = {
      bucketName: name, 
      attributes: {}, 
      idAttribute: 'id', 
      idStrategy: 'uuid'
    } as ClazzRegistry;
    Logger.trace('registry() <--', { [name]: this.instance().ledger[name] });
    return this.instance().ledger[name];
  }

  private static instance() {
    if (this._instance) return this._instance;
    this._instance = new BucketRegistry();
    return this._instance;
  }
}


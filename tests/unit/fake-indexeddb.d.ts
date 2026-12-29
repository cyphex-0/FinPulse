declare module 'fake-indexeddb' {
  export class IDBFactory {
    open(...args: readonly unknown[]): unknown;
    deleteDatabase(...args: readonly unknown[]): unknown;
    cmp(...args: readonly unknown[]): number;
  }

  export const IDBKeyRange: {
    bound(...args: readonly unknown[]): unknown;
    lowerBound(...args: readonly unknown[]): unknown;
    upperBound(...args: readonly unknown[]): unknown;
    only(...args: readonly unknown[]): unknown;
  };
}

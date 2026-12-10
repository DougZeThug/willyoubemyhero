// A fresh in-memory IndexedDB per test: card-collection and active-run cache their database,
// so reset modules and swap the factory. The subpath's typings are unexported; the import works.
// @ts-expect-error -- see above
import FDBFactory from "fake-indexeddb/lib/FDBFactory";

/** Point `globalThis.indexedDB` at an empty database. */
export function resetIndexedDB() {
  globalThis.indexedDB = new FDBFactory() as IDBFactory;
}

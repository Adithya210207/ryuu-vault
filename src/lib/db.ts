/** Small IndexedDB wrapper: everything Ryuu knows about the library lives on this device. */

const STORES = ['items', 'texts', 'thumbs', 'threads', 'misc', 'phone'] as const
export type Store = (typeof STORES)[number]

let opening: Promise<IDBDatabase> | undefined

function open(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const req = indexedDB.open('ryuu-downloader', 3)
    req.onupgradeneeded = () => STORES.filter((s) => !req.result.objectStoreNames.contains(s)).forEach((s) => req.result.createObjectStore(s))
    // A newer page may have to change the library's form; an old one must not be in its way.
    req.onsuccess = () => { req.result.onversionchange = () => { req.result.close(); opening = undefined }; resolve(req.result) }
    req.onerror = () => { opening = undefined; reject(req.error) }
  })
  return opening
}

async function run<T>(store: Store, mode: IDBTransactionMode, work: (s: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const tx = db.transaction(store, mode)
    const req = work(tx.objectStore(store))
    tx.oncomplete = () => resolve(req.result)
    tx.onabort = tx.onerror = () => reject(tx.error ?? req.error)
  })
}

export const db = {
  get: <T>(store: Store, key: string) => run<T | undefined>(store, 'readonly', (s) => s.get(key)),
  put: (store: Store, key: string, value: unknown) => run(store, 'readwrite', (s) => s.put(value, key)),
  all: <T>(store: Store) => run<T[]>(store, 'readonly', (s) => s.getAll()),
  remove: (store: Store, key: string) => run(store, 'readwrite', (s) => s.delete(key)),
}

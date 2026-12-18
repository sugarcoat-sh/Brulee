/**
 * Minimal IndexedDB key-value store (rule 3: IndexedDB, not localStorage).
 * Only ciphertext and non-secret metadata are ever written here.
 */
const DB_NAME = 'brulee'
const STORE = 'kv'

let opening: Promise<IDBDatabase> | null = null

function db(): Promise<IDBDatabase> {
  opening ??= new Promise((resolve, reject) => {
    const request = indexedDB.open(DB_NAME, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
  return opening
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const tx = (await db()).transaction(STORE, mode)
  const request = action(tx.objectStore(STORE))
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve(request.result)
    tx.onerror = () => reject(tx.error)
    tx.onabort = () => reject(tx.error)
  })
}

export const idbGet = <T>(key: string) => run('readonly', s => s.get(key)) as Promise<T | undefined>
export const idbSet = (key: string, value: unknown) => run('readwrite', s => s.put(value, key)).then(() => undefined)
export const idbDelete = (key: string) => run('readwrite', s => s.delete(key)).then(() => undefined)

/** Asks the browser not to evict our data. Eviction would only cost a retype. */
export function requestPersistence() {
  void navigator.storage?.persist?.().catch(() => false)
}

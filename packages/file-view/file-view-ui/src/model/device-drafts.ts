/** Keeps drafts on this device, each under a key. What is given back is what was put, copied. */
export type DeviceDrafts = Readonly<{
  /** Nothing kept answers undefined. Rejects when this device cannot say. */
  read: (key: string) => Promise<unknown>
  /** What is under `gone` is taken away in the same write: either all of it is done or none. */
  write: (key: string, draft: unknown, gone: readonly string[]) => Promise<void>
  remove: (keys: readonly string[]) => Promise<void>
  identities: () => Promise<readonly string[]>
}>

/** Several at once as well: all of it is done or none. */
export type KeyedStore = DeviceDrafts &
  Readonly<{
    writeAll: (
      entries: readonly (readonly [key: string, value: unknown])[],
      gone: readonly string[],
    ) => Promise<void>
  }>

/** What one person has of them. Nobody finds, changes or counts the drafts of another. */
export function draftsOf(device: DeviceDrafts, person: string): DeviceDrafts {
  const own = JSON.stringify([person])
  const ownOf = (identities: readonly string[]) => identities.map(identity => own + identity)
  return {
    read: identity => device.read(own + identity),
    write: (identity, draft, gone) => device.write(own + identity, draft, ownOf(gone)),
    remove: identities => device.remove(ownOf(identities)),
    identities: async () =>
      (await device.identities())
        .filter(key => key.startsWith(own))
        .map(key => key.slice(own.length)),
  }
}

const STORE = 'drafts'

const settled = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error ?? new Error('the request failed'))
  })

const committed = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve()
    transaction.onabort = () => reject(transaction.error ?? new Error('the write was given up'))
  })

/** Drafts in a database of the browser. It opens on first use, and again after it failed or was closed. */
export function databaseDrafts(factory: IDBFactory, name: string): KeyedStore {
  let opening: Promise<IDBDatabase> | null = null
  const open = (): Promise<IDBDatabase> => {
    if (opening !== null) return opening
    const request = factory.open(name, 1)
    request.onupgradeneeded = () => request.result.createObjectStore(STORE)
    const forget = () => {
      opening = null
    }
    opening = settled(request).then(database => {
      database.onclose = forget
      database.onversionchange = () => {
        forget()
        database.close()
      }
      return database
    })
    opening.catch(forget)
    return opening
  }
  const reading = async <T>(ask: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> =>
    settled(ask((await open()).transaction(STORE).objectStore(STORE)))
  const writing = async (change: (store: IDBObjectStore) => void): Promise<void> => {
    const transaction = (await open()).transaction(STORE, 'readwrite', { durability: 'strict' })
    change(transaction.objectStore(STORE))
    return committed(transaction)
  }
  const writeAll: KeyedStore['writeAll'] = (entries, gone) =>
    writing(store => {
      for (const each of gone) store.delete(each)
      for (const [key, value] of entries) store.put(value, key)
    })
  return {
    read: key => reading(store => store.get(key)),
    write: (key, draft, gone) => writeAll([[key, draft]], gone),
    remove: keys => writeAll([], keys),
    writeAll,
    identities: async () => (await reading(store => store.getAllKeys())).map(String),
  }
}

/** Keeps drafts on this device, each under a key. What is given back is what was put, copied. */
export type DeviceDrafts = Readonly<{
  /** Nothing kept answers undefined. Rejects when this device cannot say. */
  read: (key: string) => Promise<unknown>
  write: (key: string, draft: unknown) => Promise<void>
  remove: (key: string) => Promise<void>
  identities: () => Promise<readonly string[]>
}>

/** What one person has of them. Nobody finds, changes or counts the drafts of another. */
export function draftsOf(device: DeviceDrafts, person: string): DeviceDrafts {
  const own = JSON.stringify([person])
  return {
    read: identity => device.read(own + identity),
    write: (identity, draft) => device.write(own + identity, draft),
    remove: identity => device.remove(own + identity),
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
export function databaseDrafts(factory: IDBFactory, name: string): DeviceDrafts {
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
  return {
    read: key => reading(store => store.get(key)),
    write: (key, draft) => writing(store => store.put(draft, key)),
    remove: key => writing(store => store.delete(key)),
    identities: async () => (await reading(store => store.getAllKeys())).map(String),
  }
}

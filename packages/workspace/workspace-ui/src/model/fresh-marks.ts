import type { ClientOf } from '@omne-harness/sdk/core'
import type { WorkspaceProtocol } from '@omne-harness/workspace-protocol'
import { isIn } from './change-names.ts'
import type { FileAt } from './file-reads.ts'
import type { WatchedInstance } from './file-watch.ts'
import { FRESH_KEPT, freshAfter, freshWithout, type Fresh, type FreshFiles } from './fresh-files.ts'
import { Listeners } from './listeners.ts'
import { oneAtATime } from './one-at-a-time.ts'
import type { TextStore } from './tree-memory.ts'

type Client = Pick<ClientOf<WorkspaceProtocol>, 'read-changes'>

/** How far the changes of an instance were read here, and what of them is still fresh. */
type Read = Readonly<{ position: number; fresh: FreshFiles }>

const KEY = 'omne.workspace.fresh-files'
const INSTANCES_KEPT = 50
const KEPT_LENGTH = 500_000
const NOTHING: Read = { position: 0, fresh: new Map() }

/** One tenant is one person here, so what one has looked at says nothing of another. */
const keyOf = ({ tenant, workspace, instance }: WatchedInstance): string =>
  JSON.stringify([tenant, workspace, instance])

const isPosition = (value: unknown): value is number => Number.isSafeInteger(value)
const filesOf = (values: readonly unknown[]): readonly [string, Fresh][] =>
  values.flatMap(value => {
    if (!Array.isArray(value)) return []
    const [path, position, version] = value as readonly unknown[]
    return typeof path === 'string' &&
      isPosition(position) &&
      (version === null || typeof version === 'string')
      ? [[path, { position, version, isNew: false }]]
      : []
  })

function readOf(value: unknown): readonly [string, Read][] {
  if (!Array.isArray(value)) return []
  const [key, position, files] = value as readonly unknown[]
  return typeof key === 'string' && isPosition(position) && Array.isArray(files)
    ? [[key, { position, fresh: new Map(filesOf(files).slice(-FRESH_KEPT)) }]]
    : []
}

function remembered(store: TextStore): readonly [string, Read][] {
  try {
    const read: unknown = JSON.parse(store.getItem(KEY) ?? '[]')
    return Array.isArray(read) ? read.flatMap(readOf) : []
  } catch {
    return []
  }
}

function textOf(reads: ReadonlyMap<string, Read>): string {
  const kept = [...reads]
    .slice(-INSTANCES_KEPT)
    .map(([key, { position, fresh }]) =>
      JSON.stringify([
        key,
        position,
        [...fresh].map(([path, was]) => [path, was.position, was.version]),
      ]),
    )
  while (kept.length > 1 && kept.reduce((sum, each) => sum + each.length, 0) > KEPT_LENGTH)
    kept.shift()
  return `[${kept.join(',')}]`
}

/** Which files others changed that the person has not looked at on this device: what the record of an instance says,
 *  less what was looked at. How far that record was read is kept with it, so that it is only read on. */
export class FreshMarks {
  readonly told = new Listeners()
  readonly #client: Client
  readonly #store: (() => TextStore) | undefined
  readonly #reads: Map<string, Read>
  readonly #reading = new Map<string, () => Promise<void>>()

  constructor(client: Client, store?: () => TextStore) {
    this.#client = client
    this.#store = store
    this.#reads = new Map(this.#stored(remembered) ?? [])
  }

  of(at: WatchedInstance): FreshFiles {
    return this.#read(at).fresh
  }

  isNew(file: FileAt, position: number): boolean {
    const was = this.of(file.at).get(file.path)
    return was?.position === position && was.isNew
  }

  drawn(file: FileAt, position: number): void {
    if (!this.isNew(file, position)) return
    const { fresh, ...read } = this.#read(file.at)
    const was = fresh.get(file.path)
    if (was !== undefined)
      this.#put(file.at, {
        ...read,
        fresh: new Map([...fresh, [file.path, { ...was, isNew: false }]]),
      })
  }

  /** Learns of what was changed since. What cannot be read now is read the next time. */
  readOn(at: WatchedInstance): Promise<void> {
    const key = keyOf(at)
    const read = this.#reading.get(key) ?? oneAtATime(() => this.#follow(at))
    this.#reading.set(key, read)
    return read()
  }

  /** The person looks at it. A change that was made by then and not heard of yet is looked at too. */
  async look(file: FileAt): Promise<void> {
    this.seen(file)
    await this.readOn(file.at)
    this.seen(file)
  }

  seen({ at, path }: FileAt): void {
    this.#leaveOut(at, each => each === path)
  }

  async saved({ at, path }: FileAt, version: string): Promise<void> {
    await this.readOn(at)
    this.#leaveOut(at, (each, was) => each === path && was.version === version)
  }

  gone({ at, path }: FileAt): void {
    this.#leaveOut(at, each => isIn(each, path))
  }

  #leaveOut(at: WatchedInstance, isOut: Parameters<typeof freshWithout>[1]): void {
    const before = this.#read(at)
    this.#put(at, { ...before, fresh: freshWithout(before.fresh, isOut) })
    this.#sayUnless(at, before)
  }

  #read(at: WatchedInstance): Read {
    return this.#reads.get(keyOf(at)) ?? NOTHING
  }

  async #follow(at: WatchedInstance): Promise<void> {
    const before = this.#read(at)
    for (let isAll = false; !isAll;) {
      const { position: after } = this.#read(at)
      const answer = await this.#client['read-changes']({ ...at, after }).catch(() => null)
      if (answer?.outcome !== 'succeeded') break
      const { changes, position } = answer.body
      this.#put(at, { position, fresh: freshAfter(this.#read(at).fresh, changes) })
      isAll = answer.body.isAll || position <= after
    }
    this.#sayUnless(at, before)
  }

  #put(at: WatchedInstance, now: Read): void {
    const { position, fresh } = this.#read(at)
    if (now.position === position && now.fresh === fresh) return
    this.#reads.delete(keyOf(at))
    this.#reads.set(keyOf(at), now)
  }

  #sayUnless(at: WatchedInstance, before: Read): void {
    if (this.#read(at) === before) return
    this.#stored(store => store.setItem(KEY, textOf(this.#reads)))
    this.told.tell()
  }

  #stored<T>(use: (store: TextStore) => T): T | undefined {
    try {
      return this.#store === undefined ? undefined : use(this.#store())
    } catch {
      return undefined
    }
  }
}

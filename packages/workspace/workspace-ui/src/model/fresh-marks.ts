import type { ClientOf } from '@omne-harness/sdk/core'
import type {
  WorkspaceProtocol,
  WorkspaceRecordedChangeBody,
} from '@omne-harness/workspace-protocol'
import { isIn, type Move } from './change-names.ts'
import type { FileAt } from './file-reads.ts'
import type { WatchedInstance } from './file-watch.ts'
import { FRESH_KEPT, freshAfter, freshWithout, type Fresh, type FreshFiles } from './fresh-files.ts'
import { Listeners } from './listeners.ts'
import { oneAtATime } from './one-at-a-time.ts'
import type { TextStore } from './tree-memory.ts'

type Client = Pick<ClientOf<WorkspaceProtocol>, 'read-changes'>

/** Hears of every change before it counts as read. `isPast`: nothing of the instance was read here before. */
export type HearChanges = (
  at: WatchedInstance,
  changes: readonly WorkspaceRecordedChangeBody[],
  isPast: boolean,
) => Promise<void> | void

/** How far the changes of an instance were read here, what of them is still fresh, and whether some had no record. */
type Read = Readonly<{ position: number; fresh: FreshFiles; hasGap: boolean }>

const KEY = 'omne.workspace.fresh-files'
const INSTANCES_KEPT = 50
const KEPT_LENGTH = 500_000
const NOTHING: Read = { position: 0, fresh: new Map(), hasGap: false }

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
  const [key, position, files, hasGap] = value as readonly unknown[]
  return typeof key === 'string' && isPosition(position) && Array.isArray(files)
    ? [
        [
          key,
          {
            position,
            fresh: new Map(filesOf(files).slice(-FRESH_KEPT)),
            hasGap: hasGap === true,
          },
        ],
      ]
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
    .map(([key, { position, fresh, hasGap }]) =>
      JSON.stringify([
        key,
        position,
        [...fresh].map(([path, was]) => [path, was.position, was.version]),
        hasGap,
      ]),
    )
  while (kept.length > 1 && kept.reduce((sum, each) => sum + each.length, 0) > KEPT_LENGTH)
    kept.shift()
  return `[${kept.join(',')}]`
}

/** Which files others changed that the person has not looked at on this device: what the record says, less those. */
export class FreshMarks {
  readonly told = new Listeners()
  readonly #client: Client
  readonly #store: (() => TextStore) | undefined
  readonly #reads: Map<string, Read>
  readonly #reading = new Map<string, () => Promise<void>>()
  readonly #hear: HearChanges
  readonly #known: Set<string>

  constructor(client: Client, store?: () => TextStore, hear: HearChanges = () => undefined) {
    this.#client = client
    this.#store = store
    this.#hear = hear
    this.#reads = new Map(this.#stored(remembered) ?? [])
    this.#known = new Set(this.#reads.keys())
  }

  of(at: WatchedInstance): FreshFiles {
    return this.#read(at).fresh
  }

  hasGap(at: WatchedInstance): boolean {
    return this.#read(at).hasGap
  }

  putGapAway(at: WatchedInstance): void {
    const before = this.#read(at)
    this.#put(at, { ...before, hasGap: false })
    this.#sayUnless(at, before)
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

  moved(at: WatchedInstance, { from, to }: Move): void {
    const before = this.#read(at)
    const files = [{ kind: 'moved', from, path: to }] as const
    const change = { position: before.position, by: { kind: 'person' }, files } as const
    this.#put(at, { ...before, fresh: freshAfter(before.fresh, [change]) })
    this.#sayUnless(at, before)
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
    const isPast = !this.#known.has(keyOf(at))
    for (let isAll = false; !isAll;) {
      const { position: after } = this.#read(at)
      const answer = await this.#client['read-changes']({ ...at, after }).catch(() => null)
      if (answer?.outcome !== 'succeeded') break
      const { changes, position, isWhole } = answer.body
      if (changes.length > 0) await this.#hear(at, changes, isPast)
      const { fresh, hasGap } = this.#read(at)
      const isEmptyPlaceCrossed = !isWhole && position > after
      this.#put(at, {
        position,
        fresh: freshAfter(fresh, changes),
        hasGap: hasGap || isEmptyPlaceCrossed,
      })
      isAll = answer.body.isAll || position <= after
      if (isAll) this.#known.add(keyOf(at))
    }
    this.#sayUnless(at, before)
  }

  #put(at: WatchedInstance, now: Read): void {
    const { position, fresh, hasGap } = this.#read(at)
    if (now.position === position && now.fresh === fresh && now.hasGap === hasGap) return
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

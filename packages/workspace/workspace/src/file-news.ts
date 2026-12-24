import { tenantCodec } from '@omne-harness/legal-identity'
import type {
  FileChange,
  FileNewsListener,
  InstanceId,
  WorkspaceFileNews,
} from '@omne-harness/workspace-contract'
import type { StoredChanges, StoreRead } from './store.ts'
import type { ChangeRecord } from './txn.ts'

/** One listener that fails does not keep the news from the others. */
function each(
  listeners: Iterable<FileNewsListener>,
  run: (listener: FileNewsListener) => void,
): void {
  for (const listener of listeners)
    try {
      run(listener)
    } catch {}
}

export type FileNewsFeed = WorkspaceFileNews &
  Readonly<{
    /** A change of this instance was recorded here. */
    recorded(instance: InstanceId): void
    close(): void
  }>

/** The changes recorded after a position; without one none, only where the record stands. */
export type ReadChanges = (
  instance: InstanceId,
  after: number | null,
) => Promise<StoreRead<StoredChanges>>

function changeOf({ tenant, by, files }: ChangeRecord): FileChange {
  const parsed = tenantCodec.parse(tenant)
  return {
    files: files.flatMap(file => (file.kind === 'moved' ? [file.from, file.path] : [file.path])),
    moved: files.flatMap(file =>
      file.kind === 'moved' ? [{ from: file.from, to: file.path }] : [],
    ),
    by: parsed.ok ? { tenant: parsed.value, name: by.name } : null,
  }
}

type Followed = {
  readonly listeners: Set<FileNewsListener>
  position: number | null
  isBehind: boolean
  reading: Promise<void> | null
}

/** Tells whoever listens in this process, each recorded change once and in the order of the record. */
export function createFileNews(read: ReadChanges): FileNewsFeed {
  const followed = new Map<InstanceId, Followed>()

  const tellAll = ({ listeners }: Followed, change: FileChange | null) =>
    each([...listeners], listener => listener.changed(change))

  async function readOn(instance: InstanceId, held: Followed): Promise<void> {
    while (held.isBehind) {
      held.isBehind = false
      const from = held.position
      const found = await read(instance, from).catch(() => null)
      if (found?.kind !== 'read') {
        tellAll(held, null)
        return
      }
      const { changes, latest, forgotten } = found.value
      held.position = changes.at(-1)?.position ?? latest
      // Whether it missed any before it knew where it stood, or since they were forgotten, cannot be told.
      if (from === null ? held.isBehind : from < forgotten) tellAll(held, null)
      for (const change of changes) tellAll(held, changeOf(change))
      if (from !== null && held.position < latest) held.isBehind = true
    }
  }

  function follow(instance: InstanceId, held: Followed): void {
    held.isBehind = true
    held.reading ??= readOn(instance, held).finally(() => {
      held.reading = null
      if (held.isBehind && held.listeners.size > 0) follow(instance, held)
    })
  }

  return {
    tell({ instance, change }) {
      const held = followed.get(instance)
      if (held !== undefined) tellAll(held, change)
    },
    recorded(instance) {
      const held = followed.get(instance)
      if (held !== undefined) follow(instance, held)
    },
    recordedElsewhere() {
      for (const [instance, held] of followed) follow(instance, held)
    },
    subscribe(instance, listener) {
      const held: Followed = followed.get(instance) ?? {
        listeners: new Set(),
        position: null,
        isBehind: false,
        reading: null,
      }
      const own = { ...listener }
      held.listeners.add(own)
      if (!followed.has(instance)) {
        followed.set(instance, held)
        follow(instance, held)
      }
      return () => {
        held.listeners.delete(own)
        if (held.listeners.size === 0 && followed.get(instance) === held) followed.delete(instance)
      }
    },
    close() {
      const left = [...followed.values()].flatMap(({ listeners }) => [...listeners])
      followed.clear()
      each(left, listener => listener.closed())
    },
  }
}

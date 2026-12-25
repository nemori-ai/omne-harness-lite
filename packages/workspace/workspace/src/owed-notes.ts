import type { InstanceId } from '@omne-harness/workspace-contract'
import type { FileNewsFeed } from './file-news.ts'
import type { WorkspaceStore } from './store.ts'
import type { UnrecordedChange } from './transactions/changes.ts'

export type OwedNote = UnrecordedChange & Readonly<{ instance: InstanceId }>

export type OwedNotesDependencies = Readonly<{
  store: Pick<WorkspaceStore, 'noteUnrecorded'>
  news: Pick<FileNewsFeed, 'recorded'>
  after: (ms: number, run: () => void) => () => void
  /** Told of what this process stops with and never noted. */
  diagnose: (found: string) => void
}>

export type OwedNotes = Readonly<{
  /** Ends after one try, and says whether it is noted; one that failed is tried again until it is or the process stops. */
  owe(change: OwedNote): Promise<boolean>
  /** One try, and nothing is owed when it failed. */
  note(change: OwedNote): Promise<boolean>
  owes(instance: InstanceId): boolean
  settle(instance: InstanceId): Promise<void>
  settleAll(): Promise<void>
  close(): Promise<void>
}>

const FIRST_WAIT_MS = 1_000
const LONGEST_WAIT_MS = 60_000

/** The changes made here that no record tells of and of which not even that could be noted, one for each instance. */
export function createOwedNotes({
  store,
  news,
  after,
  diagnose,
}: OwedNotesDependencies): OwedNotes {
  const owed = new Map<InstanceId, OwedNote>()
  const trying = new Map<InstanceId, Promise<boolean>>()
  let waitMs = FIRST_WAIT_MS
  let cancel: (() => void) | undefined
  let isClosed = false

  async function attempt(instance: InstanceId, change: OwedNote): Promise<boolean> {
    const answer = await store.noteUnrecorded(change).catch(() => null)
    if (answer?.kind !== 'committed') return false
    if (owed.get(instance) === change) owed.delete(instance)
    news.recorded(instance)
    const { value } = answer
    if (value.kind === 'recorded' && value.beside !== null) news.recorded(value.beside)
    return true
  }

  function settle(instance: InstanceId): Promise<boolean> {
    const change = owed.get(instance)
    if (change === undefined) return Promise.resolve(true)
    const running = trying.get(instance)
    if (running !== undefined) return running
    const begun = attempt(instance, change).finally(() => trying.delete(instance))
    trying.set(instance, begun)
    return begun
  }

  const settleAll = async () => void (await Promise.all([...owed.keys()].map(settle)))

  function plan(): void {
    if (owed.size === 0) {
      cancel?.()
      cancel = undefined
      waitMs = FIRST_WAIT_MS
    } else if (!isClosed) cancel ??= after(waitMs, () => void tryAgain())
  }

  async function tryAgain(): Promise<void> {
    cancel = undefined
    waitMs = Math.min(waitMs * 2, LONGEST_WAIT_MS)
    await settleAll()
    plan()
  }

  function giveUp(): void {
    for (const instance of owed.keys())
      diagnose(
        `files of ${instance} were changed, and nothing in its record says that one is missing`,
      )
    owed.clear()
  }

  return {
    async owe(change) {
      const { instance } = change
      owed.set(instance, change)
      await trying.get(instance)
      await settle(instance)
      const isNoted = !owed.has(instance)
      if (isClosed) giveUp()
      plan()
      return isNoted
    },
    note: change => attempt(change.instance, change),
    owes: instance => owed.has(instance),
    async settle(instance) {
      await settle(instance)
      plan()
    },
    async settleAll() {
      await settleAll()
      plan()
    },
    async close() {
      isClosed = true
      cancel?.()
      cancel = undefined
      await settleAll()
      giveUp()
    },
  }
}

import type { WorkspaceId } from '@omne-harness/legal-identity'
import {
  FILE_PAGES,
  relativePath,
  type ContentsAnswer,
  type InstanceAt,
  type InstanceId,
  type RelativePath,
  type WorkspaceContents,
} from '@omne-harness/workspace-contract'
import type { Root } from './instance-place.ts'
import { NameTree, seenFrom } from './name-tree.ts'

const RULES = '.gitignore'
const WALK_PAGE = 1_000
const LOOKS_AT_ONCE = 64
/** A change so near to a look has the same moment in some file systems. */
const SETTLE_MS = 2_000

export type Held = {
  readonly workspace: WorkspaceId
  readonly instance: InstanceId
  readonly start: RelativePath
  root: Root
  tree: NameTree
  /** There is no room to hold the names: each search walks over them. */
  isWalked: boolean
  isTooLarge: boolean
  isRead: boolean
  readonly rules: Map<RelativePath, number>
  readonly dirty: Set<RelativePath>
  isStale: boolean
  lookedOverMs: number
  readonly openings: string[]
  working: Promise<void> | null
  failure: unknown
  isDropped: boolean
  unsubscribe: () => void
}

export const newHeld = (
  { workspace, instance }: InstanceAt,
  start: RelativePath,
  root: Root,
): Held => ({
  workspace,
  instance,
  start,
  root,
  tree: new NameTree(start),
  isWalked: false,
  isTooLarge: false,
  isRead: false,
  rules: new Map(),
  dirty: new Set(),
  isStale: false,
  lookedOverMs: -Infinity,
  openings: [],
  working: null,
  failure: null,
  isDropped: false,
  unsubscribe: () => {},
})

export const hasWork = ({ isWalked, isDropped, failure, isRead, isStale, dirty }: Held): boolean =>
  !isWalked && !isDropped && failure === null && (!isRead || isStale || dirty.size > 0)

export const isWhole = (index: Held): boolean =>
  !index.isWalked && index.working === null && !hasWork(index) && !index.isDropped

export class NotRead extends Error {
  readonly answer: Exclude<ContentsAnswer<never>, { kind: 'read' }>
  constructor(answer: Exclude<ContentsAnswer<never>, { kind: 'read' }>) {
    super(answer.kind)
    this.answer = answer
  }
}

export async function inBatches<T>(
  items: readonly T[],
  run: (item: T) => Promise<void>,
): Promise<void> {
  const left = items.values()
  const work = async (): Promise<void> => {
    for (const item of left) await run(item)
  }
  await Promise.all(Array.from({ length: LOOKS_AT_ONCE }, work))
}

export type NameReadingDependencies = Readonly<{
  contents: Pick<WorkspaceContents, 'find' | 'list' | 'stat'>
  now: () => number
  makeRoom(index: Held, tree: NameTree): void
}>

export function createNameReading({ contents, now, makeRoom }: NameReadingDependencies) {
  const lookAt = async ({ root }: Pick<Held, 'root'>, path: RelativePath) => {
    const looked = await contents.stat({ ...root, path })
    if (looked.kind === 'read') return looked.value
    if (looked.kind === 'replaced' || looked.kind === 'unavailable') throw new NotRead(looked)
    return null
  }
  const changedAt = async (index: Held, path: RelativePath): Promise<number | null> => {
    const thing = await lookAt(index, path)
    return thing === null || thing.kind === 'link' ? null : thing.modifiedMs
  }

  /** What was changed since it began counts as not looked at. */
  async function readBelow(index: Held, tree: NameTree, start: RelativePath): Promise<void> {
    const startedMs = now()
    for (let after: RelativePath | undefined; ;) {
      const page = await walkOn(index, start, after)
      if (page === null) break
      for (const { path, kind } of page.hits) tree.add(path, kind)
      makeRoom(index, tree)
      if (index.isWalked || index.isDropped) return
      if (page.next === null) break
      after = page.next
    }
    const read = tree.paths().filter(path => seenFrom(start, path) !== null)
    await inBatches(read, async path => {
      const changedMs = await changedAt(index, path)
      tree.settle(path, changedMs !== null && changedMs < startedMs ? changedMs : null)
    })
  }

  async function walkOn(index: Held, start: RelativePath, after: RelativePath | undefined) {
    const found = await contents.find(
      { ...index.root, path: start },
      {
        pattern: { by: 'name', name: '**' },
        limit: WALK_PAGE,
        ...(after !== undefined && { after: { path: after } }),
      },
    )
    const isGone = found.kind === 'absent' || found.kind === 'refused'
    if (isGone && start !== index.start) return null
    if (found.kind !== 'read') throw new NotRead(found)
    const { hits, end } = found.value
    return { hits, next: end.kind === 'more' ? end.after.path : null }
  }

  async function rulesNow(index: Held, tree: NameTree): Promise<ReadonlyMap<RelativePath, number>> {
    const found = new Map<RelativePath, number>()
    await inBatches(tree.directoriesWith(RULES), async directory => {
      const path = relativePath(directory === '.' ? RULES : `${directory}/${RULES}`)
      const changedMs = path === null ? null : await changedAt(index, path)
      if (changedMs !== null) found.set(directory, changedMs)
    })
    return found
  }

  async function readAll(index: Held): Promise<void> {
    const startedMs = now()
    index.lookedOverMs = startedMs
    const tree = index.isRead ? new NameTree(index.start) : index.tree
    await readBelow(index, tree, index.start)
    if (index.isWalked || index.isDropped) return
    index.rules.clear()
    for (const [directory, changedMs] of await rulesNow(index, tree))
      index.rules.set(directory, changedMs < startedMs ? changedMs : -1)
    index.tree = tree
    index.isRead = true
    makeRoom(index, tree)
  }

  async function readAgain(index: Held, directory: RelativePath): Promise<void> {
    const { tree, root } = index
    if (!tree.has(directory)) return
    const changedMs = await changedAt(index, directory)
    const entries: Parameters<NameTree['replace']>[1][number][] = []
    for (let after: string | undefined; ;) {
      const page = await contents.list(
        { ...root, path: directory },
        { limit: FILE_PAGES.entries, ...(after !== undefined && { after }) },
      )
      if (page.kind === 'replaced' || page.kind === 'unavailable') throw new NotRead(page)
      if (page.kind !== 'read') return tree.remove(directory)
      entries.push(...page.value.entries.filter(({ ignored }) => !ignored))
      if (page.value.next === null) break
      after = page.value.next
    }
    const isSettled = changedMs !== null && changedMs < now() - SETTLE_MS
    for (const fresh of tree.replace(directory, entries, isSettled ? changedMs : null))
      await readBelow(index, tree, fresh)
  }

  async function lookOver(index: Held): Promise<void> {
    const { tree, rules, dirty } = index
    const isAll = index.isStale
    if (isAll) index.lookedOverMs = now()
    index.isStale = false
    const told = [...dirty]
    dirty.clear()
    if (isAll || told.some(directory => rules.has(directory))) {
      const present = await rulesNow(index, tree)
      const isSame =
        present.size === rules.size && [...present].every(([path, at]) => rules.get(path) === at)
      if (!isSame) return readAll(index)
    }
    const old = new Set(told)
    if (isAll)
      await inBatches(tree.paths(), async path => {
        const was = tree.changedMs(path)
        if (was === null || (await changedAt(index, path)) !== was) old.add(path)
      })
    const hadRules = tree.directoriesWith(RULES).length
    for (const directory of [...old].toSorted((left, right) => left.length - right.length))
      if (!index.isDropped && !index.isWalked) await readAgain(index, directory)
    if (tree.directoriesWith(RULES).length !== hadRules) await readAll(index)
    else if (!index.isWalked) makeRoom(index, tree)
  }

  return { lookAt, walkOn, readAll, lookOver }
}

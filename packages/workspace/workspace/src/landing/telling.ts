import { lineChanges } from '@omne-harness/line-changes'
import {
  CHANGE_BOUNDS,
  foldedPath,
  roundsOf,
  type ChangeAuthor,
  type ChangedFile,
  type Checkpoints,
  type CopyOrigin,
  type LandingWork,
  type RelativePath,
} from '@omne-harness/workspace-contract'
import { readIn } from '../copies/trouble.ts'
import { versionOf } from '../content-parts.ts'
import type { Taking } from '../copy-txn.ts'
import { changeOfRound, changeOfTaking, isByLine, isOfLanding } from './change-names.ts'
import type { InCopy, LandingDeps } from './dependencies.ts'
import { eachContent, stateOf, type FileBetween } from './trees.ts'
import type { Writing } from './writing.ts'

const textOf = (bytes: Uint8Array | null): string | null => {
  if (bytes === null) return ''
  try {
    return new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
  } catch {
    return null
  }
}

function changedFile(
  { path, from, to }: FileBetween,
  before: Uint8Array | null,
  after: Uint8Array | null,
): ChangedFile {
  const was = before === null ? null : versionOf(before)
  if (to === null) return { kind: 'removed', path, before: was }
  const [old, now] = [textOf(before), textOf(after)]
  return {
    kind: 'written',
    path,
    before: from === null ? 'absent' : was,
    after: after === null ? null : versionOf(after),
    lines: old === null || now === null ? null : lineChanges(old, now),
  }
}

const changedFiles = async (
  checkpoints: Checkpoints,
  files: readonly FileBetween[],
): Promise<readonly ChangedFile[]> => {
  const changed: ChangedFile[] = []
  const written = files.map(file => ({
    file,
    states: [file.from?.state ?? null, file.to?.state ?? null],
  }))
  await eachContent(checkpoints, written, async ({ file }, [before = null, after = null]) => {
    changed.push(changedFile(file, before, after))
  })
  return changed
}

/** Whoever works in the source hears of what came, as of any other change. Told again after a stop, it is the same change. */
export async function tellOfRound(
  { changes, now, diagnose }: Pick<LandingDeps, 'changes' | 'now' | 'diagnose'>,
  { checkpoints, source, landing, by, work, isUndoing }: Writing,
  done: LandingWork,
  all: ReadonlyMap<RelativePath, FileBetween>,
): Promise<void> {
  const written = roundsOf({ ...done, rounds: [] }).flat()
  const spelledOnly = (file: FileBetween) =>
    [...all.values()].find(
      ({ path, to }) => to === null && foldedPath(path) === foldedPath(file.path),
    )?.from ?? null
  const files = await changedFiles(
    checkpoints,
    written.flatMap(({ path, after }) => {
      const file = all.get(path)
      if (file === undefined) return []
      return stateOf(file.to) === after ? file : { ...file, to: spelledOnly(file) }
    }),
  )
  if (files.length === 0) return
  const { tenant } = source.root
  const recorded = await changes.record(tenant, source.at, {
    id: changeOfRound(landing, work.rounds.length, isUndoing === true),
    atMs: now(),
    by,
    files,
  })
  if (recorded.kind === 'recorded') return
  diagnose(`the landing ${landing} wrote to ${source.at.instance} and it was not recorded`)
  await changes.missed(tenant, source.at, 'try-on')
}

const CHANGES_LOOKED_AT = 300
type Author = Readonly<{ by: ChangeAuthor; isLine: boolean }>
const ANOTHER: ChangeAuthor = { reference: 'another-participant', name: 'another participant' }

/** Who changed each file of the source last, as its changes tell. What a copy had removed stays by whoever took that landing out. */
async function authorsIn(
  { store, now }: Pick<LandingDeps, 'store' | 'now'>,
  { source, tenant }: Pick<CopyOrigin, 'source' | 'tenant'>,
  { removalsLeft = [] }: Pick<Taking, 'removalsLeft'>,
): Promise<ReadonlyMap<RelativePath, Author>> {
  const asked = { instance: source, limit: CHANGE_BOUNDS.page, atMs: now() }
  const { latest } = readIn(await store.changes({ ...asked, after: Number.MAX_SAFE_INTEGER }))
  const authors = new Map<RelativePath, Author>()
  for (let after = Math.max(0, latest - CHANGES_LOOKED_AT); after < latest;) {
    const read = readIn(await store.changes({ ...asked, after }))
    for (const change of read.changes)
      for (const path of [
        ...change.files.map(file => file.path),
        ...removalsLeft.flatMap(one =>
          one.moved && isOfLanding(change.id, one.moved.by) ? [one.path] : [],
        ),
      ])
        authors.set(
          path,
          change.tenant === tenant
            ? { by: change.by, isLine: isByLine(change.id) }
            : { by: ANOTHER, isLine: false },
        )
    if (read.position <= after) break
    after = read.position
  }
  return authors
}

/** Whoever works in the copy hears of what came into it from the source, by whoever changed it there. */
export async function tellOfTaking(
  deps: Pick<LandingDeps, 'store' | 'changes' | 'now' | 'diagnose'>,
  { checkpoints, copy, inCopy }: Pick<InCopy, 'checkpoints' | 'copy' | 'inCopy'>,
  taking: Pick<Taking, 'into' | 'removalsLeft'>,
  came: readonly FileBetween[],
): Promise<void> {
  const { tenant } = inCopy.root
  const files = await changedFiles(checkpoints, came)
  if (files.length === 0) return
  const authors = await authorsIn(deps, copy.origin, taking)
  const nameOf = (path: RelativePath) => {
    const { by, isLine = false } = authors.get(path) ?? {}
    return changeOfTaking(taking.into, by?.reference ?? '', isLine).slice(0, CHANGE_BOUNDS.idLength)
  }
  for (const [id, changed] of Map.groupBy(files, ({ path }) => nameOf(path))) {
    const { by } = authors.get(changed[0]!.path) ?? {}
    const recorded =
      by === undefined
        ? null
        : await deps.changes.record(tenant, inCopy.at, { id, atMs: deps.now(), by, files: changed })
    if (recorded?.kind === 'recorded') continue
    if (recorded !== null)
      deps.diagnose(`what came into ${copy.copy} was not recorded: ${recorded.kind}`)
    await deps.changes.missed(tenant, inCopy.at, 'try-on')
  }
}

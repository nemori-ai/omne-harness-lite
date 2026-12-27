import { lineChanges } from '@omne-harness/line-changes'
import {
  CHANGE_BOUNDS,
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
import type { InCopy, LandingDeps } from './dependencies.ts'
import { between, eachContent, type FileBetween } from './trees.ts'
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
  { checkpoints, source, landing, by, work }: Writing,
  done: LandingWork,
  all: ReadonlyMap<RelativePath, FileBetween>,
): Promise<void> {
  const written = roundsOf({ ...done, rounds: [] }).flat()
  const files = await changedFiles(
    checkpoints,
    written.flatMap(({ path }) => all.get(path) ?? []),
  )
  if (files.length === 0) return
  const { tenant } = source.root
  const recorded = await changes.record(tenant, source.at, {
    id: `${landing}:${work.rounds.length}`,
    atMs: now(),
    by,
    files,
  })
  if (recorded.kind === 'recorded') return
  diagnose(`the landing ${landing} wrote to ${source.at.instance} and it was not recorded`)
  await changes.missed(tenant, source.at, 'try-on')
}

const CHANGES_LOOKED_AT = 300
const ANOTHER: ChangeAuthor = { reference: 'another-participant', name: 'another participant' }

/** Who changed each file of the source last, as its changes tell. */
async function authorsIn(
  { store, now }: Pick<LandingDeps, 'store' | 'now'>,
  { source, tenant }: Pick<CopyOrigin, 'source' | 'tenant'>,
): Promise<ReadonlyMap<RelativePath, ChangeAuthor>> {
  const asked = { instance: source, limit: CHANGE_BOUNDS.page, atMs: now() }
  const { latest } = readIn(await store.changes({ ...asked, after: Number.MAX_SAFE_INTEGER }))
  const authors = new Map<RelativePath, ChangeAuthor>()
  for (let after = Math.max(0, latest - CHANGES_LOOKED_AT); after < latest;) {
    const read = readIn(await store.changes({ ...asked, after }))
    for (const change of read.changes)
      for (const { path } of change.files)
        authors.set(path, change.tenant === tenant ? change.by : ANOTHER)
    if (read.position <= after) break
    after = read.position
  }
  return authors
}

/** Whoever works in the copy hears of what came into it from the source, by whoever changed it there. */
export async function tellOfTaking(
  deps: Pick<LandingDeps, 'store' | 'changes' | 'now' | 'diagnose'>,
  { checkpoints, copy, inCopy }: Pick<InCopy, 'checkpoints' | 'copy' | 'inCopy'>,
  { left, into }: Pick<Taking, 'left' | 'into'>,
): Promise<void> {
  const { tenant } = inCopy.root
  const files = await changedFiles(checkpoints, await between(checkpoints, left, into))
  if (files.length === 0) return
  const authors = await authorsIn(deps, copy.origin)
  const groups = Map.groupBy(files, ({ path }) => authors.get(path) ?? null)
  for (const [by, changed] of groups) {
    const id = `taken:${into}:${by?.reference ?? ''}`.slice(0, CHANGE_BOUNDS.idLength)
    const recorded =
      by === null
        ? null
        : await deps.changes.record(tenant, inCopy.at, { id, atMs: deps.now(), by, files: changed })
    if (recorded?.kind === 'recorded') continue
    if (recorded !== null)
      deps.diagnose(`what came into ${copy.copy} was not recorded: ${recorded.kind}`)
    await deps.changes.missed(tenant, inCopy.at, 'try-on')
  }
}

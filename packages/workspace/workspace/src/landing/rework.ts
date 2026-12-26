import type {
  CheckpointId,
  Checkpoints,
  ClashMet,
  FileClash,
  FilesNamed,
  LandedThere,
  RelativePath,
  Rework,
} from '@omne-harness/workspace-contract'
import { kept, readIn } from '../copies/trouble.ts'
import type { AsideKept, Taking } from '../copy-txn.ts'
import { digestOf } from '../gate.ts'
import type { WorkspaceStore } from '../store.ts'
import { composed, statesIn, type Trees } from './rounds.ts'
import type { FileBetween } from './trees.ts'

const NAMED = 20
const CLASHES_TOLD = 30
const LINES_TOLD = 20
const LANDINGS_LOOKED_AT = 30

export const named = (paths: readonly RelativePath[]): FilesNamed => ({
  count: paths.length,
  first: paths.slice(0, NAMED),
})

export type Asked = NonNullable<Taking['rework']>

/** `alike`: what makes it the same as one it was sent back for before. */
export const asked = (rework: Rework, alike: unknown): Asked => ({
  cause: digestOf([rework.kind, JSON.stringify(alike)]),
  asked: rework,
})

/** Which landings the other side of each clash came by. One that was written over since by somebody else came by none. */
async function landedAt(
  store: Pick<WorkspaceStore, 'landings'>,
  checkpoints: Pick<Checkpoints, 'compare'>,
  source: string,
  people: CheckpointId,
  paths: readonly RelativePath[],
): Promise<ReadonlyMap<RelativePath, readonly LandedThere[]>> {
  const found = new Map<RelativePath, LandedThere[]>(paths.map(path => [path, []]))
  let looked = new Set(paths)
  for (const record of readIn(await store.landings(source, null, LANDINGS_LOOKED_AT))) {
    if (looked.size === 0) break
    const [first, last] = [record.rounds.at(0), record.rounds.at(-1)]
    if (first === undefined || last === undefined) continue
    // What is as this landing left it is in no comparison of the two.
    const since = kept(await checkpoints.compare(last.after, people)).changes
    const changed = new Set(since.map(({ path }) => path))
    looked = new Set([...looked].filter(path => !changed.has(path)))
    for (const { before, after } of record.rounds)
      for (const { path } of kept(await checkpoints.compare(before, after)).changes)
        if (looked.has(path) && found.get(path)?.at(-1)?.landing !== record.landing)
          found.get(path)!.push({ landing: record.landing, name: record.name })
    people = first.before
  }
  return found
}

export async function clashing(
  store: Pick<WorkspaceStore, 'landings'>,
  checkpoints: Pick<Checkpoints, 'compare'>,
  source: string,
  sides: Readonly<{ left: CheckpointId; people: CheckpointId }>,
  met: Readonly<{
    clashes: readonly FileClash[]
    aside: readonly AsideKept[]
    apart: readonly AsideKept[]
  }>,
): Promise<Asked> {
  const asideOf = new Map(met.aside.map(each => [each.path, each.kept]))
  const told = met.clashes.slice(0, CLASHES_TOLD)
  const paths = told.map(({ path }) => path)
  const landed = await landedAt(store, checkpoints, source, sides.people, paths)
  const clashes: readonly ClashMet[] = [
    ...told.map(({ path, kind, lines }) => ({
      path,
      kind,
      lines: lines?.slice(0, LINES_TOLD) ?? null,
      with: landed.get(path) ?? [],
      putAside: asideOf.get(path) ?? null,
    })),
    ...met.apart.map(({ path, kept: putAside }) => ({
      path,
      kind: 'same-lines' as const,
      lines: null,
      with: [],
      putAside,
    })),
  ]
  const count = met.clashes.length + met.apart.length
  return asked({ kind: 'clashing', clashes, count, source: sides.people }, sides)
}

export const broughtIn = (files: readonly FileBetween[]): Asked =>
  asked(
    { kind: 'brought-in', files: named(files.map(({ path }) => path)) },
    files.map(({ path, to }) => [path, to?.state ?? null]),
  )

/** What the line removed and another changed is there again to be looked at: once it is removed again, that was seen. */
export async function withWhatWasRemoved(
  trees: Trees,
  marked: CheckpointId,
  { left, people }: Readonly<{ left: CheckpointId; people: CheckpointId }>,
  clashes: readonly FileClash[],
): Promise<CheckpointId> {
  const gone = clashes.filter(({ kind }) => kind === 'gone-and-changed').map(({ path }) => path)
  const [mine, theirs] = await Promise.all([left, people].map(side => statesIn(trees, side, gone)))
  const back = gone.filter(path => mine!.get(path) === null)
  return composed(trees, marked, new Map(back.map(path => [path, theirs!.get(path)!])))
}

import type {
  CheckpointId,
  Checkpoints,
  ClashKind,
  ClashMet,
  CopyOrigin,
  FileClash,
  FilesNamed,
  LandedThere,
  RelativePath,
  Rework,
} from '@omne-harness/workspace-contract'
import { kept, readIn } from '../copies/trouble.ts'
import type { AsideKept, Brought, ClashHeld, LandingRecord, Taking } from '../copy-txn.ts'
import { digestOf } from '../gate.ts'
import type { WorkspaceStore } from '../store.ts'
import { composed, statesIn, type Trees } from './rounds.ts'
import { areAmong, type FileBetween } from './trees.ts'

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
  reader: string,
  people: CheckpointId,
  paths: readonly RelativePath[],
): Promise<ReadonlyMap<RelativePath, readonly LandedThere[]>> {
  const by = new Map<RelativePath, Set<LandingRecord>>(paths.map(path => [path, new Set()]))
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
        if (looked.has(path)) by.get(path)!.add(record)
    people = first.before
  }
  // Of another tenant it is told that somebody else was there, and no more.
  const told = ({ tenant, landing, root, name }: LandingRecord): LandedThere =>
    tenant === reader
      ? { kind: 'named', landing: root ?? landing, name }
      : { kind: 'another-participant' }
  return new Map([...by].map(([path, records]) => [path, [...records].map(told)]))
}

export async function whatCame(
  store: Pick<WorkspaceStore, 'landings'>,
  checkpoints: Pick<Checkpoints, 'compare'>,
  { source, tenant }: Pick<CopyOrigin, 'source' | 'tenant'>,
  people: CheckpointId,
  files: readonly FileBetween[],
): Promise<Brought | null> {
  if (files.length === 0) return null
  const paths = files.map(({ path }) => path)
  const at = { source, tenant }
  const by = await landedBy(store, checkpoints, at, people, paths.slice(0, NAMED))
  return { files: named(paths), by }
}

export async function landedBy(
  store: Pick<WorkspaceStore, 'landings'>,
  checkpoints: Pick<Checkpoints, 'compare'>,
  { source, tenant }: Pick<CopyOrigin, 'source' | 'tenant'>,
  people: CheckpointId,
  paths: readonly RelativePath[],
): Promise<readonly LandedThere[]> {
  const landed = await landedAt(store, checkpoints, source, tenant, people, paths)
  const keyOf = (each: LandedThere) => (each.kind === 'named' ? `${each.landing}` : each.kind)
  return [...new Map([...landed.values()].flat().map(each => [keyOf(each), each])).values()]
}

type ClashLooks = (path: RelativePath, kind: ClashKind) => Pick<ClashMet, 'putAside' | 'inCopy'>
const OWN_ALONE: ClashLooks = () => ({ putAside: null, inCopy: 'own' })

export async function clashesMet(
  store: Pick<WorkspaceStore, 'landings'>,
  checkpoints: Pick<Checkpoints, 'compare'>,
  { source, tenant }: Pick<CopyOrigin, 'source' | 'tenant'>,
  people: CheckpointId,
  clashes: readonly FileClash[],
  looks: ClashLooks = OWN_ALONE,
): Promise<readonly ClashMet[]> {
  const told = clashes.slice(0, CLASHES_TOLD)
  const paths = told.map(({ path }) => path)
  const landed = await landedAt(store, checkpoints, source, tenant, people, paths)
  return told.map(({ path, kind, lines }) => ({
    path,
    kind,
    lines: lines?.slice(0, LINES_TOLD) ?? null,
    with: landed.get(path) ?? [],
    ...looks(path, kind),
  }))
}

export async function clashing(
  store: Pick<WorkspaceStore, 'landings'>,
  checkpoints: Pick<Checkpoints, 'compare'>,
  origin: Pick<CopyOrigin, 'source' | 'tenant'>,
  sides: Readonly<{ left: CheckpointId; people: CheckpointId }>,
  met: Readonly<{
    clashes: readonly FileClash[]
    aside: readonly AsideKept[]
    apart: readonly AsideKept[]
    backAgain: ReadonlySet<RelativePath>
  }>,
): Promise<Asked> {
  const inCopy = (path: RelativePath, kind: ClashKind): ClashMet['inCopy'] =>
    kind === 'same-lines' ? 'both' : met.backAgain.has(path) ? 'theirs' : 'own'
  const asideOf = new Map(met.aside.map(each => [each.path, each.kept]))
  const looks: ClashLooks = (path, kind) => ({
    putAside: asideOf.get(path) ?? null,
    inCopy: inCopy(path, kind),
  })
  const clashes: readonly ClashMet[] = [
    ...(await clashesMet(store, checkpoints, origin, sides.people, met.clashes, looks)),
    ...met.apart.map(({ path, kept: putAside }) => ({
      path,
      kind: 'same-lines' as const,
      lines: null,
      with: [],
      putAside,
      inCopy: 'own' as const,
    })),
  ]
  const count = met.clashes.length + met.apart.length
  return asked({ kind: 'clashing', clashes, count, source: sides.people }, sides)
}

export const broughtIn = (files: readonly FileBetween[], { by }: Brought): Asked =>
  asked(
    { kind: 'brought-in', files: named(files.map(({ path }) => path)), by },
    files.map(({ path, to }) => [path, to?.state ?? null]),
  )

export const lookAt = (brought: Brought): Asked =>
  asked({ kind: 'brought-in', ...brought }, brought)

/** What the line removed and another changed is there again to be looked at: once it is removed again, that was seen. */
export async function withWhatWasRemoved(
  trees: Trees,
  marked: CheckpointId,
  { left, people }: Readonly<{ left: CheckpointId; people: CheckpointId }>,
  clashes: readonly FileClash[],
): Promise<Readonly<{ into: CheckpointId; backAgain: ReadonlySet<RelativePath> }>> {
  const gone = clashes.filter(({ kind }) => kind === 'gone-and-changed').map(({ path }) => path)
  const [mine, theirs] = await Promise.all([left, people].map(side => statesIn(trees, side, gone)))
  const back = gone.filter(path => mine!.get(path) === null)
  const files = new Map(back.map(path => [path, theirs!.get(path)!]))
  return { into: await composed(trees, marked, files), backAgain: new Set(back) }
}

/** The same without what did not get into the copy after all. Null: then there is nothing in it to look at. */
export function asTaken(
  { cause, asked: rework }: Asked,
  came: readonly FileBetween[],
  left: ReadonlySet<RelativePath>,
): Asked | null {
  if (rework.kind === 'clashing') {
    const clashes = rework.clashes.map(clash =>
      left.has(clash.path) ? { ...clash, inCopy: 'own' as const } : clash,
    )
    return { cause, asked: { ...rework, clashes } }
  }
  if (rework.kind !== 'brought-in') return { cause, asked: rework }
  if (came.length === 0) return null
  return { cause, asked: { ...rework, files: named(came.map(({ path }) => path)) } }
}

export function untoldOf(
  { left, rework }: Pick<Taking, 'left' | 'rework'>,
  notIn: readonly Readonly<{ path: RelativePath }>[],
): ClashHeld | null {
  const taken = rework && asTaken(rework, [], new Set(notIn.map(({ path }) => path)))
  return taken?.asked.kind === 'clashing'
    ? { clashes: taken.asked.clashes, own: left, source: taken.asked.source }
    : null
}

export const clashingIn = (rework: Taking['rework']): readonly RelativePath[] =>
  rework?.asked.kind === 'clashing' ? rework.asked.clashes.map(({ path }) => path) : []

export function broughtByNow(
  { brought, rework }: Pick<Taking, 'brought' | 'rework'>,
  came: readonly FileBetween[],
): Brought | null {
  const isClashing = areAmong(clashingIn(rework))
  const paths = came.filter(file => !isClashing(file)).map(({ path }) => path)
  return brought === null || paths.length === 0 ? null : { ...brought, files: named(paths) }
}

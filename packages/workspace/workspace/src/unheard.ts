import type { Access } from '@omne-harness/legal-identity'
import type { LineChange } from '@omne-harness/line-changes'
import {
  CHANGE_BOUNDS,
  type ChangedFile,
  type ContentVersion,
  type FileFound,
  type InstanceAt,
  type RelativePath,
  type TouchedHere,
  type Unheard,
  type UnheardAsked,
  type UnheardChange,
  type UnheardFile,
  type WorkspaceInstances,
} from '@omne-harness/workspace-contract'
import { carriedLines } from './carried-lines.ts'
import { tenantText, unavailable } from './gate.ts'
import {
  createFileFinding,
  isIn,
  NotRead,
  Replaced,
  type FileFindingDependencies,
  type Now,
} from './file-finding.ts'
import { INSTANCE_REPLACED, rootOf } from './instance-place.ts'
import type { ChangeRecord } from './txn.ts'

export type UnheardDependencies<P> = FileFindingDependencies &
  Readonly<{ instances: Pick<WorkspaceInstances<P>, 'verify'> }>

const NAMED_BESIDES = 3

/** The change of a record that touches what the reader knows, with the name each such file had before it. */
type Met = Readonly<{ file: ChangedFile; known: TouchedHere }>

function metIn(change: ChangeRecord, tracked: Map<RelativePath, TouchedHere>): readonly Met[] {
  const isLater = ({ sinceMs }: TouchedHere) => change.atMs >= Math.floor(sinceMs)
  return change.files.flatMap((file): Met[] => {
    const place = file.kind === 'moved' ? file.from : file.path
    const of = [...tracked].filter(([path]) =>
      file.kind === 'written' ? path === place : isIn(path, place),
    )
    if (file.kind === 'moved')
      for (const [path, known] of of) {
        const to = `${file.path}${path.slice(place.length)}` as RelativePath
        // The reader knows of its own move already, and how the file was after it.
        if (tracked.has(to)) continue
        tracked.delete(path)
        tracked.set(to, known)
      }
    const known = of.map(([, each]) => each).find(isLater)
    return known === undefined ? [] : [{ file, known }]
  })
}

/** It was told already, when the file was found so and no record said who did it. */
const isToldAlready = ({ file, known }: Met, { atMs }: ChangeRecord): boolean =>
  known.isCompared &&
  atMs <= known.knownMs &&
  (file.kind === 'written' ? file.after === known.version : file.kind === 'removed' && known.isGone)

/** The lines of one written file as they are now; null when a step between is not on record. */
function linesNow(
  { path, after, lines }: Extract<ChangedFile, { kind: 'written' }>,
  later: readonly ChangeRecord[],
  now: ContentVersion | null,
): readonly LineChange[] | null {
  if (lines === null || lines.more > 0) return null
  const steps: (readonly LineChange[])[] = []
  let [place, version] = [path, after]
  for (const file of later.flatMap(({ files }) => files)) {
    if (file.kind === 'moved' && file.from === place) place = file.path
    if (file.kind !== 'written' || file.path !== place) continue
    if (file.before !== version || file.lines === null || file.lines.more > 0) return null
    steps.push(file.lines.places)
    version = file.after
  }
  return version === null || version !== now ? null : carriedLines(lines.places, steps)
}

const compared = (path: RelativePath, now: Now): UnheardChange => ({
  id: `found:${path}:${now.kind === 'file' ? (now.version ?? now.stamp.modifiedMs) : 'absent'}`,
  by: { kind: 'unknown' },
  files: [{ path, how: now.kind === 'absent' ? 'removed' : 'changed', from: null, lines: null }],
  besides: { count: 0, first: [] },
})

export function createUnheard<P>(deps: UnheardDependencies<P>) {
  const { instances } = deps
  const { startOf, settled } = createFileFinding(deps)

  async function changesFor(
    { reader, mayRead }: UnheardAsked,
    tenant: string,
    {
      files,
      changes,
      later = [],
    }: Readonly<{
      files: readonly TouchedHere[]
      changes: readonly ChangeRecord[]
      later?: readonly ChangeRecord[]
    }>,
    look: (path: RelativePath) => Promise<Now>,
  ): Promise<readonly UnheardChange[]> {
    const tracked = new Map(files.map(file => [file.path, file]))
    const told: UnheardChange[] = []
    for (const [at, change] of changes.entries()) {
      const isOwn = change.tenant === tenant && change.by.reference === reader
      const met = metIn(change, tracked).filter(each => !isToldAlready(each, change))
      if (isOwn || met.length === 0) continue
      const of: UnheardFile[] = []
      for (const { file } of met) {
        const from = file.kind === 'moved' ? file.from : null
        if (!(await mayRead(file.path)) || (from !== null && !(await mayRead(from)))) continue
        if (file.kind !== 'written') {
          of.push({ path: file.path, how: file.kind, from, lines: null })
          continue
        }
        const is = await look(file.path)
        const version = is.kind === 'file' ? is.version : null
        const lines = linesNow(file, [...changes.slice(at + 1), ...later], version)
        of.push({ path: file.path, how: 'changed', from, lines })
      }
      if (of.length === 0) continue
      const others = change.files.filter(file => !met.some(each => each.file === file))
      const first: RelativePath[] = []
      for (const { path } of others.slice(0, CHANGE_BOUNDS.page))
        if (first.length < NAMED_BESIDES && (await mayRead(path))) first.push(path)
      told.push({
        id: change.id,
        by:
          change.tenant === tenant
            ? { kind: 'named', ...change.by }
            : { kind: 'another-participant' },
        files: of,
        besides: { count: first.length === 0 ? 0 : others.length, first },
      })
    }
    return told
  }

  async function ask(access: Access<P>, at: InstanceAt, asked: UnheardAsked): Promise<Unheard> {
    const place = await rootOf(instances, access, at)
    if (place.kind !== 'root') return place
    const tenant = tenantText(access)
    if (tenant === null) return { kind: 'not-permitted' }
    const { files, signal, mayRead } = asked
    const { instance } = at
    const start =
      asked.after ?? (await startOf(instance, Math.min(...files.map(({ sinceMs }) => sinceMs))))
    const { read, look, strange, late } = await settled({
      instance,
      start,
      files,
      root: place.root,
      signal,
    })
    const changes = [
      ...(await changesFor(asked, tenant, { ...late, later: read.changes }, look)),
      ...(await changesFor(asked, tenant, { files, changes: read.changes }, look)),
    ]
    const isCompared = new Set<RelativePath>()
    for (const { file, now: is } of strange)
      if (await mayRead(file.path)) {
        changes.push(compared(file.path, is))
        isCompared.add(file.path)
      }
    const told = new Set(
      changes.flatMap(change => change.files.flatMap(({ path, from }) => [path, from ?? path])),
    )
    const found: FileFound[] = []
    for (const { path } of files.filter(file => [...told].some(each => isIn(file.path, each)))) {
      const is = await look(path)
      if (is.kind === 'untold') continue
      const [version, stamp] = is.kind === 'file' ? [is.version, is.stamp] : [null, null]
      found.push({ path, version, stamp, isCompared: isCompared.has(path) })
    }
    return { kind: 'read', position: read.position, changes, found }
  }

  return async (access: Access<P>, at: InstanceAt, asked: UnheardAsked): Promise<Unheard> => {
    if (asked.files.length === 0)
      return { kind: 'read', position: asked.after ?? 0, changes: [], found: [] }
    try {
      return await ask(access, at, asked)
    } catch (error) {
      if (error instanceof Replaced) return INSTANCE_REPLACED
      return unavailable(error instanceof NotRead ? error.message : 'contents')
    }
  }
}

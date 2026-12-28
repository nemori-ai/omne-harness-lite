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
import { metIn, newsFrom, readable, type Followed, type Met } from './followed-files.ts'
import { tenantText, unavailable } from './gate.ts'
import {
  createFileFinding,
  NotRead,
  Replaced,
  type FileFindingDependencies,
  type Now,
  type Settled,
} from './file-finding.ts'
import { INSTANCE_REPLACED, rootOf } from './instance-place.ts'
import type { ChangeRecord } from './txn.ts'
import { isByLine } from './landing/change-names.ts'

export type UnheardDependencies<P> = FileFindingDependencies &
  Readonly<{ instances: Pick<WorkspaceInstances<P>, 'verify'> }>

const NAMED_BESIDES = 3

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

const versionIn = (now: Now): ContentVersion | null => (now.kind === 'file' ? now.version : null)

/** The id says after what it is told: the same change told again has the same, the next one like it has another. */
function compared(path: RelativePath, { knownMs }: TouchedHere, now: Now, isBack: boolean) {
  const as = now.kind === 'file' ? (now.version ?? now.stamp.modifiedMs) : 'absent'
  const how = now.kind === 'absent' ? 'removed' : isBack ? 'returned' : 'changed'
  return {
    id: `found:${path}:${knownMs}:${as}`,
    by: { kind: 'unknown' },
    files: [{ path, how, from: null, version: versionIn(now), lines: null }],
    besides: { count: 0, first: [] },
  } satisfies UnheardChange
}

/** One changed file as it is told; null where it may not be, or cannot be now. */
async function toldOf(
  { file }: Met,
  later: readonly ChangeRecord[],
  { versionOf, mayRead }: Pick<Settled, 'versionOf'> & Pick<UnheardAsked, 'mayRead'>,
): Promise<UnheardFile | null> {
  const from = file.kind === 'moved' ? file.from : null
  if (!(await mayRead(file.path)) || (from !== null && !(await mayRead(from)))) return null
  const { path } = file
  if (file.kind !== 'written') return { path, how: file.kind, from, version: null, lines: null }
  const version = file.after
  if (file.before === 'absent') return { path, how: 'returned', from, version, lines: null }
  const lines = linesNow(file, later, await versionOf(path))
  return { path, how: 'changed', from, version, lines }
}

async function besidesOf(
  change: ChangeRecord,
  met: readonly Met[],
  isTouched: (path: RelativePath) => boolean,
  mayRead: UnheardAsked['mayRead'],
): Promise<UnheardChange['besides']> {
  const others = change.files.filter(
    file =>
      !met.some(each => each.file === file) &&
      !isTouched(file.path) &&
      !(file.kind === 'moved' && isTouched(file.from)),
  )
  const first: RelativePath[] = []
  for (const { path } of others.slice(0, CHANGE_BOUNDS.page))
    if (first.length < NAMED_BESIDES && (await mayRead(path))) first.push(path)
  return { count: first.length === 0 ? 0 : others.length, first }
}

/** What is on record, told; `followed` then holds where the files are, and which of them it was. */
async function onRecord(
  { reader, files: asked, mayRead, start }: UnheardAsked & Readonly<{ start: number }>,
  tenant: string,
  settled: Settled,
  followed: Followed,
): Promise<readonly UnheardChange[]> {
  const said: UnheardChange[] = []
  const { versionOf, changes } = settled
  const isNews = newsFrom(start, settled)
  const known = new Set(asked.map(({ path }) => path))
  const isTouched = (path: RelativePath) => known.has(path) || followed.tracked.has(path)
  for (const [at, change] of changes.entries()) {
    if (change.tenant === tenant && change.by.reference === reader) continue
    const met = metIn(change, followed, isNews(change)).filter(each => !isToldAlready(each, change))
    const files: UnheardFile[] = []
    for (const each of met) {
      const file = await toldOf(each, changes.slice(at + 1), { versionOf, mayRead })
      if (file === null) continue
      files.push(file)
      for (const path of [...each.at, ...each.now]) followed.told.add(path)
    }
    if (files.length === 0) continue
    const by: UnheardChange['by'] =
      change.tenant === tenant
        ? {
            kind: 'named',
            ...change.by,
            ...(isByLine(change.id) && { isLandedLine: true as const }),
          }
        : { kind: 'another-participant' }
    said.push({
      id: change.id,
      by,
      files,
      besides: await besidesOf(change, met, isTouched, mayRead),
    })
  }
  return said
}

const recordedAs = (changes: readonly ChangeRecord[]): ReadonlyMap<RelativePath, ContentVersion> =>
  new Map(
    changes
      .flatMap(({ files }) => files)
      .flatMap(file =>
        file.kind === 'written' && file.after !== null ? [[file.path, file.after] as const] : [],
      ),
  )

async function movedAndWrittenUnrecorded(
  { tracked, told }: Followed,
  { look, changes }: Settled,
): Promise<readonly RelativePath[]> {
  const recorded = recordedAs(changes)
  const found: RelativePath[] = []
  for (const [path, { file, from }] of tracked) {
    const as = recorded.get(path) ?? file.version
    if (from === null || !told.has(path) || as === null) continue
    const is = await look(path)
    if (is.kind === 'file' && is.version !== as) found.push(path)
  }
  return found
}

/** How each file that was told of was found, for the reader to know it by from now on. `left`: as the record has it, for what came after is not told yet. */
async function foundOf(
  { tracked, told }: Followed,
  { look, changes }: Settled,
  { strange, left }: Readonly<{ strange: ReadonlySet<string>; left: ReadonlySet<string> }>,
): Promise<readonly FileFound[]> {
  const recorded = recordedAs(changes)
  const found: FileFound[] = []
  for (const [path, { file, from }] of tracked) {
    if (!told.has(path)) continue
    const is = await look(path)
    if (is.kind === 'untold' && from === null) continue
    const isLeft = left.has(path)
    found.push({
      path,
      from,
      isGone: is.kind === 'absent',
      version: isLeft ? (recorded.get(path) ?? file.version) : versionIn(is),
      stamp: is.kind === 'file' && !isLeft ? is.stamp : null,
      isCompared: strange.has(path),
    })
  }
  return found
}

export function createUnheard<P>(deps: UnheardDependencies<P>) {
  const { instances } = deps
  const { startOf, settled } = createFileFinding(deps)

  async function ask(access: Access<P>, at: InstanceAt, asked: UnheardAsked): Promise<Unheard> {
    const place = await rootOf(instances, access, at)
    if (place.kind !== 'root') return place
    const tenant = tenantText(access)
    if (tenant === null) return { kind: 'not-permitted' }
    const { files, signal, mayRead } = asked
    const { instance } = at
    const start =
      asked.after ?? (await startOf(instance, Math.min(...files.map(({ sinceMs }) => sinceMs))))
    const found = await settled({ instance, start, files, root: place.root, mayRead, signal })
    const { look, position } = found
    const followed = await readable(files, start, found)
    const { tracked, told } = followed
    const changes = [...(await onRecord({ ...asked, start }, tenant, found, followed))]
    const strange = new Set(
      found.strange.map(({ file }) => file.path).filter(path => tracked.has(path)),
    )
    const left = new Set(found.left)
    for (const path of await movedAndWrittenUnrecorded(followed, found))
      (tracked.get(path)!.file.onlyRecorded === true ? left : strange).add(path)
    for (const path of strange) {
      const { file, isGone } = tracked.get(path)!
      changes.push(compared(path, file, await look(path), isGone))
      told.add(path)
    }
    const marks = await foundOf(followed, found, { strange, left })
    return { kind: 'read', position, changes, found: marks }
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

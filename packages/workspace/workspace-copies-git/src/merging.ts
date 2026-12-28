import { because } from '@omne-harness/workspace-contract'
import type {
  ChangedLines,
  CheckpointId,
  CheckpointMerge,
  ClashKind,
  FileClash,
  FileInPlace,
  FileMerger,
  RelativePath,
} from '@omne-harness/workspace-contract'
import {
  entriesAt,
  isRegular,
  partsOf,
  programState,
  stateOf,
  treeEntries,
  withFiles,
} from './index-entries.ts'
import { judged } from './judged-here.ts'
import { takingTurns } from './taking-turns.ts'
import {
  checkpointOf,
  expectKept,
  textOf,
  unsupported,
  type PrivateRepository,
} from './private-repository.ts'

const MERGED = 0
const CLASHED = 1
const CONFLICT = /^CONFLICT \(/u
const NO_PROGRAM = programState('', false)

type Stages = Readonly<{ base?: string; left?: string; right?: string }>
type Told = Readonly<{
  tree: string
  stages: ReadonlyMap<RelativePath, Stages>
  conflicts: readonly Readonly<{ paths: readonly RelativePath[] }>[]
}>

const STAGE = { 1: 'base', 2: 'left', 3: 'right' } as const

/** `merge-tree -z`: the tree; each stage of a file in conflict; nothing; then for each message how many paths, them, its kind and its text. */
function toldOf(said: Buffer): Told {
  const [tree = '', ...rest] = textOf(said).split('\0')
  const stages = new Map<RelativePath, Stages>()
  let at = 0
  for (; at < rest.length && rest[at] !== ''; at += 1) {
    const [head = '', path = ''] = rest[at]!.split('\t')
    const [mode = '', object = '', stage = ''] = head.split(' ')
    const side = STAGE[Number(stage) as 1 | 2 | 3]
    const known = stages.get(path as RelativePath)
    stages.set(path as RelativePath, { ...known, [side]: stateOf(mode, object) })
  }
  const conflicts: Told['conflicts'][number][] = []
  for (at += 1; at + 1 < rest.length;) {
    const count = Number(rest[at])
    const paths = rest.slice(at + 1, at + 1 + count) as RelativePath[]
    if (CONFLICT.test(rest[at + 1 + count] ?? '')) conflicts.push({ paths })
    at += count + 3
  }
  return { tree, stages, conflicts }
}

const bytesOf = async (repository: PrivateRepository, state: string | undefined) =>
  state === undefined
    ? Buffer.alloc(0)
    : (await repository.git(['cat-file', 'blob', partsOf(state).object])).stdout

async function writeObject(repository: PrivateRepository, input: Buffer): Promise<string> {
  const { stdout } = await repository.git(['hash-object', '-w', '--stdin', '--no-filters'], {
    input,
  })
  return stdout.toString('utf8').trim()
}

/** The contents of a file are held while it is worked on, so it is not for all of them at once. */
const FEW = 4
async function fewAtOnce<T, R>(all: readonly T[], work: (one: T) => Promise<R>): Promise<R[]> {
  const inTurn = takingTurns(FEW)
  return Promise.all(all.map(one => inTurn(() => work(one))))
}

/** Told by the same engine that merges the drafts of a person, so that the same lines clash everywhere. */
async function linesOfClash(
  repository: PrivateRepository,
  merger: FileMerger,
  { base, left, right }: Stages,
): Promise<readonly ChangedLines[] | null> {
  const [inBase, inLeft, inRight] = await Promise.all(
    [base, left, right].map(state => bytesOf(repository, state)),
  )
  const merge = await merger.mergeFile({ base: inBase!, left: inLeft!, right: inRight! })
  if (merge.kind === 'unavailable') throw new Error(merge.reason)
  return merge.kind === 'overlapping' ? merge.overlaps : null
}

async function clashOf(
  repository: PrivateRepository,
  merger: FileMerger,
  path: RelativePath,
  stages: Stages,
): Promise<FileClash> {
  const { base, left, right } = stages
  const whole = (kind: ClashKind): FileClash => ({ path, kind, lines: null })
  if (left === undefined || right === undefined)
    return whole(base === undefined ? 'whole-file' : 'gone-and-changed')
  if (![base ?? left, left, right].every(isRegular)) return whole('whole-file')
  const lines = await linesOfClash(repository, merger, stages)
  return lines === null ? whole('whole-file') : { path, kind: 'same-lines', lines }
}

/** Whether it may be run is merged beside the content, for nothing of that is between the marks. Both added it: it may, if one of them says so. */
function withModeOf(state: string, { base, left, right }: Stages): string {
  if (left === undefined || right === undefined || ![left, right].every(isRegular)) return state
  const [mine, theirs] = [left, right].map(each => partsOf(each).mode)
  const was = base !== undefined && isRegular(base) ? partsOf(base).mode : partsOf(NO_PROGRAM).mode
  return stateOf(mine === was ? theirs! : mine!, partsOf(state).object)
}

/** Git calls the sides what it was given for them, which are checkpoints: no one can tell from them who wrote what. */
async function withSidesNamed(
  repository: PrivateRepository,
  tree: string,
  clashes: readonly FileClash[],
  sides: Readonly<{ left: CheckpointId; right: CheckpointId }>,
  names: Readonly<{ left: string; right: string }>,
): Promise<string> {
  const paths = clashes.filter(({ kind }) => kind === 'same-lines').map(({ path }) => path)
  const entries = await entriesAt(repository, tree, paths)
  const one = (name: string) => name.replace(/[\0\r\n]+/gu, ' ')
  const files = await fewAtOnce(entries, async ({ path, state }) => {
    const text = (await bytesOf(repository, state)).toString('latin1')
    const said = (mark: string, name: string) =>
      `${mark} ${Buffer.from(one(name)).toString('latin1')}`
    const renamed = text
      .replaceAll(`<<<<<<< ${sides.left}`, () => said('<<<<<<<', names.left))
      .replaceAll(`>>>>>>> ${sides.right}`, () => said('>>>>>>>', names.right))
    const object = await writeObject(repository, Buffer.from(renamed, 'latin1'))
    return { path, state: stateOf(partsOf(state).mode, object) }
  })
  return withFiles(repository, tree, files)
}

export async function merge(
  repository: PrivateRepository,
  merger: FileMerger,
  asked: Readonly<{
    base: CheckpointId
    left: CheckpointId
    right: CheckpointId
    line: string
    names?: Readonly<{ left: string; right: string }>
  }>,
): Promise<CheckpointMerge> {
  const { line } = asked
  await expectKept(repository, [asked.base, asked.left, asked.right])
  const given = await judged(repository, asked)
  const of = given.sides
  const { base, left, right } = given.whole
  const args = ['merge-tree', '--write-tree', '-z', `--merge-base=${of.base}`, of.left, of.right]
  const run = await repository.ask(args)
  if (run.code !== MERGED && run.code !== CLASHED) throw new Error(run.stderr.trim())
  const { tree, stages, conflicts } = toldOf(run.stdout)
  if (run.code === MERGED && given.clashes.length === 0)
    return { kind: 'merged', checkpoint: await checkpointOf(repository, tree, line) }

  // Where a file met a link, git gives one of them another name: that name is of nobody.
  const named = [...new Set([...stages.keys(), ...conflicts.flatMap(({ paths }) => paths)])]
  const [inBase, inLeft, inRight] = await Promise.all(
    [base, left, right].map(async side => {
      const entries = await treeEntries(repository, side)
      return new Map<string, string>(entries.map(({ path, state }) => [path, state]))
    }),
  )
  const stagesOf = (path: RelativePath): Stages => {
    const [base, left, right] = [inBase, inLeft, inRight].map(side => side!.get(path))
    return { ...(base && { base }), ...(left && { left }), ...(right && { right }) }
  }
  const isOfSomebody = (path: RelativePath) => Object.keys(stagesOf(path)).length > 0
  const found = await fewAtOnce(named.filter(isOfSomebody), path =>
    clashOf(repository, merger, path, stagesOf(path)),
  )
  const clashes = [...given.clashes, ...found].toSorted((one, other) =>
    one.path < other.path ? -1 : 1,
  )
  const invented = named.filter(path => !isOfSomebody(path)).map(path => ({ path, state: null }))
  const betweenMarks = clashes.filter(({ kind }) => kind === 'same-lines').map(({ path }) => path)
  const inTree = new Map<string, string>(
    (await entriesAt(repository, tree, betweenMarks)).map(({ path, state }) => [path, state]),
  )
  const clean = await withFiles(repository, tree, [
    ...invented,
    ...clashes.map(({ path }) => ({ path, state: inLeft!.get(path) ?? null })),
  ])
  const marked = await withFiles(repository, tree, [
    ...invented,
    ...clashes.map(({ path }) => {
      const state = inTree.get(path) ?? inLeft!.get(path)
      return { path, state: state === undefined ? null : withModeOf(state, stagesOf(path)) }
    }),
  ])
  const told =
    asked.names === undefined
      ? marked
      : await withSidesNamed(repository, marked, clashes, of, asked.names)
  return {
    kind: 'clashing',
    clashes,
    clean: await checkpointOf(repository, clean, line),
    marked: await checkpointOf(repository, told, line),
  }
}

export async function compose(
  repository: PrivateRepository,
  asked: Readonly<{ into: CheckpointId; files: readonly FileInPlace[]; line: string }>,
): Promise<Readonly<{ kind: 'composed'; checkpoint: CheckpointId }>> {
  const { into, files, line } = asked
  const from = [...new Set(files.flatMap(file => (file.kind === 'as-in' ? [file.checkpoint] : [])))]
  await expectKept(repository, [into, ...from])
  const states = new Map<CheckpointId, ReadonlyMap<string, string>>()
  for (const checkpoint of from) {
    const paths = files.flatMap(file =>
      file.kind === 'as-in' && file.checkpoint === checkpoint ? [file.path] : [],
    )
    const entries = await entriesAt(repository, checkpoint, paths)
    states.set(checkpoint, new Map(entries.map(({ path, state }) => [path, state])))
  }
  const put = await fewAtOnce(files, async file => {
    if (file.path.split('/').some(part => part === '..' || part.toLowerCase() === '.git'))
      throw unsupported(because('not-a-place', file.path))
    if (file.kind === 'as-in')
      return { path: file.path, state: states.get(file.checkpoint)!.get(file.path) ?? null }
    if (file.kind === 'state') return { path: file.path, state: file.state }
    const object = await writeObject(repository, Buffer.from(file.bytes))
    return { path: file.path, state: programState(object, file.isExecutable) }
  })
  const tree = await withFiles(repository, into, put)
  return { kind: 'composed', checkpoint: await checkpointOf(repository, tree, line) }
}

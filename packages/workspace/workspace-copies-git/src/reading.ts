import type {
  CheckpointChange,
  CheckpointId,
  CheckpointRead,
  RelativePath,
} from '@omne-harness/workspace-contract'
import { entryLines, fileOf, partsOf, stateOf, treeEntries } from './index-entries.ts'
import { expectKept, lines, textOf, type PrivateRepository } from './private-repository.ts'

/** `diff-tree -r -z`: for each file its modes, objects and what became of it, then its path, or both when it was renamed. */
function changesOf(said: Buffer): readonly CheckpointChange[] {
  const parts = textOf(said).split('\0')
  const changes: CheckpointChange[] = []
  for (let at = 0; at + 1 < parts.length;) {
    const [mode, nextMode, object, nextObject, became = ''] = parts[at]!.slice(1).split(' ')
    const before = fileOf(stateOf(mode!, object!))
    const after = fileOf(stateOf(nextMode!, nextObject!))
    const path = parts[at + 1] as RelativePath
    if (became.startsWith('R')) {
      const to = parts[at + 2] as RelativePath
      changes.push({ kind: 'renamed', from: path, path: to, before, after })
      at += 3
      continue
    }
    if (became === 'A') changes.push({ kind: 'added', path, after })
    else if (became === 'D') changes.push({ kind: 'removed', path, before })
    else changes.push({ kind: 'changed', path, before, after })
    at += 2
  }
  return changes
}

export async function compare(
  repository: PrivateRepository,
  from: CheckpointId,
  to: CheckpointId,
): Promise<Readonly<{ kind: 'compared'; changes: readonly CheckpointChange[] }>> {
  await expectKept(repository, [from, to])
  const args = ['diff-tree', '-r', '-z', '--raw', '--no-abbrev', '--find-renames', from, to]
  return { kind: 'compared', changes: changesOf((await repository.git(args)).stdout) }
}

export async function read(
  repository: PrivateRepository,
  checkpoint: CheckpointId,
  path: RelativePath,
  mostBytes: number,
): Promise<CheckpointRead> {
  await expectKept(repository, [checkpoint])
  const entry = (await treeEntries(repository, checkpoint, [path])).find(each => each.path === path)
  if (entry === undefined) return { kind: 'absent' }
  const { isExecutable, isLink } = fileOf(entry.state)
  const { object } = partsOf(entry.state)
  const bytes = Number((await repository.git(['cat-file', '-s', object])).stdout.toString('utf8'))
  if (bytes > mostBytes) return { kind: 'too-large', bytes }
  const { stdout } = await repository.git(['cat-file', 'blob', object])
  return isLink
    ? { kind: 'link', to: textOf(stdout) }
    : { kind: 'file', bytes: Uint8Array.from(stdout), isExecutable }
}

const NEWLINE = 0x0a

/** `cat-file --batch`: for each a line of its object, its kind and its size, the bytes, and the end of a line. */
function batchOf(said: Buffer, count: number): readonly Uint8Array[] {
  let at = 0
  return Array.from({ length: count }, () => {
    const end = said.indexOf(NEWLINE, at)
    const [object = '', kind = '', size = ''] = said.toString('latin1', at, end).split(' ')
    if (kind !== 'blob') throw new Error(`no content of a file is kept as ${object}: ${kind}`)
    const from = end + 1
    at = from + Number(size) + 1
    return Uint8Array.from(said.subarray(from, at - 1))
  })
}

export async function contents(
  repository: PrivateRepository,
  states: readonly string[],
  mostBytes: number,
): Promise<Readonly<{ kind: 'contents'; contents: readonly (Uint8Array | null)[] }>> {
  const objects = states.map(state => partsOf(state).object)
  if (objects.length === 0) return { kind: 'contents', contents: [] }
  const asked = (all: readonly string[]) => Buffer.from(all.map(each => `${each}\n`).join(''))
  const sizes = await repository.git(['cat-file', '--batch-check=%(objectsize)'], {
    input: asked(objects),
  })
  const told = sizes.stdout.toString('utf8').split('\n')
  // One that is missing is told of in words, so it is asked for and found out below.
  const fits = objects.map((_, at) => !(Number(told[at]) > mostBytes))
  const wanted = objects.filter((_, at) => fits[at])
  if (wanted.length === 0) return { kind: 'contents', contents: fits.map(() => null) }
  const { stdout } = await repository.git(['cat-file', '--batch'], { input: asked(wanted) })
  const read = batchOf(stdout, wanted.length)[Symbol.iterator]()
  return { kind: 'contents', contents: fits.map(fit => (fit ? read.next().value! : null)) }
}

/** Longer than this, the paths would not fit the command. */
const PATHS_GIVEN = 500
const FOUND_NONE = 1

export async function withLine(
  repository: PrivateRepository,
  checkpoint: CheckpointId,
  beginning: string,
  paths: readonly RelativePath[],
): Promise<Readonly<{ kind: 'found'; paths: readonly RelativePath[] }>> {
  await expectKept(repository, [checkpoint])
  if (paths.length === 0) return { kind: 'found', paths: [] }
  const pattern = `^${beginning.replace(/[\\.*[\]^$]/gu, String.raw`\$&`)}`
  const among = paths.length > PATHS_GIVEN ? [] : paths
  const args = ['grep', '-l', '-z', '-a', '-G', '-e', pattern, checkpoint, '--', ...among]
  const run = await repository.ask(args)
  if (run.code === FOUND_NONE) return { kind: 'found', paths: [] }
  if (run.code !== 0) throw new Error(run.stderr.trim())
  const found = new Set(lines(run.stdout).map(line => line.slice(checkpoint.length + 1)))
  return { kind: 'found', paths: paths.filter(path => found.has(path)) }
}

export async function bytesIn(
  repository: PrivateRepository,
  checkpoint: CheckpointId,
): Promise<Readonly<{ kind: 'counted'; bytes: number }>> {
  await expectKept(repository, [checkpoint])
  const { stdout } = await repository.git(['ls-tree', '-r', '-l', '-z', checkpoint])
  const sizes = entryLines(stdout).map(({ parts }) => Number(parts.at(-1)))
  return { kind: 'counted', bytes: sizes.reduce((all, bytes) => all + bytes, 0) }
}

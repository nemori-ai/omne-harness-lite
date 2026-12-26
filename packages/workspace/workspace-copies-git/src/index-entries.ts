import type { CheckpointFile, RelativePath } from '@omne-harness/workspace-contract'
import { lines, type PrivateRepository } from './private-repository.ts'

/** `state` is the mode and the object of a file, as git writes both. */
export type Entry = Readonly<{ path: RelativePath; state: string }>

const LINK = '120000'
const PROGRAM = '100755'
const OTHER_REPOSITORY = '160000'

export const stateOf = (mode: string, object: string): string => `${mode}:${object}`
export const partsOf = (state: string) => ({ mode: state.slice(0, 6), object: state.slice(7) })
export const isOtherRepository = ({ state }: Entry): boolean => state.startsWith(OTHER_REPOSITORY)
export const fileOf = (state: string): CheckpointFile => ({
  state,
  isExecutable: state.startsWith(PROGRAM),
  isLink: state.startsWith(LINK),
})
export const isRegular = (state: string): boolean => state.startsWith('100')
export const programState = (object: string, isExecutable: boolean): string =>
  stateOf(isExecutable ? PROGRAM : '100644', object)

/** Of `ls-files -s -z`, `ls-tree -r -z` and the conflicts of `merge-tree -z`: the parts, a tab, and the path. */
export const entryLines = (
  text: Buffer,
): readonly Readonly<{ parts: readonly string[]; path: RelativePath }>[] =>
  lines(text).map(line => {
    const tab = line.indexOf('\t')
    return { parts: line.slice(0, tab).split(' '), path: line.slice(tab + 1) as RelativePath }
  })

export const indexEntries = (text: Buffer): readonly Entry[] =>
  entryLines(text).map(({ parts: [mode, object], path }) => ({
    path,
    state: stateOf(mode!, object!),
  }))

export async function treeEntries(
  repository: PrivateRepository,
  tree: string,
  paths: readonly string[] = [],
): Promise<readonly Entry[]> {
  const { stdout } = await repository.git(['ls-tree', '-r', '-z', tree, '--', ...paths])
  return entryLines(stdout).map(({ parts: [mode, , object], path }) => ({
    path,
    state: stateOf(mode!, object!),
  }))
}

export const treeOf = async (repository: PrivateRepository, index: string): Promise<string> =>
  (await repository.git(['write-tree'], { index })).stdout.toString('utf8').trim()

/** The tree with these files as said, null for none. */
export async function withFiles(
  repository: PrivateRepository,
  tree: string,
  files: readonly Readonly<{ path: string; state: string | null }>[],
): Promise<string> {
  const goesFirst = files.toSorted(
    (one, other) => Number(one.state !== null) - Number(other.state !== null),
  )
  const said = goesFirst.map(({ path, state }) => {
    const { mode, object } = state === null ? { mode: '0', object: '0'.repeat(40) } : partsOf(state)
    return `${mode} ${object}\t${path}\0`
  })
  const input = Buffer.from(said.join(''))
  return repository.scratch(async index => {
    await repository.git(['read-tree', tree], { index })
    await repository.git(['update-index', '-z', '--replace', '--index-info'], { index, input })
    return treeOf(repository, index)
  })
}

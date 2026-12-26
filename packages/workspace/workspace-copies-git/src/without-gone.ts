import type { CheckpointId, RelativePath } from '@omne-harness/workspace-contract'
import { entriesAt, withFiles } from './index-entries.ts'
import { commitOf, lines, type PrivateRepository } from './private-repository.ts'

export type Sides = Readonly<{ base: CheckpointId; left: CheckpointId; right: CheckpointId }>

async function comingAndGoing(repository: PrivateRepository, from: string, to: string) {
  const args = ['diff-tree', '-r', '-z', '--name-status', '--no-renames', '--diff-filter=AD']
  const said = lines((await repository.git([...args, from, to])).stdout)
  const paths = (status: string) => said.filter((_, at) => at % 2 === 1 && said[at - 1] === status)
  return { came: paths('A'), gone: paths('D') }
}

const directoriesOf = (path: string): readonly string[] =>
  path.split('/').flatMap((_, at, parts) => (at === 0 ? [] : [parts.slice(0, at).join('/')]))

/**
 * Git may take a file that is gone on one side for one that has another name there now, and until 2.45 `merge-tree`
 * cannot be told not to. So the files that are gone are judged here, and git is given all three sides without them.
 * One whose place was taken by a directory, or whose directory by a file, is left to git, which tells of that.
 */
export async function withoutGone(
  repository: PrivateRepository,
  sides: Sides,
): Promise<Readonly<{ sides: Sides; clashing: readonly RelativePath[] }>> {
  const { base, left, right } = sides
  const changed = await Promise.all(
    [left, right].map(side => comingAndGoing(repository, base, side)),
  )
  const came = new Set(changed.flatMap(side => side.came))
  const cameBelow = new Set([...came].flatMap(directoriesOf))
  const gone = [...new Set(changed.flatMap(side => side.gone))].filter(
    path => !cameBelow.has(path) && !directoriesOf(path).some(directory => came.has(directory)),
  )
  if (gone.length === 0) return { sides, clashing: [] }

  const [inBase, inLeft, inRight] = await Promise.all(
    [base, left, right].map(async side => {
      const entries = await entriesAt(repository, side, gone)
      return new Map(entries.map(({ path, state }) => [path as string, state]))
    }),
  )
  const clashing = gone.filter(path => {
    const kept = inLeft!.get(path) ?? inRight!.get(path)
    return kept !== undefined && kept !== inBase!.get(path)
  })
  const without = async (side: CheckpointId) => {
    const files = gone.map(path => ({ path, state: null }))
    return commitOf(repository, await withFiles(repository, side, files))
  }
  return {
    sides: {
      base: await without(base),
      left: await without(left),
      right: await without(right),
    },
    clashing: clashing as RelativePath[],
  }
}

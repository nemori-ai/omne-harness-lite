import type {
  CheckpointId,
  Checkpoints,
  CopyWhy,
  RelativePath,
} from '@omne-harness/workspace-contract'
import { MARKS } from './dependencies.ts'
import { kept } from './trouble.ts'

const BETWEEN = '======='
const MOST_BYTES = 4 * 1024 * 1024

function clashedIn(why: CopyWhy | null): readonly RelativePath[] {
  const rework = why?.kind === 'given-up' ? why.rework : why
  return rework?.kind === 'clashing' ? rework.clashes.map(({ path }) => path) : []
}

/** Its own marks tell of themselves. The line between the two sides is one anybody may write, so it counts where the file clashed, and only above as many as there were. */
export async function marksLeft(
  checkpoints: Pick<Checkpoints, 'read' | 'withLine'>,
  { base, now }: Readonly<{ base: CheckpointId; now: CheckpointId }>,
  why: CopyWhy | null,
  changed: readonly RelativePath[],
): Promise<readonly RelativePath[]> {
  const between = async (at: CheckpointId, path: RelativePath) => {
    const read = kept(await checkpoints.read(at, path, MOST_BYTES))
    if (read.kind !== 'file') return 0
    const lines = new TextDecoder().decode(read.bytes).split(/\r?\n/u)
    return lines.filter(line => line === BETWEEN).length
  }
  const marked = new Set<RelativePath>()
  for (const mark of MARKS)
    for (const path of kept(await checkpoints.withLine(now, mark, changed)).paths) marked.add(path)
  for (const path of clashedIn(why).filter(each => changed.includes(each) && !marked.has(each)))
    if ((await between(now, path)) > (await between(base, path))) marked.add(path)
  return [...marked].toSorted()
}

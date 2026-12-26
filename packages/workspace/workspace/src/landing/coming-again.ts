import type { FileNotWritten, LandingStop } from '@omne-harness/workspace-contract'
import { digestOf } from '../gate.ts'
import type { LandingDeps, WithCopy } from './dependencies.ts'
import { notWritable } from './expecting.ts'
import type { Counted } from './remembered.ts'
import { stateOf, type FileBetween } from './trees.ts'

const MOST_TAKEN = 5
const FILES_TOLD = 20

export const copyCannotTake = (files: readonly FileNotWritten[]): LandingStop => ({
  kind: 'copy-cannot-take',
  files: files.slice(0, FILES_TOLD),
  count: files.length,
})

/** The same again means that it did not get into the copy. And while more goes on coming, others do not wait for the place. */
export async function stopComing(
  { contents }: Pick<LandingDeps, 'contents'>,
  { inCopy }: Pick<WithCopy, 'inCopy'>,
  brought: readonly FileBetween[],
  counted: Counted,
): Promise<LandingStop | null> {
  const what = digestOf(brought.map(({ path, to }) => [path, stateOf(to)]))
  if (counted.brought === what) {
    const found = await notWritable(contents, inCopy.root, brought)
    const files =
      found.length > 0 ? found : brought.map(({ path }) => ({ path, why: 'changing' as const }))
    return copyCannotTake(files)
  }
  counted.brought = what
  counted.timesTaken += 1
  return counted.timesTaken > MOST_TAKEN ? { kind: 'source-keeps-changing' } : null
}

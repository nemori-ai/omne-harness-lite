import type { CheckpointId, FileState, RelativePath } from '@omne-harness/workspace-contract'
import { Hindered, kept } from '../copies/trouble.ts'
import type { Taking } from '../copy-txn.ts'
import { recordSide, type LandingDeps, type WithCopy } from './dependencies.ts'
import { fileWriterIn } from './file-writing.ts'
import { between, eachContent, stateOf, type FileBetween } from './trees.ts'

const TRIES = 4

const isLinked = ({ from, to }: FileBetween) => from?.isLink === true || to?.isLink === true

/** Writes into the copy what the source brought, whoever writes there meanwhile, and answers what the copy is counted from then. After a stop it is asked again and goes on. */
export async function takeIn(
  { contents }: Pick<LandingDeps, 'contents'>,
  landing: Omit<WithCopy, 'source'>,
  taking: Taking,
): Promise<CheckpointId> {
  const { checkpoints, inCopy, copy, line } = landing
  const write = fileWriterIn(contents, inCopy.root)
  const left = new Set<RelativePath>()
  const overDirectory = new Set<RelativePath>()

  const lay = async (checkpoint: CheckpointId, files: readonly FileBetween[]) => {
    const paths = files.map(({ path }) => path)
    if (paths.length > 0)
      kept(await checkpoints.layFiles({ checkpoint, directory: inCopy.root.root, paths }))
  }

  /** How it is to be, with whatever was written there since kept beside what came. */
  async function targetFrom(now: CheckpointId): Promise<CheckpointId> {
    if (now === taking.left || now === taking.into) return taking.into
    const sides = { base: taking.left, left: now, right: taking.into, line }
    const merge = kept(await checkpoints.merge(sides))
    if (merge.kind === 'merged') return merge.checkpoint
    merge.clashes.forEach(({ path }) => left.add(path))
    return merge.clean
  }

  for (let tries = 1; ; tries += 1) {
    const { checkpoint: now } = kept(await recordSide(landing, inCopy, line))
    const target = await targetFrom(now)
    const files = (await between(checkpoints, now, target)).filter(({ path }) => !left.has(path))
    if (files.length === 0) break
    if (tries > TRIES) {
      files.forEach(({ path }) => left.add(path))
      break
    }
    const isLaid = (file: FileBetween) => isLinked(file) || overDirectory.has(file.path)
    await lay(target, files.filter(isLaid))
    const written = files
      .filter(file => !isLaid(file))
      .map(file => ({ file, states: [stateOf(file.from), stateOf(file.to)] as FileState[] }))
    await eachContent(checkpoints, written, async ({ file }, [from = null, to = null]) => {
      const came = await write({ file, from, to })
      if (came.kind === 'cannot' || came.kind === 'no-room') left.add(file.path)
      else if (came.kind === 'gone') throw new Hindered('never', 'the copy is not there any more')
      else if (came.kind === 'away' || came.kind === 'unknown')
        throw new Hindered('now', `${file.path} in the copy could not be written`)
      else if (came.kind === 'elsewhere' && file.from === null) {
        const there = await contents.stat({ ...inCopy.root, path: file.path })
        if (there.kind === 'read' && there.value.kind === 'directory') overDirectory.add(file.path)
      }
    })
  }

  // What could not be taken is still to come: it is counted from where it was.
  const files = [...left].map(path => ({
    path,
    kind: 'as-in' as const,
    checkpoint: copy.origin.base,
  }))
  return files.length === 0
    ? taking.base
    : kept(await checkpoints.compose({ into: taking.base, files, line })).checkpoint
}

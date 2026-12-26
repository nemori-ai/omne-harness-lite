import { Hindered, kept } from '../copies/trouble.ts'
import { SIDES } from '../copies/dependencies.ts'
import { recordSide, type LandingDeps, type WithCopy } from './dependencies.ts'
import type { FileCame, FileGiven } from './file-writing.ts'
import { theirsAside } from './put-aside.ts'
import { composed, placed, statesIn } from './rounds.ts'
import { between, eachContent, stateOf, type FileBetween } from './trees.ts'

const TRIES = 8
const NAMES = { left: SIDES.copy, right: `${SIDES.copy}, written while the source came into it` }

/** Whoever works in the copy may write in the instant the system does. What they wrote is theirs, so it goes back to where it was, and what came of the source is seen beside it. */
export const givingBack = (
  { contents }: Pick<LandingDeps, 'contents'>,
  landing: Omit<WithCopy, 'source'>,
  write: (given: FileGiven) => Promise<FileCame>,
) =>
  async function giveBack({ path, from, to }: FileBetween, id: string): Promise<void> {
    const { inCopy, checkpoints, line } = landing
    const [was, came] = [stateOf(from), stateOf(to)]
    for (let tries = 1; ; tries += 1) {
      const { checkpoint: now } = kept(await recordSide(landing, inCopy, line))
      const aside = { file: { path, from, to }, id }
      const theirs = await theirsAside(contents, landing, inCopy.root, now, aside)
      const present = (await statesIn(landing, now, [path])).get(path) ?? null
      if (theirs === null || theirs === present) return
      const { checkpoint: back, left } = await placed(landing, now, new Map([[path, theirs]]))
      // They made a directory of it since, so they took the file away themselves.
      if (left.size > 0) return
      const target = async () => {
        if (present === came) return back
        const base = await composed(landing, now, new Map([[path, was]]))
        const sides = { base, left: now, right: back, line, names: NAMES }
        const merge = kept(await checkpoints.merge(sides))
        return merge.kind === 'merged' ? merge.checkpoint : merge.marked
      }
      const [file] = (await between(checkpoints, now, await target())).filter(
        each => each.path === path,
      )
      if (file === undefined) return
      let answer: FileCame = { kind: 'gone' }
      const states = [stateOf(file.from), stateOf(file.to)]
      await eachContent(checkpoints, [{ states }], async (_, [before = null, after = null]) => {
        answer = await write({ file, from: before, to: after })
      })
      const { kind, overwritten = null } = answer as FileCame & { overwritten?: string | null }
      if (kind === 'written') {
        if (overwritten !== null) await giveBack(file, overwritten)
        return
      }
      if (kind !== 'elsewhere' || tries >= TRIES)
        throw new Hindered('now', `what was written to ${path} in the copy is not back there yet`)
    }
  }

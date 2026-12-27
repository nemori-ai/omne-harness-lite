import { changedLines, type LineSpan } from '@omne-harness/line-changes'
import type { CheckpointId, RelativePath } from '@omne-harness/workspace-contract'
import { linesAt } from '../copies/detail.ts'
import { kept } from '../copies/trouble.ts'
import type { RoundCheckpoints } from '../copy-txn.ts'
import { statesIn, type Trees } from './rounds.ts'
import { takenOut } from './taken-out.ts'
import { between } from './trees.ts'

type Lines = readonly string[]
const WORDS = /\p{Script=Han}+|[\p{L}\p{N}_]+/gu
const IS_HAN = /^\p{Script=Han}/u
const wordsOf = (lines: Lines): ReadonlySet<string> => new Set(lines.join('\n').match(WORDS))

/** Whether a word that was brought is there. Between two Han characters nothing says where a word ends. */
const saysOneOf = (words: readonly string[], lines: Lines): boolean => {
  const [text, all] = [lines.join('\n'), wordsOf(lines)]
  return words.some(word => (IS_HAN.test(word) ? text.includes(word) : all.has(word)))
}

const without = (lines: Lines, known: Lines): readonly string[] => {
  const all = wordsOf(known)
  return [...wordsOf(lines)].filter(word => !all.has(word))
}
const at = (lines: Lines, { start, count }: LineSpan): Lines => lines.slice(start, start + count)

/** Whether anything of what made `after` out of `before` is there still, whatever else was written since: a line as it was brought, a word of one that was written over, or the gap where lines were removed. */
export function isStillThere(before: Lines, after: Lines, now: Lines): boolean {
  const since = changedLines(after, now)
  const isGapThere = (removed: Lines, line: number) => {
    const over = since.find(
      ({ before: { start, count } }) => line >= start && line <= start + count,
    )
    if (over === undefined) return true
    const words = without(removed, at(after, over.before))
    return words.length > 0 && !saysOneOf(words, at(now, over.after))
  }
  const isLineThere = (was: Lines, line: number) => {
    const over = since.find(({ before: { start, count } }) => line >= start && line < start + count)
    const text = after[line] ?? ''
    if (over === undefined) return text.trim() !== ''
    return saysOneOf(without([text], was), at(now, over.after))
  }
  return changedLines(before, after).some(({ before: was, after: is }) =>
    is.count === 0
      ? isGapThere(at(before, was), is.start)
      : at(after, is).some((_, line) => isLineThere(at(before, was), is.start + line)),
  )
}

/** Which files of the source hold any of what these rounds brought. Told by what is there now, and not by whether anybody was at it. */
export async function leftOf(
  trees: Trees,
  rounds: readonly RoundCheckpoints[],
  now: CheckpointId,
  seen: CheckpointId | null,
): Promise<readonly RelativePath[]> {
  const last = rounds.at(-1)
  if (last === undefined) return []
  const { checkpoints, line } = trees
  const after = last.after
  const { into: before } = await takenOut(trees, after, rounds)
  const merge = kept(await checkpoints.merge({ base: after, left: now, right: before, line }))
  const clean = merge.kind === 'merged' ? merge.checkpoint : merge.clean
  const left = new Set((await between(checkpoints, now, clean)).map(({ path }) => path))
  const met = (merge.kind === 'merged' ? [] : merge.clashes).map(({ path }) => path)
  const [isNow, wasThen] = await Promise.all(
    [now, seen ?? after].map(at => statesIn(trees, at, met)),
  )
  const brought = await statesIn(trees, after, met)
  for (const path of met) {
    const [was, is, there] = await Promise.all(
      [before, after, now].map(at => linesAt(checkpoints, at, path)),
    )
    const isBrought = brought.get(path) === null
    if (isBrought || isNow!.get(path) === null) {
      if (isNow!.get(path) === brought.get(path)) left.add(path)
    } else if (was == null || is == null || there == null) {
      if (isNow!.get(path) === wasThen!.get(path)) left.add(path)
    } else if (isStillThere(was, is, there)) left.add(path)
  }
  return [...left]
}

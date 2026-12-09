const HANDOVER_MS = 5000
const KEPT = 8
const ENOUGH = 40

export type BlockMarks = Readonly<{ whole: boolean; wrapped: boolean }>

type Kept = { language: string; code: string; at: number; marks: BlockMarks }

const kept: Kept[] = []

const now = (): number =>
  /* wall-clock: operation-timing -- What a reader set on a block is kept only across the redraw of its message; presentation only. */ performance.now()

const fresh = (at: number): void => {
  for (let index = kept.length - 1; index >= 0; index -= 1)
    if (at - kept[index]!.at > HANDOVER_MS) kept.splice(index, 1)
}

export function keepMarks(
  language: string,
  before: string | null,
  code: string,
  marks: BlockMarks,
): void {
  const at = now()
  fresh(at)
  const held = kept.find(each => each.language === language && each.code === before)
  if (held === undefined) kept.push({ language, code, at, marks })
  else Object.assign(held, { code, at, marks })
  if (kept.length > KEPT) kept.shift()
}

export function dropMarks(language: string, code: string | null): void {
  const at = kept.findIndex(each => each.language === language && each.code === code)
  if (at >= 0) kept.splice(at, 1)
}

export function takeMarks(language: string, code: string): BlockMarks | null {
  fresh(now())
  let best = -1
  for (const [at, each] of kept.entries()) {
    const start = each.code.trimEnd()
    if (each.language !== language || start.length < Math.min(code.trimEnd().length, ENOUGH))
      continue
    if (!code.startsWith(start)) continue
    if (best < 0 || start.length > kept[best]!.code.trimEnd().length) best = at
  }
  if (best < 0) return null
  return kept.splice(best, 1)[0]!.marks
}

import type { MergeAnswer, MergeChange, MergePlace, MergeRequest } from '../src/merging.ts'

/** A text of two lines that change, and one between them that never does. */
export const placeIn = (text: string, place: number): string => text.charAt(place * 4)

export const withPlace = (text: string, place: number, value: string): string =>
  place === 0 ? `${value}\n=\n${placeIn(text, 1)}\n` : `${placeIn(text, 0)}\n=\n${value}\n`

/** `settles`: an overlap is taken for the draft without a word, which is how a merge loses what others wrote. */
export function mergeOfTwo(request: MergeRequest, settles = false): MergeAnswer {
  const [base, draft, now] = [String(request.base), String(request.draft), String(request.now)]
  const changes: MergeChange[] = []
  const overlaps: MergePlace[] = []
  let content = draft
  for (const place of [0, 1]) {
    const span = { start: place * 2, count: 1 }
    const spans = { base: span, draft: span, now: span }
    const was = placeIn(base, place)
    const mine = placeIn(draft, place)
    const theirs = placeIn(now, place)
    if (mine === was && theirs === was) continue
    if (mine === theirs) changes.push({ ...spans, by: 'both' })
    else if (theirs === was) changes.push({ ...spans, by: 'draft' })
    else if (mine === was) {
      changes.push({ ...spans, by: 'now' })
      content = withPlace(content, place, theirs)
    } else if (settles) changes.push({ ...spans, by: 'draft' })
    else overlaps.push(spans)
  }
  return overlaps.length > 0
    ? { kind: 'overlapping', overlaps, changes }
    : { kind: 'merged', content, changes }
}

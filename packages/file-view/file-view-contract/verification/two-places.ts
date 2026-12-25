import type { MergeAnswer, MergeChange, MergePlace, MergeRequest } from '../src/merging.ts'

/** A text of two lines that change, each of which can be missing, and one between them that never does. */
export const placeIn = (text: string, place: number): string =>
  (text.split('=\n')[place] ?? '').charAt(0)

const lineOf = (value: string): string => (value === '' ? '' : `${value}\n`)

export const withPlace = (text: string, place: number, value: string): string => {
  const [first, second] = [placeIn(text, 0), placeIn(text, 1)]
  return place === 0
    ? `${lineOf(value)}=\n${lineOf(second)}`
    : `${lineOf(first)}=\n${lineOf(value)}`
}

const spanOf = (text: string, place: number) => ({
  start: place === 0 ? 0 : lineOf(placeIn(text, 0)).length / 2 + 1,
  count: lineOf(placeIn(text, place)).length / 2,
})

/** `settles`: an overlap is taken for the draft without a word, which is how a merge loses what others wrote. */
export function mergeOfTwo(request: MergeRequest, settles = false): MergeAnswer {
  const [base, draft, now] = [String(request.base), String(request.draft), String(request.now)]
  const changes: MergeChange[] = []
  const overlaps: MergePlace[] = []
  let content = draft
  for (const place of [0, 1]) {
    const spans = {
      base: spanOf(base, place),
      draft: spanOf(draft, place),
      now: spanOf(now, place),
    }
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

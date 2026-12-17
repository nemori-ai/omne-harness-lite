import type { DispatchDocument } from '@omne-harness/model/commands'
import { growingContentOf, type ModelBlock, type VisibleBlock } from '@omne-harness/model-contract'
import type { StoredPart } from './documents.ts'
import { comparePartKeys, sameStored, storedText } from './documents.ts'
import { commandTextBytes, textChunks } from '@omne-harness/sql-contract'
import { sealOver, sealWith } from './sealed-content.ts'

/** From this many small content parts at the end of one block, they are merged into whole parts. */
export const PART_MERGE_THRESHOLD = 64

export type PartPlan = Readonly<{ remove: readonly StoredPart[]; insert: readonly StoredPart[] }>

type At = Readonly<{ seq: number; position: number }>
type Content = StoredPart & Readonly<{ kind: 'append' }>

function grows(prior: VisibleBlock, next: VisibleBlock | undefined): boolean {
  if (next === undefined) return false
  if (sameStored(prior, next)) return true
  if (prior.kind !== 'growing' || prior.index !== next.index) return false
  if (next.kind === 'sealed') return true
  return (
    prior.mode === next.mode &&
    prior.content === next.content &&
    (next.mode === 'replace' || next.value.startsWith(prior.value))
  )
}

const contentRows = (at: At, from: number, text: string, bytes: number): Content[] =>
  textChunks(text, bytes).map((delta, offset) => ({
    ...at,
    part: from + offset,
    kind: 'append',
    delta,
  }))

function sealRows(
  at: At,
  from: number,
  index: string,
  block: ModelBlock,
  bytes: number,
): StoredPart[] {
  const { text, ...seal } = sealWith(block, storedText)
  const rows = contentRows(at, from, text, bytes)
  return [...rows, { ...at, part: from + rows.length, kind: 'seal', index, ...seal }]
}

function fresh(at: At, value: VisibleBlock, bytes: number): StoredPart[] {
  if (value.kind === 'sealed') return sealRows(at, 0, value.index, value.block, bytes)
  const open: StoredPart = {
    ...at,
    part: 0,
    kind: 'open',
    index: value.index,
    mode: value.mode,
    ...growingContentOf(value),
  }
  if (value.value === '') return [open]
  return value.mode === 'append'
    ? [open, ...contentRows(at, 1, value.value, bytes)]
    : [open, { ...at, part: 1, kind: 'replace', value: value.value }]
}

function step(
  at: At,
  rows: readonly StoredPart[],
  prior: VisibleBlock | undefined,
  next: VisibleBlock,
  bytes: number,
): PartPlan {
  if (prior === undefined) return { remove: [], insert: fresh(at, next, bytes) }
  if (sameStored(prior, next)) return { remove: [], insert: [] }
  const part = rows.reduce((last, row) => Math.max(last, row.part + 1), 0)
  if (next.kind === 'sealed') {
    const over =
      prior.kind === 'growing' && prior.mode === 'append' ? sealOver(next.block, prior.value) : null
    return over === null
      ? { remove: rows, insert: sealRows(at, part, next.index, next.block, bytes) }
      : { remove: [], insert: [{ ...at, part, kind: 'seal', index: next.index, ...over }] }
  }
  if (next.mode === 'append' && prior.kind === 'growing')
    return {
      remove: [],
      insert: contentRows(at, part, next.value.slice(prior.value.length), bytes),
    }
  return {
    remove: rows.filter(row => row.kind === 'replace'),
    insert: [{ ...at, part, kind: 'replace', value: next.value }],
  }
}

const isContent = (part: StoredPart): part is Content => part.kind === 'append'
const keyOf = (part: At): string => `${part.seq}:${part.position}`

// The small parts at the end of a growing block are merged once there are many; a part that is
// at least half of the budget is never written again.
function bound(stored: readonly StoredPart[], plan: PartPlan, bytes: number): PartPlan {
  const removed = new Set(plan.remove)
  let insert = [...plan.insert]
  const remove = [...plan.remove]
  for (const key of new Set(insert.filter(isContent).map(keyOf))) {
    if (insert.some(part => part.kind === 'seal' && keyOf(part) === key)) continue
    const growth = [...stored.filter(part => !removed.has(part)), ...insert]
      .filter(isContent)
      .filter(part => keyOf(part) === key)
      .sort(comparePartKeys)
    let from = growth.length
    while (from > 0 && commandTextBytes(growth[from - 1]?.delta ?? '') * 2 < bytes) from -= 1
    const small = growth.slice(from)
    const first = small[0]
    if (first === undefined || small.length < PART_MERGE_THRESHOLD) continue
    const folded = new Set<StoredPart>(small)
    const text = small.map(part => part.delta).join('')
    remove.push(...stored.filter(part => folded.has(part)))
    insert = [
      ...insert.filter(part => !folded.has(part)),
      ...contentRows(first, first.part, text, bytes),
    ]
  }
  return { remove, insert }
}

export function planParts(
  stored: readonly StoredPart[],
  before: readonly DispatchDocument[],
  after: readonly DispatchDocument[],
  bytes: number,
): PartPlan {
  const remove: StoredPart[] = stored.filter(part => part.seq >= after.length)
  const insert: StoredPart[] = []
  after.forEach((dispatch, seq) => {
    const rows = stored.filter(part => part.seq === seq)
    const prior = before[seq]?.blocks ?? []
    const next = dispatch.blocks
    if (prior.some((block, at) => !grows(block, next[at]))) {
      remove.push(...rows)
      next.forEach((block, position) => insert.push(...fresh({ seq, position }, block, bytes)))
      return
    }
    next.forEach((block, position) => {
      const planned = step(
        { seq, position },
        rows.filter(row => row.position === position),
        prior[position],
        block,
        bytes,
      )
      remove.push(...planned.remove)
      insert.push(...planned.insert)
    })
  })
  return bound(stored, { remove, insert }, bytes)
}

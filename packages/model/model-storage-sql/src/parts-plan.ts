import type { DispatchDocument } from '@omne-harness/model/commands'
import { growingContentOf, type VisibleBlock } from '@omne-harness/model-contract'
import type { StoredPart } from './documents.ts'
import { comparePartKeys, sameStored } from './documents.ts'

/** Above this many append parts of one block, the parts are folded into one row. */
export const PART_MERGE_THRESHOLD = 64

export type PartPlan = Readonly<{ remove: readonly StoredPart[]; insert: readonly StoredPart[] }>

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

function fresh(seq: number, position: number, value: VisibleBlock): StoredPart[] {
  if (value.kind === 'sealed')
    return [{ seq, position, part: 0, kind: 'seal', index: value.index, block: value.block }]
  const open: StoredPart = {
    seq,
    position,
    part: 0,
    kind: 'open',
    index: value.index,
    mode: value.mode,
    ...growingContentOf(value),
  }
  if (value.value === '') return [open]
  return [
    open,
    value.mode === 'append'
      ? { seq, position, part: 1, kind: 'append', delta: value.value }
      : { seq, position, part: 1, kind: 'replace', value: value.value },
  ]
}

function step(
  seq: number,
  position: number,
  rows: readonly StoredPart[],
  prior: VisibleBlock | undefined,
  next: VisibleBlock,
): PartPlan {
  if (prior === undefined) return { remove: [], insert: fresh(seq, position, next) }
  if (sameStored(prior, next)) return { remove: [], insert: [] }
  const part = rows.reduce((last, row) => Math.max(last, row.part + 1), 0)
  if (next.kind === 'sealed')
    return {
      remove: rows,
      insert: [{ seq, position, part, kind: 'seal', index: next.index, block: next.block }],
    }
  if (next.mode === 'append' && prior.kind === 'growing')
    return {
      remove: [],
      insert: [
        {
          seq,
          position,
          part,
          kind: 'append',
          delta: next.value.slice(prior.value.length),
        },
      ],
    }
  return {
    remove: rows.filter(row => row.kind === 'replace'),
    insert: [{ seq, position, part, kind: 'replace', value: next.value }],
  }
}

function bound(stored: readonly StoredPart[], plan: PartPlan): PartPlan {
  const removed = new Set(plan.remove)
  let insert = [...plan.insert]
  const remove = [...plan.remove]
  const blocks = new Set(insert.map(part => `${part.seq}:${part.position}`))
  for (const key of blocks) {
    const growth = [...stored.filter(part => !removed.has(part)), ...insert]
      .filter((part): part is StoredPart & { kind: 'append' } => part.kind === 'append')
      .filter(part => `${part.seq}:${part.position}` === key)
      .sort(comparePartKeys)
    const first = growth[0]
    if (first === undefined || growth.length < PART_MERGE_THRESHOLD) continue
    const folded = new Set<StoredPart>(growth)
    remove.push(...stored.filter(part => folded.has(part)))
    insert = [
      ...insert.filter(part => !folded.has(part)),
      { ...first, delta: growth.map(part => part.delta).join('') },
    ]
  }
  return { remove, insert }
}

export function planParts(
  stored: readonly StoredPart[],
  before: readonly DispatchDocument[],
  after: readonly DispatchDocument[],
): PartPlan {
  const remove: StoredPart[] = stored.filter(part => part.seq >= after.length)
  const insert: StoredPart[] = []
  after.forEach((dispatch, seq) => {
    const rows = stored.filter(part => part.seq === seq)
    const prior = before[seq]?.blocks ?? []
    const next = dispatch.blocks
    if (prior.some((block, at) => !grows(block, next[at]))) {
      remove.push(...rows)
      next.forEach((block, position) => insert.push(...fresh(seq, position, block)))
      return
    }
    next.forEach((block, position) => {
      const planned = step(
        seq,
        position,
        rows.filter(row => row.position === position),
        prior[position],
        block,
      )
      remove.push(...planned.remove)
      insert.push(...planned.insert)
    })
  })
  return bound(stored, { remove, insert })
}

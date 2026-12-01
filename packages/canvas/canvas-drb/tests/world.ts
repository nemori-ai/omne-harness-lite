import {
  itemSchema,
  pileSchema,
  type Canvas,
  type CallContext,
  type LookAnswer,
} from '@omne-harness/canvas-contract'
import { createCanvasPileKind, type PileChanges } from '@omne-harness/canvas-drb'
import type { Asker, ResourceRef, Role, TenantId } from '@omne-harness/drb-contract'

export const ASKER: Asker = { tenant: 'tenant-1' as TenantId, principal: 'p1' }
export const ROLE: Role = { name: 'moodboard', purpose: 'the pictures picked' }
export const pile = (identity = 'p1', scope?: string): ResourceRef => ({
  kind: 'canvas.pile',
  identity,
  ...(scope === undefined ? {} : { scope }),
})

const WHEN = '2026-11-30T10:00:00.000Z'
const item = (id: string, inPile: string | null, state: 'on' | 'off' = 'on') =>
  itemSchema.parse({
    id,
    reference: { kind: 'media', ref: id },
    state,
    at: { x: 0, y: 0 },
    size: null,
    rank: 0,
    pile: inPile,
    locked: false,
    by: { kind: 'human' },
    when: WHEN,
  })

/** A canvas with the pile p1 (named) holding a and b, the pile p2 holding c, an item d in no pile and an item e taken off p1. */
export const CANVAS: Canvas = {
  sheet: {
    width: 100,
    height: 100,
    grid: 10,
    size: { min: { width: 10, height: 10 }, max: { width: 1000, height: 1000 } },
    footprint: { width: 100, height: 100 },
  },
  items: [
    item('a', 'p1'),
    item('b', 'p1'),
    item('c', 'p2'),
    item('d', null),
    item('e', null, 'off'),
  ],
  piles: [
    pileSchema.parse({
      id: 'p1',
      name: 'Mood',
      at: { x: 0, y: 0 },
      by: { kind: 'human' },
      when: WHEN,
    }),
    pileSchema.parse({
      id: 'p2',
      name: null,
      at: { x: 50, y: 0 },
      by: { kind: 'human' },
      when: WHEN,
    }),
  ],
  revision: 7,
}

/** The canvas port as a double: the answer is set by the test, and every context it was asked with is kept. */
export function canvasWorld(changes?: PileChanges) {
  const asked: CallContext[] = []
  let answer: LookAnswer | Error = { kind: 'done', value: CANVAS }
  const kind = createCanvasPileKind({
    async look(ctx) {
      asked.push(ctx)
      if (answer instanceof Error) throw answer
      return answer
    },
    ...(changes === undefined ? {} : { changes }),
  })
  return {
    kind,
    asked,
    answers(next: LookAnswer | Error) {
      answer = next
    },
  }
}

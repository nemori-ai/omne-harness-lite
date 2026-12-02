import { createCanvasPileKind } from '@omne-harness/canvas-drb'
import { resourceKindCases, type KindSubject } from '@omne-harness/drb-contract/testing'
import { describe, it } from 'vitest'
import { ASKER, CANVAS, ROLE, pile } from './world.ts'

const CHANGES = { source: 'canvas.piles', event: 'changed' }

async function subject(): Promise<KindSubject> {
  return {
    kind: createCanvasPileKind({
      changes: CHANGES,
      look: async ctx =>
        ctx.subject === 'p1' ? { kind: 'done', value: CANVAS } : { kind: 'denied' },
    }),
    blind: createCanvasPileKind({
      changes: CHANGES,
      look: async () => ({ kind: 'basis-unavailable' }),
    }),
    asker: ASKER,
    stranger: { ...ASKER, principal: 'p2' },
    role: ROLE,
    found: pile('p1'),
    absent: pile('p9'),
    observable: pile('p1'),
    partial: {},
  }
}

describe('canvas.pile answers as every resource kind does', () => {
  it.each(resourceKindCases.map(each => [each.name, each] as const))('%s', async (_name, each) => {
    await each.run(subject)
  })
})

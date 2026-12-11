import { expect, it } from 'vitest'
import { loopVoidable, type LoopRecordView } from '../src/index.ts'

const act = (call: number, action: string, slot: unknown) =>
  ({ call, action, verdict: null, sent: true, slot, held: false, said: false }) as never

it('voids a sent action of a batch only as the act of that call and that action, and only before its slot', () => {
  const view = {
    calls: [],
    acts: [act(1, 'a', null), act(1, 'b', { kind: 'filled' }), act(2, 'b', null)],
  } as unknown as Pick<LoopRecordView, 'calls' | 'acts'>
  expect(loopVoidable(view, 2, 'b' as never)).toBe('tool')
  expect(loopVoidable(view, 1, 'b' as never)).toBeNull()
  expect(loopVoidable(view, 2, 'a' as never)).toBeNull()
  expect(loopVoidable(view, 3, 'b' as never)).toBeNull()
})

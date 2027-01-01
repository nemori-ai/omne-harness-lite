import { expect, it } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import { createForwardedEnds, forwardedControl } from '../src/forwarded-ends.ts'
import { callId, operationId } from './coordinator-values.ts'

const target = { call: callId('target'), admission: operationId('admit'), request: {} as never }
const end = {
  principal: 'alice',
  tenant: {} as never,
  target,
  operation: forwardedControl(callId('parent'), operationId('stop-1')),
  intent: { kind: 'stop' } as const,
}
const UNKNOWN_CALL = { kind: 'invalid', field: 'call', reason: 'unknown-call' }

function rig(answers: readonly object[], admission: object = succeed({})) {
  const left = [...answers]
  const steps: string[] = []
  const ends = createForwardedEnds(
    {
      control: async () => {
        steps.push('control')
        return left.shift() as never
      },
    },
    {
      admissions: {
        admit: async () => {
          steps.push('admit')
          return admission as never
        },
      },
      instances: {
        schedule: async () => {
          steps.push('schedule')
          throw new Error('away')
        },
      },
    },
  )
  return { steps, sent: () => ends(end) }
}

it('names one control of the target for one control of its parent', () => {
  expect(forwardedControl(callId('parent'), operationId('stop-1'))).toBe(end.operation)
  expect(forwardedControl(callId('parent'), operationId('stop-2'))).not.toBe(end.operation)
})

it('a target registered and not admitted yet is admitted first, so it ends before it starts', async () => {
  const f = rig([fail(UNKNOWN_CALL), succeed({})])
  expect(await f.sent()).toBe(true)
  expect(f.steps).toEqual(['control', 'admit', 'control', 'schedule'])
})

it.each([
  ['taken', [succeed({})], undefined, true],
  ['refused for good', [fail({ kind: 'denied', action: 'control' })], undefined, true],
  ['refused while the target starts', [fail({ kind: 'unsupported' })], undefined, false],
  ['not known', [fail({ kind: 'commit-unknown' })], undefined, false],
  ['of a target never admitted', [fail(UNKNOWN_CALL)], fail({ kind: 'denied' }), true],
  ['of a target nobody can admit now', [fail(UNKNOWN_CALL)], fail({ kind: 'unavailable' }), false],
] as const)('a control %s', async (_, answers, admission, isOver) => {
  expect(await rig(answers, admission).sent()).toBe(isOver)
})

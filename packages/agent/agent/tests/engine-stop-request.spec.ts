import { describe, expect, it } from 'vitest'
import type { LoopRecordEntry, LoopRecordRead } from '@omne-harness/agent-contract'
import { fail, succeed } from '@omne-harness/operation-result'
import { ControlSteps } from '../src/engine/control-steps.ts'
import type { LoopDrive } from '../src/engine/drive.ts'
import { createScriptedAccessCheck } from '../src/testing/index.ts'
import { execution } from './journal-support.ts'
import { alice } from './loop-support.ts'

const stopped: LoopRecordEntry = {
  kind: 'agent-member',
  call: 2,
  point: 'before_model_call',
  action: null,
  index: 0,
  conclusion: { output: { kind: 'stop', terminal: 'cancelled', reason: 'a secret in the input' } },
}
const read = { entries: [stopped], controls: [] } as unknown as LoopRecordRead

function stepsWith(answer: 'requested' | 'denied') {
  const requests: unknown[] = []
  const access = createScriptedAccessCheck<string>()
  const host = {
    access: alice,
    execution: execution(),
    unless: () => Promise.resolve('idle'),
    deps: {
      access: access.port,
      loops: {
        runs: {
          request: (input: unknown) => {
            requests.push(input)
            return Promise.resolve(
              answer === 'requested'
                ? succeed('requested' as const)
                : fail({ kind: 'denied' as const, action: 'cancel-run' }),
            )
          },
        },
      },
    },
  }
  return { steps: new ControlSteps(host as unknown as LoopDrive<string, never>), requests }
}

describe("a member's stop as cancelled", () => {
  it('asks Session once to cancel the Run, then holds the drive until the cancel comes', async () => {
    const { steps, requests } = stepsWith('requested')
    expect(await steps.askStop(read)).toBe('idle')
    expect(await steps.askStop(read)).toBe('idle')
    expect(requests).toEqual([
      expect.objectContaining({ execution: execution(), reason: expect.anything() }),
    ])
  })

  it('is as if no stop came once Session refuses it, and is not asked again', async () => {
    const { steps, requests } = stepsWith('denied')
    expect(await steps.askStop(read)).toBeNull()
    expect(await steps.askStop(read)).toBeNull()
    expect(requests).toHaveLength(1)
  })
})

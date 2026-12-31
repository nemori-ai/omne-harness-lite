import { describe, expect, it, vi } from 'vitest'
import { fail, succeed } from '@omne-harness/operation-result'
import type {
  ControlProgress,
  SessionCallControl,
  WorkSnapshot,
} from '@omne-harness/session-contract'
import { memoryAccess, operationId } from '@omne-harness/session-contract/testing'
import { createDirectControl } from '../src/direct-control.ts'
import { defaultSchedulingPolicy } from '../src/policy.ts'
import type { SessionDiagnostic } from '../src/diagnostics.ts'
import { Lifecycle } from '../src/lifecycle.ts'
import type { Scheduling } from '../src/scheduling.ts'

const access = memoryAccess('tester', 'direct-control')
const ref = { tenant: access.tenant, session: access.session }
const producer = { kind: 'tool', call: 'call-bg' } as const
const snapshot = {
  backgroundPlaceholders: ['c1'],
  consumptions: [{ id: 'c1', binding: { producer } }],
} as unknown as WorkSnapshot
const stop = {
  operation: operationId('stop'),
  target: { kind: 'producer', producer },
  intent: { kind: 'control', value: { kind: 'stop-call', producer } },
  state: 'propagating',
  pending: [producer],
} as ControlProgress

function frame(port: SessionCallControl | null) {
  const holder = { port }
  const waits: (() => void)[] = []
  const waited: number[] = []
  const said: SessionDiagnostic[] = []
  const scheduling = {
    wait: (milliseconds: number) => {
      waited.push(milliseconds)
      return new Promise(resolve => waits.push(() => resolve('elapsed')))
    },
  } as unknown as Scheduling<string>
  const direct = createDirectControl({
    port: { current: () => holder.port },
    lifecycle: new Lifecycle(item => said.push(item)),
    policy: defaultSchedulingPolicy,
    scheduling,
  })
  const elapse = async () => {
    for (const resolve of waits.splice(0)) resolve()
    await new Promise(resolve => setTimeout(resolve, 5))
  }
  return { holder, direct, elapse, waited: () => waited, said: () => said }
}

describe('the direct sender of backgrounded-call controls', () => {
  it('waits while the port is away and sends once it is present', async () => {
    const sent = vi.fn<SessionCallControl['control']>(async () => succeed('recorded' as const))
    const f = frame(null)
    f.direct.launch(ref, snapshot, stop)
    await f.elapse()
    expect(sent).not.toHaveBeenCalled()
    f.holder.port = { control: sent }
    await f.elapse()
    expect(sent).toHaveBeenCalledTimes(1)
  })

  it('does not send again once recorded; after forget the same control is sent anew', async () => {
    const sent = vi.fn<SessionCallControl['control']>(async () => succeed('recorded' as const))
    const f = frame({ control: sent })
    f.direct.launch(ref, snapshot, stop)
    await f.elapse()
    f.direct.launch(ref, snapshot, stop)
    await f.elapse()
    expect(sent).toHaveBeenCalledTimes(1)
    f.direct.forget({ ...ref, session: 'other' as typeof ref.session }, stop.operation)
    f.direct.launch(ref, snapshot, stop)
    await f.elapse()
    expect(sent).toHaveBeenCalledTimes(1)
    f.direct.forget(ref, stop.operation)
    f.direct.launch(ref, snapshot, stop)
    await f.elapse()
    expect(sent).toHaveBeenCalledTimes(2)
  })

  it('a definite refusal ends the sends; a throw and an unknown commit are asked again', async () => {
    const refused = vi.fn<SessionCallControl['control']>(async () => fail({ kind: 'unsupported' }))
    const f = frame({ control: refused })
    f.direct.launch(ref, snapshot, stop)
    await f.elapse()
    await f.elapse()
    expect(refused).toHaveBeenCalledTimes(1)
    const flaky = vi
      .fn<SessionCallControl['control']>()
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce(fail({ kind: 'commit-unknown', operation: stop.operation }))
      .mockResolvedValue(succeed('recorded'))
    const g = frame({ control: flaky })
    g.direct.launch(ref, snapshot, stop)
    for (let i = 0; i < 4; i += 1) await g.elapse()
    expect(flaky).toHaveBeenCalledTimes(3)
  })

  it.each(['port', 'answer'] as const)(
    'away for longer than any count of tries (%s): the stop is sent until it is taken, and said once',
    async away => {
      const answers = vi.fn<SessionCallControl['control']>(async () =>
        fail({ kind: 'unavailable', owner: 'tool', diagnostic: 'away' }),
      )
      const f = frame(away === 'port' ? null : { control: answers })
      f.direct.launch(ref, snapshot, stop)
      for (let i = 0; i < 40; i += 1) await f.elapse()
      f.direct.launch(ref, snapshot, stop)
      await f.elapse()
      const taken = vi.fn<SessionCallControl['control']>(async () => succeed('recorded' as const))
      f.holder.port = { control: taken }
      await f.elapse()
      expect(taken).toHaveBeenCalledTimes(1)
      await f.elapse()
      expect(taken).toHaveBeenCalledTimes(1)
      if (away === 'answer') expect(answers).toHaveBeenCalledTimes(41)
      expect(f.said()).toEqual([
        expect.objectContaining({ owner: 'C2', step: 'control', reason: 'still-owed' }),
      ])
      expect(Math.max(...f.waited())).toBe(300_000)
      expect(f.waited().slice(0, 7)).toEqual([
        10_000, 10_000, 10_000, 10_000, 10_000, 10_000, 20_000,
      ])
    },
  )

  it('a control that is not propagating sends nothing', async () => {
    const sent = vi.fn<SessionCallControl['control']>(async () => succeed('recorded' as const))
    const f = frame({ control: sent })
    f.direct.launch(ref, snapshot, { ...stop, state: 'reconciled' })
    await f.elapse()
    expect(sent).not.toHaveBeenCalled()
  })
})

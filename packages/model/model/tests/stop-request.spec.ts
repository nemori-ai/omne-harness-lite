import { expect, it, vi } from 'vitest'
import type { ControlState, Revision } from '@omne-harness/model-contract'
import { createStopAsk } from '../src/stop-request.ts'

const revision = '1' as Revision
const signal = new AbortController().signal
const input = {} as never
const entry = () => ({ demand: {} as never, execution: {} as never })
const requested = (intent: 'cancel' | 'end'): ControlState => ({
  kind: 'requested',
  intent,
  operation: 'operation-1' as never,
  propagation: 'pending',
  upstream: 'unknown',
})

function asker() {
  const cancelJob = vi.fn(async () => 'requested' as const)
  const recordPropagation = vi.fn(async () => ({ ok: {} }) as never)
  const refresh = vi.fn()
  const askStop = createStopAsk({
    send: { cancelJob } as never,
    commands: { recordPropagation } as never,
    refresh,
  })
  return { askStop, cancelJob, recordPropagation, refresh }
}

it('asks an overdue job to stop when nobody asked it, and records nothing a control would hold', async () => {
  const ask = asker()
  const answer = await ask.askStop(
    entry(),
    { control: { kind: 'none' }, revision },
    input,
    signal,
    true,
  )
  expect(answer).toEqual({ ok: undefined })
  expect(ask.cancelJob).toHaveBeenCalledTimes(1)
  expect(ask.recordPropagation).not.toHaveBeenCalled()
})

it('records the ask of a cancelled call as sent when the upstream takes it', async () => {
  const ask = asker()
  await ask.askStop(entry(), { control: requested('cancel'), revision }, input, signal, false)
  expect(ask.cancelJob).toHaveBeenCalledTimes(1)
  expect(ask.recordPropagation).toHaveBeenCalledWith(
    expect.objectContaining({ expected: revision, propagation: 'sent' }),
  )
  expect(ask.refresh).toHaveBeenCalledTimes(1)
})

it('leaves a call that asked to end alone until its deadline passes', async () => {
  const ask = asker()
  await ask.askStop(entry(), { control: requested('end'), revision }, input, signal, false)
  expect(ask.cancelJob).not.toHaveBeenCalled()
  expect(ask.recordPropagation).not.toHaveBeenCalled()
})

it('asks the upstream once for one job, and still records what came of it when the record did not stand', async () => {
  const ask = asker()
  ask.recordPropagation.mockResolvedValueOnce({ failure: { kind: 'unavailable' } } as never)
  const job = entry()
  const state = { control: requested('cancel'), revision }
  expect(await ask.askStop(job, state, input, signal, false)).toEqual({
    failure: { kind: 'unavailable' },
  })
  expect(await ask.askStop(job, state, input, signal, false)).toEqual({ ok: undefined })
  expect(ask.cancelJob).toHaveBeenCalledTimes(1)
  expect(ask.recordPropagation).toHaveBeenCalledTimes(2)
  expect(ask.recordPropagation).toHaveBeenLastCalledWith(
    expect.objectContaining({ expected: revision, propagation: 'sent' }),
  )
  expect(ask.refresh).toHaveBeenCalledTimes(1)
})

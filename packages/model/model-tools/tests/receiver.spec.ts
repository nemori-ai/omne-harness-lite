import { describe, expect, it } from 'vitest'
import { decodeResultVersion, type ModelDelivery } from '@omne-harness/model-contract'
import type { WaitRecord } from '@omne-harness/tool-contract'
import {
  callCompletion,
  createModelsReceiver,
  verifyModelsHandoff,
  type CallWaits,
  type SendAnswer,
} from '../src/index.ts'
import { contentOf } from '../src/outcome.ts'
import { SESSION, TOOL_CALL, VERSION, delivery, ids, value, wait } from './deliveries.ts'
import { TENANT } from './world.ts'

function world(read: CallWaits | 'throws', answer: SendAnswer | null | 'throws' = 'sent') {
  const scheduled: string[] = []
  const sent: { session: string; text: string; wake: boolean; request: string }[] = []
  const receiver = createModelsReceiver({
    callOf: async () => {
      if (read === 'throws') throw new Error('Tool is down')
      return read
    },
    schedule: async (_tenant, call) => void scheduled.push(call),
    sessions: () =>
      answer === null
        ? undefined
        : {
            send: async (_tenant, input) => {
              sent.push({
                session: input.session,
                text: input.text,
                wake: input.wake,
                request: input.request,
              })
              if (answer === 'throws') throw new Error('Session is down')
              return answer
            },
          },
  })
  const push = (given: ModelDelivery = delivery()) =>
    receiver.push({
      access: { principal: 'model', tenant: TENANT },
      delivery: given,
      signal: new AbortController().signal,
    })
  return { push, scheduled, sent }
}

const call = (settled: boolean, ...waits: WaitRecord[]): CallWaits => ({
  kind: 'read',
  value: { settled, waits },
})
const SAVED = { ok: { key: delivery().key, evidence: callCompletion(ids.call, VERSION) } }

describe('the receiver of the results of Models calls', () => {
  it('asks Tool to drive a call whose wait is open, and answers unavailable so that Model pushes again', async () => {
    const { push, scheduled, sent } = world(call(false, wait('open')))
    expect(await push()).toEqual({
      failure: { kind: 'unavailable', dependency: '@omne-harness/model-tools' },
    })
    expect(scheduled).toEqual([TOOL_CALL])
    expect(sent).toEqual([])
  })

  it('answers saved for a result the call took, with the proof the handoff check accepts, and sends nothing', async () => {
    const { push, scheduled, sent } = world(call(true, wait('continued')))
    const answer = await push()
    expect(answer).toEqual(SAVED)
    expect(scheduled).toEqual([])
    expect(sent).toEqual([])
    if (!('ok' in answer)) throw new Error('saved')
    const handoff = {
      call: ids.call,
      result: VERSION,
      consumer: ids.consumer,
      evidence: { kind: 'retained', custody: answer.ok.evidence },
    }
    expect(verifyModelsHandoff(handoff)).toEqual(answer.ok.evidence)
    expect(
      verifyModelsHandoff({ ...handoff, result: value(decodeResultVersion('mrver_3')) }),
    ).toBeNull()
  })

  it('sends the result into the session of a call that ended without taking it, and wakes it unless the call was stopped', async () => {
    const ended = world(call(true, wait('terminal')))
    expect(await ended.push()).toEqual(SAVED)
    expect(ended.sent).toEqual([
      {
        session: SESSION,
        text: expect.stringContaining('What it gave:\nseven'),
        wake: true,
        request: expect.stringMatching(/^model-result\/sha256:[0-9a-f]{64}$/u),
      },
    ])
    const stopped = world(call(true, wait('cancelled')))
    expect(await stopped.push()).toEqual(SAVED)
    expect(stopped.sent.map(item => item.wake)).toEqual([false])
    const unknown = world({ kind: 'read', value: null })
    expect(await unknown.push()).toEqual(SAVED)
    expect(unknown.sent.map(item => item.wake)).toEqual([true])
  })

  it('maps what the session answers: unknown stays unknown, archived is denied, and no session or no port is unavailable', async () => {
    const ended = call(true, wait('terminal'))
    const unavailable = {
      failure: { kind: 'unavailable', dependency: '@omne-harness/model-tools' },
    }
    expect(await world(ended, 'unknown').push()).toEqual({ failure: { kind: 'outcome-unknown' } })
    expect(await world(ended, { refused: 'archived' }).push()).toEqual({
      failure: { kind: 'denied' },
    })
    expect(await world(ended, { refused: 'no-such-session' }).push()).toEqual(unavailable)
    expect(await world(ended, null).push()).toEqual(unavailable)
    expect(await world({ kind: 'unavailable' }).push()).toEqual(unavailable)
  })

  it('refuses a reference that names no Model call and a live delivery', async () => {
    const { push } = world(call(false, wait('open')))
    const stranger = { ...delivery().key, reference: 'not-a-reference' as never }
    expect(await push({ ...delivery(), key: stranger })).toMatchObject({
      failure: { kind: 'invalid', field: 'key' },
    })
    const live = {
      kind: 'live',
      key: { kind: 'live', reference: ids.reference, from: 0, to: 0 },
      consumer: ids.consumer,
      frames: [],
    } as const
    expect(await push(live)).toMatchObject({ failure: { kind: 'invalid', field: 'kind' } })
  })

  it('sends one result under one request: the same again under the same, another version under another', async () => {
    const ended = call(true, wait('terminal'))
    const first = world(ended)
    await first.push()
    await first.push()
    const [one, again] = first.sent.map(item => item.request)
    expect(again).toBe(one)
    const later = value(decodeResultVersion('mrver_3'))
    const other = { ...delivery(), key: { ...delivery().key, result: later } }
    await first.push(other)
    expect(first.sent[2]?.request).not.toBe(one)
  })

  it('takes a session that throws as unknown, and a Tool that throws as unavailable', async () => {
    expect(await world(call(true, wait('terminal')), 'throws').push()).toEqual({
      failure: { kind: 'outcome-unknown' },
    })
    expect(await world('throws').push()).toEqual({
      failure: { kind: 'unavailable', dependency: '@omne-harness/model-tools' },
    })
  })

  it('takes an account of a Models call: its cost stays in the facts of Model', async () => {
    const { push, sent, scheduled } = world(call(false, wait('open')))
    const key = {
      kind: 'account',
      reference: ids.reference,
      dispatch: 'mdisp_one',
      revision: '1',
    } as const
    const account = { kind: 'account', key, consumer: ids.consumer, account: {} } as never
    const answer = await push(account)
    expect(answer).toMatchObject({
      ok: {
        key,
        evidence: { owner: '@omne-harness/model-tools', record: ids.call, revision: '1' },
      },
    })
    const again = await push({ ...(account as object), key: { ...key, revision: '2' } } as never)
    if (!('ok' in answer) || !('ok' in again)) throw new Error('taken')
    expect(again.ok.evidence.digest).not.toBe(answer.ok.evidence.digest)
    expect([sent, scheduled]).toEqual([[], []])
  })

  it('reads a chat as its text, the partial text of a reply cut short included', () => {
    const partial = { kind: 'partial', content: 'text', value: 'two', trims: [] } as const
    const thinking = { kind: 'partial', content: 'thinking', value: 'hmm', trims: [] } as const
    expect(contentOf('chat', [partial, thinking] as never)).toBe('two')
    expect(contentOf('chat', [])).toBe('')
  })
})

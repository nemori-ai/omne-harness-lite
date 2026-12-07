// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type { AgentLoopJournal, LoopRecordEntry } from '@omne-harness/agent-contract'
import type { ModelInvocationRef } from '@omne-harness/model-contract'
import { appendedTo, loopJournal } from './loop-world.ts'
import { hostService, openW2World, replyText, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const LOST = { owner: 'model', record: 'lost', revision: '1', digest: 'sha256:lost' }
const DOWN = { kind: 'unavailable', dependency: 'upstream', diagnostic: 'cannot say' } as const
const voided = (landed: readonly LoopRecordEntry[]) =>
  landed.filter(entry => entry.kind === 'voided')

// The Model replies `texts[index]` to the call of that index; a call whose index is held waits until its gate opens.
async function world(
  texts: readonly string[],
  held: readonly number[] = [],
  delays?: readonly number[],
) {
  const gates = texts.map(() => Promise.withResolvers<void>())
  const w = await openW2World({
    model: a => {
      const gate = held.includes(a.index) ? gates[a.index] : undefined
      return {
        parts: [replyText(`reply-${a.index}`, texts[a.index] ?? 'unscripted')],
        reason: 'stop',
        ...(gate === undefined ? {} : { hold: gate.promise }),
      }
    },
    ...(delays === undefined ? {} : { reconciliationDelaysMs: delays }),
  })
  worlds.push(w)
  const open = () => gates.forEach(gate => gate.resolve())
  return { w, calls: hostService(w, 'models').calls, landed: appendedTo(w), gates, open }
}

const completed = async (w: W2World) => {
  await w.until(async () => (await w.lastOutcome()) !== null, 30_000)
  return w.lastOutcome()
}

describe('a main model call the Model cannot answer about while the execution advances (Agent SPEC 113, 228)', () => {
  it('keeps its identity: nothing is sent or prepared again, and it is asked again at a later check', async () => {
    const { w, calls, landed, open } = await world(['the reply'], [0])
    const admit = calls.admit.bind(calls)
    const contact = calls.contact.bind(calls)
    const admitted: string[] = []
    calls.admit = async input => {
      admitted.push(`${input.call}/${input.operation}`)
      await admit(input)
      throw new Error('the answer of the admission was lost')
    }
    let down = true
    const asked: string[] = []
    calls.contact = input => {
      asked.push(w.clock.now())
      return down ? Promise.resolve({ failure: DOWN }) : contact(input)
    }
    const requests = hostService(w, 'requests')
    const prepare = requests.prepare.bind(requests)
    let prepares = 0
    requests.prepare = input => {
      prepares += 1
      return prepare(input)
    }
    try {
      await w.createSession('model-unanswered')
      await w.accept('in-1', 'say something')
      await w.until(() => asked.length >= 3, 15_000)
      expect(new Set(asked).size, 'asked again at later checks').toBeGreaterThanOrEqual(2)
      const before = prepares
      await w.until(() => asked.length >= 5, 15_000)
      expect(prepares).toBe(before)
      expect(admitted).toHaveLength(1)
      down = false
    } finally {
      open()
    }
    expect(await completed(w)).toBe('completed')
    expect(admitted).toHaveLength(1)
    expect(voided(landed)).toEqual([])
    expect(w.modelCalls).toHaveLength(1)
  })
})

describe('a main model call whose admission answers conflict (G11-2)', () => {
  it('goes on when the Model holds the call: the identity is not sent again and nothing is voided', async () => {
    const { w, calls, landed } = await world(['the reply'])
    const admit = calls.admit.bind(calls)
    const admitted: string[] = []
    calls.admit = async input => {
      admitted.push(`${input.call}/${input.operation}`)
      await admit(input)
      return { failure: { kind: 'conflict', operation: input.operation, revision: '1' } } as never
    }
    await w.createSession('model-conflict-held')
    await w.accept('in-1', 'say something')
    expect(await completed(w)).toBe('completed')
    expect(admitted).toHaveLength(1)
    expect(voided(landed)).toEqual([])
  })

  it('goes on when the Model took no call: the intent is voided and sent once under a new identity', async () => {
    const { w, calls, landed } = await world(['the reply', 'the reply again'])
    const admit = calls.admit.bind(calls)
    const contact = calls.contact.bind(calls)
    const admitted: string[] = []
    let refused: ModelInvocationRef | null = null
    calls.admit = input => {
      admitted.push(`${input.call}/${input.operation}`)
      if (admitted.length > 1) return admit(input)
      return Promise.resolve({
        failure: { kind: 'conflict', operation: input.operation, revision: '1' },
      } as never)
    }
    calls.contact = input => {
      refused ??= input.reference
      return input.reference === refused
        ? Promise.resolve({ ok: { kind: 'not-accepted' as const } })
        : contact(input)
    }
    await w.createSession('model-conflict-unheld')
    await w.accept('in-1', 'say something')
    expect(await completed(w)).toBe('completed')
    expect(admitted).toHaveLength(2)
    expect(new Set(admitted).size).toBe(2)
    expect(voided(landed)).toEqual([expect.objectContaining({ cause: 'not-accepted' })])
  })
})

// The first call is lost while it is held; the next is sent and held; then the lost call's result comes late.
async function lostThenLate(name: string) {
  const { w, calls, landed, gates, open } = await world(
    ['the late reply', 'the second reply'],
    [0, 1],
  )
  const contact = calls.contact.bind(calls)
  let lost: ModelInvocationRef | 'next' | null = null
  calls.contact = input => {
    if (lost === 'next') lost = input.reference
    return lost === input.reference && voided(landed).length === 0
      ? Promise.resolve({ ok: { kind: 'lost' as const, evidence: LOST } })
      : contact(input)
  }
  try {
    await w.createSession(name)
    await w.accept('in-1', 'say something')
    await w.until(() => w.modelCalls.length === 1, 15_000)
    lost = 'next'
    await w.until(() => w.modelCalls.length === 2, 15_000)
    const before = landed.length
    gates[0]?.resolve()
    await w.until(() => w.replies.length === 1, 15_000)
    await new Promise(resolve => setTimeout(resolve, 500))
    expect(landed.slice(before)).toEqual([])
  } finally {
    open()
  }
  return { w, landed }
}

describe('a main model call the Model answers lost (Agent SPEC 118–121)', () => {
  it('a result of the lost call that arrives late moves nothing in the record: the next call ends the execution', async () => {
    const { w, landed } = await lostThenLate('model-lost-late')
    await w.until(() => landed.some(entry => entry.kind === 'finished'), 20_000)
    expect(landed.filter(entry => entry.kind === 'finished')).toEqual([
      { kind: 'finished', outcome: { kind: 'complete' }, standing: expect.any(Object) },
    ])
    expect(voided(landed)).toEqual([expect.objectContaining({ cause: 'lost' })])
    expect(w.modelCalls).toHaveLength(2)
  })

  it('a result of the lost call that arrives late changes nothing: the Run ends completed, its history without it', async () => {
    const { w } = await lostThenLate('model-lost-late-run')
    expect(await completed(w)).toBe('completed')
    const history = JSON.stringify(await w.modelView())
    expect(history).toContain('the second reply')
    expect(history).not.toContain('the late reply')
  })

  it('a close of the lost call that did not land asks the Model again and voids the call once', async () => {
    const { w, calls, landed, open } = await world(['the lost reply', 'the reply again'], [0])
    const contact = calls.contact.bind(calls)
    let lost: ModelInvocationRef | 'next' | null = null
    let asks = 0
    calls.contact = input => {
      if (lost === 'next') lost = input.reference
      if (lost !== input.reference) return contact(input)
      asks += 1
      return Promise.resolve({ ok: { kind: 'lost' as const, evidence: LOST } })
    }
    const journal = loopJournal(w) as Pick<AgentLoopJournal<unknown>, 'appendLoop'>
    const append = journal.appendLoop.bind(journal)
    let closes = 0
    journal.appendLoop = input => {
      if (!String(input.operation).endsWith('-lost')) return append(input)
      closes += 1
      if (closes > 1) return append(input)
      return Promise.resolve({
        failure: { kind: 'unavailable', owner: 'test-journal', diagnostic: 'away' },
      })
    }
    try {
      await w.createSession('model-lost-again')
      await w.accept('in-1', 'say something')
      await w.until(() => w.modelCalls.length === 1, 15_000)
      lost = 'next'
      await w.until(() => w.modelCalls.length === 2, 15_000)
      expect(closes).toBe(2)
      expect(asks).toBeGreaterThanOrEqual(3)
      // The lost call's result stays out of this case: only the next call's reply comes.
      expect(await completed(w)).toBe('completed')
    } finally {
      open()
    }
    expect(voided(landed)).toEqual([expect.objectContaining({ cause: 'lost' })])
    expect(w.modelCalls).toHaveLength(2)
    expect(await w.logOf(['call.voided'])).toHaveLength(1)
  })
})

describe('a main model call this process sent (Agent SPEC 111, 113)', () => {
  it('is not asked about when the wait for its result begins', async () => {
    // No check comes on its own within the test: an ask could only come with the start of the wait.
    const { w, calls, open } = await world(['the reply'], [0], [3_600_000])
    const contact = calls.contact.bind(calls)
    let asks = 0
    calls.contact = input => {
      asks += 1
      return contact(input)
    }
    try {
      await w.createSession('model-just-sent')
      await w.accept('in-1', 'say something')
      await w.until(() => w.modelCalls.length === 1, 15_000)
      await w.until(async () => (await w.modelReferences()).length === 1, 15_000)
      await new Promise(resolve => setTimeout(resolve, 1_000))
      expect(asks).toBe(0)
    } finally {
      open()
    }
    expect(await completed(w)).toBe('completed')
  })

  it('is waited for when the Model says it has a result that is not in yet: nothing is voided or sent again', async () => {
    const { w, calls, landed, open } = await world(['the reply'], [0])
    const admit = calls.admit.bind(calls)
    const admitted: string[] = []
    calls.admit = async input => {
      admitted.push(`${input.call}/${input.operation}`)
      await admit(input)
      throw new Error('the answer of the admission was lost')
    }
    let asks = 0
    calls.contact = () => {
      asks += 1
      return Promise.resolve({ ok: { kind: 'settled' as const } })
    }
    try {
      await w.createSession('model-settled')
      await w.accept('in-1', 'say something')
      await w.until(() => asks >= 3, 15_000)
      expect(voided(landed)).toEqual([])
      expect(admitted).toHaveLength(1)
    } finally {
      open()
    }
    expect(await completed(w)).toBe('completed')
    expect(admitted).toHaveLength(1)
    expect(voided(landed)).toEqual([])
    expect(w.modelCalls).toHaveLength(1)
  })
})

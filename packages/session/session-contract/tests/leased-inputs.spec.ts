import { describe, expect, it } from 'vitest'
import type { Message } from '@omne-harness/message'
import {
  decide,
  expectedRevision,
  inputFateOfRows,
  INPUT_FATE_KINDS,
  inputsToDeliver,
  judgeRunStart,
  reduce,
  type HistoryEntry,
  type InputId,
  type SessionLogConsequence,
  type WorkSnapshot,
} from '@omne-harness/session-contract'
import {
  creation,
  evidence,
  operationId,
  ordinaryInput,
  pendingReasonsOf,
  succeeded,
} from '@omne-harness/session-contract/testing'
import { decodeEntry, type SessionEntry } from '../src/entries.ts'
import { validateFrontierBatch } from '../src/frontier-state.ts'
import { deliverTaken, open, scene } from './scene.ts'

type Scene = ReturnType<typeof scene>
const VISIBLE = { toHuman: true, toModel: true }
const id = (name: string) => name as InputId

const assistant = (name: string): Message =>
  ({
    id: `msg_assistant000000000000${name}`,
    role: 'assistant',
    blocks: [{ kind: 'text', id: `${name}/text`, visibility: VISIBLE, text: 'an answer' }],
  }) as unknown as Message

async function handIn(s: Scene, input: string) {
  const { run } = await s.active()
  succeeded(
    await s.commit({
      kind: 'receive',
      input: {
        ...s.base,
        operation: operationId(`hand-${input}-${run.run}`),
        fact: {
          kind: 'input-handover',
          execution: run.execution.execution,
          input: id(input),
          result: { kind: 'accepted', receipt: evidence(`accepted/${input}/${run.run}`) },
        },
      },
    }),
    `hand over ${input}`,
  )
}

async function interpret(s: Scene, sequence: string, consequences: SessionLogConsequence[]) {
  const { run } = await s.active()
  succeeded(
    await s.project(
      {
        ...s.base,
        run: run.run,
        execution: run.execution.execution,
        sequence,
        revision: String(Number(sequence) + 1),
        source: evidence(`event/${run.run}/${sequence}`),
        consequences,
      },
      operationId(`interpret-${run.run}-${sequence}`),
    ),
    `interpret ${sequence}`,
  )
}

const told = (s: Scene, sequence: string, inputs: readonly string[]) =>
  interpret(s, sequence, [
    {
      kind: 'input-taken',
      batch: {
        id: `batch-${sequence}-${inputs.join('-')}` as never,
        ordered: inputs.map(id),
        watermark: evidence(`watermark/${sequence}`),
      },
    },
  ])

async function take(s: Scene, sequence: string, inputs: readonly string[]) {
  await deliverTaken(s, sequence, inputs, sequence)
  await told(s, sequence, inputs)
}

async function reply(s: Scene, name: string, written: string) {
  const { run } = await s.active()
  succeeded(
    await s.commit({
      kind: 'recordMessage',
      input: {
        ...s.base,
        operation: operationId(`message-${name}`),
        participation: {
          execution: run.execution.execution,
          operation: `agent-message-${name}`,
          joint: 'message',
          written,
          handover: evidence(`agent/message/${name}`),
        },
        value: {
          message: assistant(name),
          source: evidence(`agent/source/${name}`),
          admission: evidence(`agent/admission/${name}`),
          consumption: null,
        },
      },
    }),
    'assistant message',
  )
}

const finishCommand = (s: Scene, snapshot: WorkSnapshot) => {
  if (snapshot.run.kind !== 'active') throw new Error('no active Run')
  return {
    kind: 'finishRun' as const,
    input: {
      ...s.base,
      operation: operationId(`finish-${snapshot.run.run}`),
      run: snapshot.run.run,
      expected: expectedRevision(snapshot, 'finishRun'),
      bounded: { kind: 'uninterpretable' as const, evidence: evidence('agent/uninterpretable') },
    },
  }
}

async function fail(s: Scene) {
  succeeded(await s.commit(finishCommand(s, await s.read())), 'finishRun')
  return s.read()
}

async function failedWithFirstTaken() {
  const s = await open()
  await handIn(s, 'first')
  await take(s, '1', ['first'])
  return { s, failed: await fail(s) }
}

describe('a failed Run returns the inputs it took and did not answer', () => {
  it('1. the taken input is pending again and the session waits for a person', async () => {
    const { failed } = await failedWithFirstTaken()
    expect(failed.run).toMatchObject({ kind: 'terminal', terminal: { outcome: 'failed' } })
    expect(failed.pending).toEqual(['first'])
    expect(failed.unanswered).toBeUndefined()
    expect(failed.awaitingPerson).toBe(true)
    expect(judgeRunStart(failed, 'interactive')).toEqual({ kind: 'awaiting-person' })
    expect(pendingReasonsOf(failed)).not.toContain('inputs')
  })

  it('2. a new ordinary input ends the wait and the returned input comes first', async () => {
    const { s } = await failedWithFirstTaken()
    await s.accept('second')
    const after = await s.read()
    expect(after.pending).toEqual(['first', 'second'])
    expect(after.awaitingPerson).toBeUndefined()
    expect(judgeRunStart(after, 'interactive')).toEqual({
      kind: 'eligible',
      initial: ['first', 'second'],
    })
    expect(pendingReasonsOf(after)).toContain('inputs')
  })

  it('3. an answer closes the lease of the inputs taken before it; later ones return ahead of the pending', async () => {
    const s = await open()
    await s.accept('third')
    await s.accept('later')
    await handIn(s, 'first')
    await take(s, '1', ['first'])
    await reply(s, 'answer-first', '2')
    await handIn(s, 'third')
    await take(s, '2', ['third'])
    const failed = await fail(s)
    expect(failed.pending).toEqual(['third', 'later'])
    expect(failed.awaitingPerson).toBe(true)
  })

  it('4. a cancelled Run settles what it took: nothing returns and no one is awaited', async () => {
    const s = await open()
    await handIn(s, 'first')
    await take(s, '1', ['first'])
    const { run } = await s.active()
    succeeded(
      await s.commit({
        kind: 'cancelRun',
        input: { ...s.base, operation: operationId('cancel'), run: run.run, urgency: 'graceful' },
      }),
      'cancelRun',
    )
    const after = await s.read()
    expect(after.run).toMatchObject({ kind: 'terminal', terminal: { outcome: 'cancelled' } })
    expect(after.pending).toEqual([])
    expect(after.unanswered).toBeUndefined()
    expect(after.awaitingPerson).toBeUndefined()
  })

  it('5. a completed Run leaves no open lease and the next Run may start', async () => {
    const s = await open()
    await s.accept('second')
    await handIn(s, 'first')
    await take(s, '1', ['first'])
    expect((await s.read()).unanswered).toEqual(['first'])
    await reply(s, 'answer', '2')
    await interpret(s, '2', [
      {
        kind: 'ended',
        outcome: 'completed',
        cause: null,
        disposition: evidence('complete'),
        end: null,
      },
    ])
    const after = await s.read()
    expect(after.run).toMatchObject({ kind: 'terminal', terminal: { outcome: 'completed' } })
    expect(after.unanswered ?? []).toEqual([])
    expect(after.awaitingPerson).toBeUndefined()
    expect(judgeRunStart(after, 'interactive')).toEqual({ kind: 'eligible', initial: ['second'] })
  })

  it('6. a failed Run that took nothing keeps the pending inputs and waits for a person', async () => {
    const s = await open()
    await s.accept('second')
    const failed = await fail(s)
    expect(failed.pending).toEqual(['first', 'second'])
    expect(failed.awaitingPerson).toBe(true)
  })

  it('7. a frozen session releases the returned inputs with the failed terminal', async () => {
    const s = await open()
    await s.accept('second')
    await handIn(s, 'first')
    await take(s, '1', ['first'])
    succeeded(
      await s.commit({
        kind: 'freeze',
        input: {
          ...s.base,
          operation: operationId('freeze'),
          verdict: { cause: 'tool-shape-lost', capability: 'probe', evidence: evidence('freeze') },
        },
      }),
      'freeze',
    )
    const snapshot = await s.read()
    expect(snapshot.pending).toEqual(['second'])
    const material = s.history.read(
      snapshot,
      s.port.controls.entriesOf(s.access.tenant, s.access.session),
      { kind: 'pending', inputs: snapshot.pending },
    )
    const decision = decide(snapshot, finishCommand(s, snapshot), [], null, {
      compaction: null,
      history: material.reads,
    })
    if (decision.kind !== 'entries') throw new Error(JSON.stringify(decision))
    const revision = String(BigInt(snapshot.revision) + 1n) as WorkSnapshot['revision']
    const batch = {
      revision,
      entries: decision.entries.map((entry, index): HistoryEntry => ({
        ...entry,
        revision,
        id: `leased-${revision}-${index}` as HistoryEntry['id'],
      })),
    }
    const release = batch.entries.find(entry => entry.kind === 'intake.released')
    if (release === undefined) throw new Error('missing intake.released')
    expect(decodeEntry(release)).toMatchObject({ ok: { inputs: ['first', 'second'] } })
    expect(reduce(snapshot, batch, material.reads)).toMatchObject({
      kind: 'reduced',
      snapshot: { pending: [], run: { terminal: { outcome: 'failed' } } },
    })
    const short = decide({ ...snapshot, unanswered: [] }, finishCommand(s, snapshot), [], null, {
      compaction: null,
      history: material.reads,
    })
    if (short.kind !== 'entries') throw new Error(JSON.stringify(short))
    const shortBatch = {
      revision,
      entries: short.entries.map((entry, index): HistoryEntry => ({
        ...entry,
        revision,
        id: `leased-short-${revision}-${index}` as HistoryEntry['id'],
      })),
    }
    expect(reduce(snapshot, shortBatch, material.reads)).toMatchObject({ kind: 'quarantined' })
  })

  it('7. a frozen session releases the returned inputs when the execution reports the failure', async () => {
    const s = await open()
    await s.accept('second')
    await handIn(s, 'first')
    await take(s, '1', ['first'])
    succeeded(
      await s.commit({
        kind: 'freeze',
        input: {
          ...s.base,
          operation: operationId('freeze'),
          verdict: { cause: 'tool-shape-lost', capability: 'probe', evidence: evidence('freeze') },
        },
      }),
      'freeze',
    )
    const before = s.port.controls.entriesOf(s.access.tenant, s.access.session).length
    await interpret(s, '2', [
      { kind: 'ended', outcome: 'failed', cause: null, disposition: evidence('failed'), end: null },
    ])
    const release = s.port.controls
      .entriesOf(s.access.tenant, s.access.session)
      .slice(before)
      .find(entry => entry.kind === 'intake.released')
    if (release === undefined) throw new Error('missing intake.released')
    expect(decodeEntry(release)).toMatchObject({ ok: { inputs: ['first', 'second'] } })
    expect((await s.read()).pending).toEqual([])
  })

  it('archiving a session that waits for a person ends the wait with the pending inputs', async () => {
    const { s } = await failedWithFirstTaken()
    await s.control('archive')
    const after = await s.read()
    expect(after.pending).toEqual([])
    expect(after.awaitingPerson).toBeUndefined()
  })

  it('8. the next Run starts with the returned input and takes it again', async () => {
    const { s } = await failedWithFirstTaken()
    await s.accept('second')
    await s.start('start-2')
    const started = await s.active()
    expect(started.run.initial[0]).toBe('first')
    await handIn(s, 'first')
    await handIn(s, 'second')
    await take(s, '1', ['first', 'second'])
    const after = await s.read()
    expect(after.pending).toEqual([])
    expect(after.unanswered).toEqual(['first', 'second'])
  })

  it('a returned input the Agent refuses in the next Run is gone, and a failure does not bring it back', async () => {
    const { s } = await failedWithFirstTaken()
    await s.accept('second')
    await s.start('start-2')
    const { run } = await s.active()
    const refused = await s.commit({
      kind: 'receive',
      input: {
        ...s.base,
        operation: operationId('refuse-first'),
        fact: {
          kind: 'input-handover',
          execution: run.execution.execution,
          input: id('first'),
          result: { kind: 'rejected', reason: 'not admitted', rejection: evidence('refused') },
        },
      },
    })
    expect('ok' in refused).toBe(true)
    const rows = s.port.controls
      .entriesOf(s.access.tenant, s.access.session)
      .filter(row => (INPUT_FATE_KINDS as readonly string[]).includes(row.kind))
    expect(inputFateOfRows(id('first'), rows, 'attended')).toMatchObject({
      fate: { kind: 'refused' },
    })
    expect((await fail(s)).pending).toEqual(['second'])
  })
})

async function openUnattended() {
  const s = scene()
  await s.create({ ...creation(), attendance: 'unattended' })
  await s.accept('first')
  await s.start()
  return s
}

describe('an unattended session has nobody to wait for: a failed Run closes what it carried', () => {
  it('1. the input the Run took and did not answer closes with it, and nothing waits', async () => {
    const s = await openUnattended()
    await handIn(s, 'first')
    await take(s, '1', ['first'])
    const failed = await fail(s)
    expect(failed.run).toMatchObject({ kind: 'terminal', terminal: { outcome: 'failed' } })
    expect(failed.pending).toEqual([])
    expect(failed.unanswered).toBeUndefined()
    expect(failed.awaitingPerson).toBeUndefined()
    expect(judgeRunStart(failed, 'interactive')).toEqual({ kind: 'no-input' })
    expect(pendingReasonsOf(failed)).not.toContain('inputs')
  })

  it('2. the starting batch and a handed-in input close untaken; one never handed in starts the next Run', async () => {
    const s = await openUnattended()
    await s.accept('second')
    await handIn(s, 'second')
    await s.accept('late')
    const failed = await fail(s)
    expect(failed.pending).toEqual(['late'])
    expect(failed.awaitingPerson).toBeUndefined()
    expect(judgeRunStart(failed, 'interactive')).toEqual({ kind: 'eligible', initial: ['late'] })
    expect(pendingReasonsOf(failed)).toContain('inputs')
  })

  it('3. every failed Run closes its own starting batch, so the Runs end with the inputs', async () => {
    const s = await openUnattended()
    await s.accept('late')
    await fail(s)
    await s.start('second-start')
    const again = await fail(s)
    expect(again.pending).toEqual([])
    expect(judgeRunStart(again, 'interactive')).toEqual({ kind: 'no-input' })
  })

  it('4. an input sent after the failure starts a Run with that input alone', async () => {
    const s = await openUnattended()
    await fail(s)
    await s.accept('second')
    expect(judgeRunStart(await s.read(), 'interactive')).toEqual({
      kind: 'eligible',
      initial: ['second'],
    })
  })

  it('5. an input held for the end of the Run may be handed in once it failed', async () => {
    const s = await openUnattended()
    succeeded(
      await s.commit({
        kind: 'accept',
        input: {
          ...s.base,
          operation: operationId('accept-held'),
          value: { ...ordinaryInput('held'), afterRun: true },
        },
      }),
      'accept held',
    )
    const failed = await fail(s)
    expect(failed.pending).toEqual(['held'])
    expect(failed.deferredInputs ?? []).toEqual([])
    expect(judgeRunStart(failed, 'interactive')).toEqual({ kind: 'eligible', initial: ['held'] })
  })
})

type Told = 'D' | 'R' | 'T'

/** One Run that carries `first`, in this order: delivered, replied, told as taken; then it fails. */
async function failedAfter(order: readonly Told[], s?: Scene) {
  const held = s ?? (await open())
  const { run } = await held.active()
  await handIn(held, 'first')
  let sequence = 0
  for (const step of order) {
    if (step === 'D') await deliverTaken(held, 'first', ['first'])
    if (step === 'R') await reply(held, `${run.run}-answer`, '2')
    if (step === 'T') await told(held, String((sequence += 1)), ['first'])
  }
  return { s: held, failed: await fail(held) }
}

describe('the take is told after the delivery it came with, and a reply may come between (#2873 N4-9)', () => {
  it.each([
    ['told before the reply', ['D', 'T', 'R'], []],
    ['told after the reply', ['D', 'R', 'T'], []],
    ['no reply', ['D', 'T'], ['first']],
  ] as const)('%s: a failed Run gives back only what it did not answer', async (_, order, back) => {
    const { failed } = await failedAfter(order)
    expect(failed.pending).toEqual(back)
    expect(failed.awaitingPerson).toBe(true)
  })

  it.each([
    ['told after the reply', ['R', 'T'], []],
    ['told before the reply', ['T', 'R'], []],
    ['no reply', ['T'], ['first']],
  ] as const)(
    'given back and taken again, which delivers nothing anew, %s: the same holds',
    async (_, order, back) => {
      const { s } = await failedAfter(['D', 'T'])
      await s.accept('second')
      await s.start('start-2')
      expect(inputsToDeliver(await s.read(), [id('first')])).toEqual([])
      const { failed } = await failedAfter(order, s)
      expect(failed.pending).toEqual([...back, 'second'])
    },
  )

  it('of two batches told after the reply to the first, only the second is given back', async () => {
    const s = await open()
    await s.accept('second')
    await handIn(s, 'first')
    await handIn(s, 'second')
    await deliverTaken(s, 'one', ['first'])
    await reply(s, 'answer', '2')
    await deliverTaken(s, 'two', ['second'], '2')
    await told(s, '1', ['first'])
    await told(s, '2', ['second'])
    expect((await s.read()).unanswered).toEqual(['second'])
    expect((await fail(s)).pending).toEqual(['second'])
  })

  /** Frozen after the reply to `first`, which the log does not tell as taken yet; `second` waits. */
  async function frozenAfterReply() {
    const s = await open()
    await s.accept('second')
    await handIn(s, 'first')
    await deliverTaken(s, 'one', ['first'])
    await reply(s, 'answer', '2')
    succeeded(
      await s.commit({
        kind: 'freeze',
        input: {
          ...s.base,
          operation: operationId('freeze'),
          verdict: { cause: 'tool-shape-lost', capability: 'probe', evidence: evidence('freeze') },
        },
      }),
      'freeze',
    )
    return s
  }

  it('a frozen session releases no input the failed Run had answered', async () => {
    const s = await frozenAfterReply()
    await told(s, '1', ['first'])
    await interpret(s, '2', [
      { kind: 'ended', outcome: 'failed', cause: null, disposition: evidence('failed'), end: null },
    ])
    const released = s.port.controls
      .entriesOf(s.access.tenant, s.access.session)
      .find(entry => entry.kind === 'intake.released')
    if (released === undefined) throw new Error('missing intake.released')
    expect(decodeEntry(released)).toMatchObject({ ok: { inputs: ['second'] } })
  })

  it('a batch that tells of the take, ends the Run and releases is judged by the same rule', async () => {
    const s = await frozenAfterReply()
    const snapshot = await s.read()
    if (snapshot.run.kind !== 'active') throw new Error('the Run is over')
    const { run } = snapshot.run
    const rows = s.port.controls.entriesOf(s.access.tenant, s.access.session)
    const scope = { kind: 'pending', inputs: snapshot.pending } as const
    const { index, reads } = s.history.read(snapshot, rows, scope)
    const batch = (...inputs: InputId[]) =>
      [
        { kind: 'run.batch-taken', run, batch: { ordered: [id('first')] } },
        { kind: 'run.terminal', terminal: { run, outcome: 'failed', evidence: evidence('end') } },
        { kind: 'intake.released', inputs },
      ] as unknown as SessionEntry[]
    const judged = (...inputs: InputId[]) =>
      validateFrontierBatch({ ...snapshot, historyIndex: index }, batch(...inputs), reads)
    expect(() => judged(id('second'))).not.toThrow()
    expect(() => judged(id('first'), id('second'))).toThrow(/final pending set/)
  })
})

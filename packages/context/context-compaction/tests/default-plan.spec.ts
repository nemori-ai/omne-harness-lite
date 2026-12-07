import { expect, it } from 'vitest'
import fc from 'fast-check'
import { sampleCompactionInput } from '@omne-harness/agent-contract/testing'
import {
  judgeMessage,
  parseRecordEntryRef,
  type Message,
  type RecordEntryRef,
} from '@omne-harness/message'
import { succeed } from '@omne-harness/operation-result'
import { planDefaultCompaction } from '../src/default-plan.ts'
import { ok } from './request-fixture.ts'
import { DEFAULT_COMPACTION_CONFIGURATION } from '../src/default-configuration.ts'

function input() {
  const value = sampleCompactionInput()
  const entries = Array.from({ length: 4 }, (_, i) => {
    const ref = parseRecordEntryRef(`entry-${i}`)
    if (ref === null) throw new Error('entry')
    const message = judgeMessage({
      ...value.history.entries[0]!.message,
      id: `msg_${String(i).padStart(22, 'a')}`,
    })
    if ('rejected' in message) throw new Error('message')
    return { ref, sequence: String(i), message: message.ok, represented: [message.ok] }
  })
  return {
    ...value,
    history: {
      ...value.history,
      origin: entries[0]!.ref,
      upper: entries[3]!.ref,
      logOrder: entries.map(e => e.ref),
      entries,
    },
  }
}

it('retains newest messages within 16% of the window without copying hidden old history', async () => {
  const value = input()
  const plan = ok(
    await planDefaultCompaction(value, async refs => succeed(String(refs.length * 60))),
  )
  expect(plan).toMatchObject({
    kind: 'planned',
    retained: ['entry-2', 'entry-3'],
    coverTo: 'entry-3',
  })
  if (plan.kind !== 'planned') throw new Error('no plan')
  expect(plan.messages.map(m => m.id)).toEqual(
    value.history.entries.slice(0, 2).map(e => e.message.id),
  )
})

it('returns protected-floor when required visible history alone exceeds retention budget', async () => {
  const value = input()
  const protectedInput = {
    ...value,
    history: { ...value.history, protected: [value.history.origin] },
  }
  expect(ok(await planDefaultCompaction(protectedInput, async () => succeed('161')))).toMatchObject(
    { kind: 'cannot-fit', reason: 'protected-floor' },
  )
})

it('cuts coverage before an invisible barrier and never turns the barrier into retained history', async () => {
  const value = input()
  const barrier = value.history.entries[2]!.ref
  const bounded = {
    ...value,
    history: {
      ...value.history,
      entries: value.history.entries.filter(e => e.ref !== barrier),
      barriers: [barrier],
    },
  }
  const plan = ok(await planDefaultCompaction(bounded, async () => succeed('200')))
  expect(plan).toMatchObject({ kind: 'planned', coverTo: 'entry-1', retained: [] })
  if (plan.kind !== 'planned') throw new Error('no plan')
  expect(plan.messages.map(m => m.id)).toEqual(
    value.history.entries.slice(0, 2).map(e => e.message.id),
  )
})

it('refuses a window with no summarizable prefix before a barrier', async () => {
  const value = input()
  const blocked = {
    ...value,
    history: {
      ...value.history,
      entries: value.history.entries.slice(1),
      barriers: [value.history.origin],
    },
  }
  expect(ok(await planDefaultCompaction(blocked, async () => succeed('0')))).toMatchObject({
    kind: 'cannot-fit',
    reason: 'protected-floor',
  })
})

function pairedInput(text = 'tool result') {
  const value = input()
  const visibility = { toModel: true, toHuman: true }
  const messages = [
    {
      role: 'assistant',
      id: value.history.entries[1]!.message.id,
      blocks: [
        {
          kind: 'tool_call',
          id: 'call',
          callId: 'call-1',
          name: 'read_file',
          arguments: { kind: 'null' },
          visibility,
        },
      ],
    },
    {
      role: 'tool',
      id: value.history.entries[2]!.message.id,
      blocks: [
        { kind: 'tool_result', id: 'result', callId: 'call-1', visibility },
        { kind: 'text', id: 'body', text, visibility },
      ],
    },
  ].map(value => {
    const result = judgeMessage(value)
    if ('rejected' in result) throw new Error(result.rejected)
    return result.ok
  })
  const entries = value.history.entries.map((entry, index) => {
    const message = messages[index - 1]
    return message === undefined ? entry : { ...entry, message, represented: [message] }
  })
  return {
    ...value,
    history: {
      ...value.history,
      entries,
      base: {
        kind: 'initial' as const,
        pairings: [{ call: entries[1]!.ref, result: entries[2]!.ref }],
      },
    },
  }
}

it('keeps a protected result and its call as a unit before selecting other history', async () => {
  const value = pairedInput()
  const protectedInput = {
    ...value,
    history: { ...value.history, protected: [value.history.entries[2]!.ref] },
  }
  expect(
    ok(
      await planDefaultCompaction(protectedInput, async refs => succeed(String(refs.length * 60))),
    ),
  ).toMatchObject({ kind: 'planned', retained: ['entry-1', 'entry-2'] })
})

it('trims only the summary copy of oversized tool text at a UTF-8 boundary', async () => {
  const value = pairedInput('汉'.repeat(30_000))
  const original = JSON.stringify(value)
  const plan = ok(await planDefaultCompaction(value, async () => succeed('200')))
  if (plan.kind !== 'planned') throw new Error('no plan')
  expect(plan.trimmed).toEqual([
    {
      message: value.history.entries[2]!.message.id,
      block: 'body',
      originalBytes: '90000',
      keptBytes: '65535',
    },
  ])
  const tool = plan.messages.find(message => message.role === 'tool')
  const text = tool?.blocks.find(block => block.kind === 'text')
  expect(text?.kind === 'text' && text.text).toBe('汉'.repeat(21845))
  expect(JSON.stringify(value)).toBe(original)
})

it('uses configured retention and tool-text limits without changing stored history', async () => {
  const value = pairedInput('汉字汉字')
  const configuration = {
    ...DEFAULT_COMPACTION_CONFIGURATION,
    retainPercent: 0,
    maxToolTextBytes: 4,
  }
  const trimmed = ok(await planDefaultCompaction(value, async () => succeed('1'), configuration))
  expect(trimmed).toMatchObject({ kind: 'planned', retained: [], trimmed: [{ keptBytes: '3' }] })
  const untrimmed = ok(
    await planDefaultCompaction(value, async () => succeed('1'), {
      ...configuration,
      trimToolText: false,
    }),
  )
  expect(untrimmed).toMatchObject({ kind: 'planned', retained: [], trimmed: [] })
  if (untrimmed.kind !== 'planned') throw new Error('no plan')
  expect(untrimmed.messages).toEqual(value.history.entries.flatMap(entry => entry.represented))
})

it('never retains only half of an unprotected call-result unit at the budget boundary', async () => {
  const value = pairedInput()
  const plan = ok(
    await planDefaultCompaction(value, async refs => succeed(String(refs.length * 80))),
  )
  expect(plan).toMatchObject({ kind: 'planned', retained: ['entry-0', 'entry-3'] })
  if (plan.kind !== 'planned') throw new Error('no plan')
  expect(plan.messages.map(message => message.role)).toEqual(['assistant', 'tool'])
})

it('pulls coverage back before a call whose matching result lies after the coverage barrier', async () => {
  const value = pairedInput()
  const barrier = parseRecordEntryRef('invisible-work')
  if (barrier === null) throw new Error('barrier')
  const bounded = {
    ...value,
    history: {
      ...value.history,
      barriers: [barrier],
      logOrder: ['entry-0', 'entry-1']
        .map(ref => value.history.entries.find(entry => entry.ref === ref)!.ref)
        .concat([barrier, ...value.history.entries.slice(2).map(entry => entry.ref)]),
    },
  }
  const measured: string[][] = []
  const plan = ok(
    await planDefaultCompaction(bounded, async refs => {
      measured.push([...refs])
      return succeed('1000000')
    }),
  )
  expect(plan).toMatchObject({ kind: 'planned', coverTo: 'entry-0', retained: [] })
  expect(measured.flat()).not.toContain('entry-1')
})

// The call of entry-2 lies under the earlier summary entry-0: only its result is in this history.
function summarizedCallInput(call: RecordEntryRef | null) {
  const value = pairedInput()
  const plain = input().history.entries[1]!
  const entries = value.history.entries.map((entry, index) => (index === 1 ? plain : entry))
  return {
    ...value,
    history: {
      ...value.history,
      entries,
      base: {
        kind: 'previous' as const,
        record: entries[0]!.ref,
        pairings: [{ call, result: entries[2]!.ref }],
      },
    },
  }
}

const summarizedCall = parseRecordEntryRef('summarized-call')

it('never retains a result alone when an earlier summary holds its call', async () => {
  const plan = ok(
    await planDefaultCompaction(summarizedCallInput(summarizedCall), async refs =>
      succeed(String(refs.length * 60)),
    ),
  )
  expect(plan).toMatchObject({ kind: 'planned', retained: ['entry-1', 'entry-3'] })
})

it('refuses to protect a result whose call an earlier summary holds', async () => {
  const value = summarizedCallInput(summarizedCall)
  const protectedInput = {
    ...value,
    history: { ...value.history, protected: [value.history.entries[2]!.ref] },
  }
  expect(ok(await planDefaultCompaction(protectedInput, async () => succeed('0')))).toEqual({
    kind: 'cannot-fit',
    reason: 'protected-floor',
    diagnostic: 'a protected retention unit has no model-visible representation',
  })
})

it('retains on its own a result that answers no call', async () => {
  const plan = ok(
    await planDefaultCompaction(summarizedCallInput(null), async refs =>
      succeed(String(refs.length * 60)),
    ),
  )
  expect(plan).toMatchObject({ kind: 'planned', retained: ['entry-2', 'entry-3'] })
})

// A legal history: every result follows its call. Barriers carry no entry and may fall anywhere.
type Turn = Readonly<{ kind: 'user' }> | Readonly<{ kind: 'calls'; count: number }>

function generated(turns: readonly Turn[], barrierSlots: readonly number[]) {
  const value = sampleCompactionInput()
  const visibility = { toModel: true, toHuman: true }
  const entries: (typeof value.history.entries)[number][] = []
  const pairings: { call: RecordEntryRef; result: RecordEntryRef }[] = []
  const add = (raw: unknown) => {
    const n = entries.length
    const ref = parseRecordEntryRef(`entry-${n}`)
    const message = judgeMessage({ ...(raw as object), id: `msg_${String(n).padStart(22, 'a')}` })
    if (ref === null || 'rejected' in message) throw new Error('fixture')
    entries.push({ ref, sequence: String(n), message: message.ok, represented: [message.ok] })
    return ref
  }
  for (const turn of turns) {
    if (turn.kind === 'user') {
      add({ role: 'user', blocks: [{ kind: 'text', id: 't', text: 'ask', visibility }] })
      continue
    }
    const ids = Array.from({ length: turn.count }, (_, k) => `call-${entries.length}-${k}`)
    const call = add({
      role: 'assistant',
      blocks: ids.map((callId, k) => ({
        kind: 'tool_call',
        id: `c${k}`,
        callId,
        name: 'read_file',
        arguments: { kind: 'null' },
        visibility,
      })),
    })
    for (const callId of ids) {
      const result = add({
        role: 'tool',
        blocks: [
          { kind: 'tool_result', id: 'r', callId, visibility },
          { kind: 'text', id: 'b', text: 'out', visibility },
        ],
      })
      pairings.push({ call, result })
    }
  }
  const logOrder: RecordEntryRef[] = entries.map(entry => entry.ref)
  const barriers: RecordEntryRef[] = []
  for (const [k, slot] of [...barrierSlots].sort((a, b) => b - a).entries()) {
    const barrier = parseRecordEntryRef(`barrier-${k}`)
    if (barrier === null) throw new Error('barrier')
    logOrder.splice(Math.min(slot, logOrder.length), 0, barrier)
    barriers.push(barrier)
  }
  return {
    ...value,
    history: {
      ...value.history,
      origin: entries[0]!.ref,
      upper: entries.at(-1)!.ref,
      logOrder,
      entries,
      barriers,
      protected: [],
      base: { kind: 'initial' as const, pairings },
    },
  }
}

function unpaired(messages: readonly Message[]): string[] {
  const calls = new Set<string>()
  const results = new Set<string>()
  for (const message of messages)
    for (const block of message.blocks) {
      if (block.kind === 'tool_call') calls.add(block.callId)
      if (block.kind === 'tool_result') results.add(block.callId)
    }
  return [...calls].filter(id => !results.has(id)).concat([...results].filter(id => !calls.has(id)))
}

const messagesOf = (input: ReturnType<typeof generated>, refs: readonly string[]) =>
  input.history.entries
    .filter(entry => refs.includes(entry.ref))
    .flatMap(entry => entry.represented)

it('never measures or summarizes a call without its results when a barrier splits them (session 42b1379b)', async () => {
  const value = generated(
    [{ kind: 'user' }, { kind: 'calls', count: 1 }, { kind: 'user' }, { kind: 'calls', count: 2 }],
    [6],
  )
  const measured: string[][] = []
  const plan = ok(
    await planDefaultCompaction(value, async refs => {
      measured.push([...refs])
      return succeed(String(refs.length * 60000))
    }),
  )
  for (const refs of measured) expect(unpaired(messagesOf(value, refs))).toEqual([])
  expect(plan).toMatchObject({ kind: 'planned', coverTo: 'entry-3' })
  if (plan.kind === 'planned') expect(unpaired(plan.messages)).toEqual([])
})

it('keeps every measured candidate and the summary material paired for any legal history and barriers', async () => {
  const turn = fc.oneof(
    fc.constant<Turn>({ kind: 'user' }),
    fc.integer({ min: 1, max: 3 }).map((count): Turn => ({ kind: 'calls', count })),
  )
  await fc.assert(
    fc.asyncProperty(
      fc.array(turn, { minLength: 1, maxLength: 12 }),
      fc.array(fc.integer({ min: 1, max: 40 }), { maxLength: 2 }),
      fc.array(fc.integer({ min: 0, max: 80000 }), { minLength: 40, maxLength: 40 }),
      async (turns, slots, sizes) => {
        const value = generated(turns, slots)
        const weight = (ref: string) => sizes[Number(ref.slice('entry-'.length)) % sizes.length]!
        const plan = await planDefaultCompaction(value, async refs => {
          expect(unpaired(messagesOf(value, refs))).toEqual([])
          return succeed(String(refs.reduce((sum, ref) => sum + weight(ref), 0)))
        })
        if ('ok' in plan && plan.ok.kind === 'planned')
          expect(unpaired(plan.ok.messages)).toEqual([])
      },
    ),
    { numRuns: 300 },
  )
})

it('pulls coverage back again when the first pull splits a pair it had kept whole', async () => {
  // call B, call A, result B, barrier, result A, with the pair of B named first: pulling back
  // before call A splits B from its result, so the end moves again, before call B.
  const value = generated(
    [{ kind: 'user' }, { kind: 'calls', count: 1 }, { kind: 'user' }, { kind: 'calls', count: 1 }],
    [5],
  )
  const [, callB, resultB, , callA, resultA] = value.history.entries.map(entry => entry.ref)
  const order = [
    value.history.entries[0]!.ref,
    callB!,
    callA!,
    resultB!,
    value.history.barriers[0]!,
    resultA!,
  ]
  const swapped = {
    ...value,
    history: {
      ...value.history,
      logOrder: order,
      entries: value.history.entries.filter(entry => entry.ref !== value.history.entries[3]!.ref),
      base: {
        kind: 'initial' as const,
        pairings: [
          { call: callB!, result: resultB! },
          { call: callA!, result: resultA! },
        ],
      },
    },
  } as typeof value
  const plan = ok(await planDefaultCompaction(swapped, async () => succeed('1000000')))
  expect(plan).toMatchObject({ kind: 'planned', coverTo: value.history.entries[0]!.ref })
})

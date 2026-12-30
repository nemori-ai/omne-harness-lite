import { describe, expect, it } from 'vitest'
import { coverablePrefix, type CompactionRequest } from '@omne-harness/agent-contract'
import {
  judgeCompaction,
  judgeMessage,
  type CompactionContext,
  type CompactionMessage,
} from '@omne-harness/message'
import { fail, succeed } from '@omne-harness/operation-result'
import { assembledFor, inputTokens, measureDefaultInput } from '../src/default-measurement.ts'
import {
  createContextCompaction,
  type CompactionRecord,
  type CompactionStore,
} from '../src/provider.ts'
import { createDefaultCompactionExecutor } from '../src/default-executor.ts'
import {
  DEFAULT_COMPACTION_CONFIGURATION,
  type StateFoldedWzConfiguration,
} from '../src/default-configuration.ts'
import {
  access,
  assistantMessage,
  compactionEntryMessage,
  countPlainTokens,
  createMeter,
  entry,
  makeInput,
  ok,
  reminderMessage,
  runCompaction,
  toolMessage,
  userMessage,
  type Entry,
} from './folded-fixture.ts'
import { inputOf, readFrozen } from './frozen-inputs.ts'

function textOf(message: CompactionMessage): string {
  return message.blocks
    .filter(block => block.kind === 'text')
    .map(block => (block.kind === 'text' ? block.text : ''))
    .join('\n')
}

function contextOf(request: CompactionRequest): CompactionContext {
  const history = inputOf(request).history
  const byRef = new Map(history.entries.map(item => [item.ref, item.message] as const))
  const ordered = history.logOrder.map(ref => ({ ref, message: byRef.get(ref) ?? null }))
  const coveredCount = coverablePrefix(history).length
  return {
    origin: history.origin,
    base: history.base,
    covered: ordered.slice(0, coveredCount),
    after: ordered.slice(coveredCount),
    open: [...history.protected, ...history.barriers],
  }
}

async function measuredFinal(
  request: CompactionRequest,
  message: CompactionMessage,
  inflation = 1,
): Promise<number> {
  const input = inputOf(request)
  const byRef = new Map(input.history.entries.map(item => [item.ref, item.represented] as const))
  const messages = [
    ...message.retained.flatMap(ref => byRef.get(ref) ?? []),
    message,
    ...input.history.logOrder
      .slice(input.history.logOrder.indexOf(message.covers.to) + 1)
      .flatMap(ref => byRef.get(ref) ?? []),
  ]
  const meter = createMeter(input, { inflation })
  const measured = await measureDefaultInput(
    meter.resources,
    access,
    input,
    assembledFor(input, messages, true),
    'unfinished',
  )
  return Number(inputTokens(ok(measured)))
}

function trajectory(): Entry[] {
  const callRead = {
    callId: 'call-read-1',
    name: 'read_file',
    arguments: { file_path: '/repo/app/src/server.ts' },
  }
  const callEdit = {
    callId: 'call-edit-2',
    name: 'edit_file',
    arguments: { file_path: '/repo/app/src/config.ts' },
  }
  return [
    entry(
      'ref_a9f_01',
      1,
      userMessage('Never rename the public token key `sk-alpha`; keep /etc/hosts untouched.'),
    ),
    entry(
      'ref_a9f_02',
      2,
      assistantMessage('Root cause found in /repo/app/src/server.ts; decided to set timeout=2500.'),
    ),
    entry('ref_a9f_03', 3, assistantMessage('', [callRead])),
    entry(
      'ref_a9f_04',
      4,
      toolMessage('call-read-1', 'export function load() { return 1 }\n120 lines'),
    ),
    entry('ref_a9f_05', 5, assistantMessage('', [callEdit])),
    entry(
      'ref_a9f_06',
      6,
      toolMessage(
        'call-edit-2',
        'Exit code: 1\nERR_CONFIG_PARSE failed after 3200 ms in /repo/app/src/config.ts',
      ),
    ),
    entry(
      'ref_a9f_07',
      7,
      assistantMessage('Fixed the config parser: exit code=0, tests passed 12 items.'),
    ),
    entry('ref_a9f_08', 8, userMessage('I have never used Redis in this project.')),
    entry('ref_a9f_09', 9, assistantMessage('I used Redis last week in a spike, remember?')),
    entry('ref_a9f_10', 10, userMessage('I used Redis last week in a spike.')),
    ...Array.from({ length: 40 }, (_, index) => {
      const callId = `filler-call-${index}`
      return [
        entry(
          `ref_fill_${index}_call`,
          100 + index * 2,
          assistantMessage('', [
            {
              callId,
              name: 'read_file',
              arguments: { file_path: `/repo/app/src/module_${index}.ts` },
            },
          ]),
        ),
        entry(
          `ref_fill_${index}_res`,
          101 + index * 2,
          toolMessage(
            callId,
            `module_${index}.ts exported helper_${index} with exit code: 0 and ${index + 1} passing checks across /repo/app/src/module_${index}.ts.`,
          ),
        ),
      ]
    }).flat(),
  ]
}

describe('state-folded-wz default executor', () => {
  it('compacts with zero model calls, passes judgeCompaction and stays below 15% of the window', async () => {
    const { request, input } = makeInput({
      entries: trajectory(),
      window: 20_000,
      archive: 'ses_0',
    })
    const result = await runCompaction(request, { inflation: 1.17 })
    expect(result.failure).toBeNull()
    expect(result.outcome).toMatchObject({ kind: 'completed' })
    if (result.outcome?.kind !== 'completed') throw new Error('expected completed')
    const message = result.outcome.message
    expect('ok' in judgeCompaction(message, contextOf(request))).toBe(true)
    const text = textOf(message)
    const retainedText = message.retained
      .flatMap(ref => input.history.entries.find(item => item.ref === ref)?.represented ?? [])
      .flatMap(item =>
        item.blocks
          .filter(block => block.kind === 'text')
          .map(block => (block.kind === 'text' ? block.text : '')),
      )
      .join('\n')
    expect(text).toContain('[OMNE_WZ_SPINE_V3]')
    expect(text).toContain('[OMNE_FOLD_META epoch=1')
    expect(`${text}\n${retainedText}`).toContain('Never rename the public token key `sk-alpha`')
    expect(text).toContain('explicitly report BOTH conflicting statements')
    expect(text).toContain('[e')
    expect(text).toContain('ERR_CONFIG_PARSE')
    expect(text).toContain('session="ses_0"')
    const tokens = await measuredFinal(request, message, 1.17)
    expect(tokens).toBeLessThan(20_000 * 0.15)
    expect(tokens).toBeLessThanOrEqual(Math.floor(20_000 * 0.138))
  })

  it('keeps opaque non-numeric refs and pairs out-of-order async tool results by call id', async () => {
    const callA = { callId: 'call-a', name: 'edit_file', arguments: { file_path: '/repo/a.ts' } }
    const callB = { callId: 'call-b', name: 'edit_file', arguments: { file_path: '/repo/b.ts' } }
    const pairs = Array.from({ length: 80 }, (_, index) => {
      const callId = `call-filler-${index}`
      return [
        entry(
          `zz_pair_${index}_call`,
          100 + index * 2,
          assistantMessage('', [
            { callId, name: 'read_file', arguments: { file_path: `/repo/src/module_${index}.ts` } },
          ]),
        ),
        entry(
          `aa_pair_${index}_res`,
          101 + index * 2,
          toolMessage(
            callId,
            `module_${index}.ts output: exit code: 0, tests passed ${index + 1} items across /repo/src/module_${index}.ts and related helpers.`,
          ),
        ),
      ]
    }).flat()
    const entries = [
      entry('zz_first_ref', 10, userMessage('Apply both edits and report the exit codes.')),
      entry('zz_second_ref', 11, assistantMessage('', [callA, callB])),
      entry('aa_result_b', 12, toolMessage('call-b', 'Exit code: 2 at /repo/b.ts')),
      entry('aa_result_a', 13, toolMessage('call-a', 'Exit code: 0 at /repo/a.ts')),
      ...pairs,
    ]
    const { request } = makeInput({ entries, window: 40_000 })
    const result = await runCompaction(request)
    expect(result.outcome).toMatchObject({ kind: 'completed' })
    if (result.outcome?.kind !== 'completed') throw new Error('expected completed')
    const text = textOf(result.outcome.message)
    expect(text).toContain('edit_file(/repo/a.ts)->exit=0')
    expect(text).toContain('edit_file(/repo/b.ts)->exit=2')
    expect('ok' in judgeCompaction(result.outcome.message, contextOf(request))).toBe(true)
  })

  it('keeps every user turn and both contradictory user claims across repeated compactions', async () => {
    const first = entry('r_01', 1, userMessage('I have never used Redis in this project.'))
    const second = entry('r_02', 2, userMessage('I used Redis last week in a spike, remember?'))
    const third = entry('r_03', 3, userMessage('Do not change the deployment region eu-west-1.'))
    const fillers = Array.from({ length: 30 }, (_, index) =>
      entry(
        `filler_${index}`,
        10 + index,
        assistantMessage(
          `Filler step ${index}: reviewed the parser path_${index}.ts and confirmed behavior=same for case_${index} with the usual checks.`,
        ),
      ),
    )
    const { request } = makeInput({
      entries: [first, second, third, ...fillers],
      window: 30_000,
    })
    const result = await runCompaction(request)
    expect(result.outcome).toMatchObject({ kind: 'completed' })
    if (result.outcome?.kind !== 'completed') throw new Error('expected completed')
    const text = textOf(result.outcome.message)
    const retainedText = result.outcome.message.retained
      .flatMap(
        ref => inputOf(request).history.entries.find(item => item.ref === ref)?.represented ?? [],
      )
      .flatMap(message =>
        message.blocks
          .filter(block => block.kind === 'text')
          .map(block => (block.kind === 'text' ? block.text : '')),
      )
      .join('\n')
    const finalView = `${text}\n${retainedText}`
    expect(finalView).toContain('I have never used Redis in this project.')
    expect(finalView).toContain('I used Redis last week in a spike, remember?')
    expect(finalView).toContain('Do not change the deployment region eu-west-1.')
    expect(text).toContain('I used Redis last week in a spike, remember?')
    expect(text).toContain('Do not change the deployment region eu-west-1.')
  })

  it('emits a budgeted same-session message and advises handoff with a baton under the same ceiling', async () => {
    const origin = 'ref_origin_0'
    const priorText = [
      '[OMNE_WZ_SPINE_V3]',
      '[OMNE_FOLD_META epoch=10 inv=60000 mut=1000 dup=2 steps=0]',
      '## Chronological User-Turn Ledger (grouped by session; user statements in order, long ones cut at " ... ")',
      '### session="ses_0"',
      'e1: Never touch /etc/hosts and keep sk-alpha intact.',
    ].join('\n')
    const prior = {
      ref: 'cmp_prev',
      sequence: '20',
      message: compactionEntryMessage(priorText, { from: origin as never, to: origin as never }),
    }
    const entries = [
      entry('cmp_prev', 20, prior.message),
      entry(
        'new_user_1',
        21,
        userMessage('Continue the migration; keep the red line about sk-alpha.'),
      ),
      entry(
        'new_asst_1',
        22,
        assistantMessage('The migration step finished: tests passed 12 items.'),
      ),
    ]
    const base = { kind: 'previous' as const, record: 'cmp_prev' as never, pairings: [] }
    const { request } = makeInput({
      entries,
      origin: origin as never,
      archive: 'ses_0',
      canHandoff: true,
      base,
      window: 200_000,
    })
    const result = await runCompaction(request, { inflation: 1.17 })
    expect(result.failure).toBeNull()
    expect(result.outcome).toMatchObject({ kind: 'handoff-advised' })
    if (result.outcome?.kind !== 'handoff-advised') throw new Error('expected handoff-advised')
    const baton = result.outcome.baton
    expect(baton.archive).toBe('ses_0')
    expect(baton.text).toContain('[OMNE_CONTINUITY_BATON_V1]')
    expect(baton.text).toContain('[OMNE_WZ_SPINE_V3]')
    expect(baton.text).toContain('[OMNE_FOLD_META epoch=0')
    expect(baton.text).not.toMatch(/ancestor|origin_chain/u)
    expect(baton.text).toContain('Never touch /etc/hosts and keep sk-alpha intact.')
    expect(baton.text).toContain('session="ses_0"')
    expect(baton.text).toContain('after="new_user_1"')
    // What follows a compaction in the view is read from where that compaction ends, not from its own place in the log.
    expect(baton.text).toContain(`after="${origin}"`)
    expect(baton.text).not.toContain('after="cmp_prev"')
    expect(baton.text).toContain('[OMNE_FOLD_META epoch=0 inv=0 mut=0 dup=0 steps=0]')
    expect(baton.diagnostic).toContain('hot-state-saturation')
    const message = judgeMessage({
      id: inputOf(request).outputMessageId,
      role: 'user',
      blocks: [
        {
          kind: 'text',
          id: 'continuity-baton',
          visibility: { toModel: true, toHuman: true },
          text: baton.text,
        },
      ],
    })
    if ('rejected' in message) throw new Error(message.rejected)
    const meter = createMeter(inputOf(request), { inflation: 1.17 })
    const measured = await measureDefaultInput(
      meter.resources,
      access,
      inputOf(request),
      assembledFor(inputOf(request), [message.ok], true),
      'unfinished',
    )
    expect(Number(inputTokens(ok(measured)))).toBeLessThanOrEqual(Math.floor(200_000 * 0.138))
  })

  it.each([
    ['canHandoff is false', { canHandoff: false }],
    ['the turn is protected', { protected: ['new_user_1'] }],
    ['a work barrier exists', { barriers: ['new_user_1'] }],
  ] as const)('suppresses handoff when %s', async (_case, patch) => {
    const origin = 'ref_origin_0'
    const priorText = [
      '[OMNE_WZ_SPINE_V3]',
      '[OMNE_FOLD_META epoch=10 inv=60000 mut=1000 dup=2 steps=0]',
    ].join('\n')
    const entries = [
      entry(
        'cmp_prev',
        20,
        compactionEntryMessage(priorText, { from: origin as never, to: origin as never }),
      ),
      entry('new_user_1', 21, userMessage('Continue the migration.')),
      entry('new_asst_1', 22, assistantMessage('Tests passed 12 items.')),
    ]
    const base = { kind: 'previous' as const, record: 'cmp_prev' as never, pairings: [] }
    const { request } = makeInput({
      entries,
      origin: origin as never,
      archive: 'ses_0',
      base,
      window: 200_000,
      ...('canHandoff' in patch ? { canHandoff: patch.canHandoff } : { canHandoff: true }),
      ...('protected' in patch
        ? { protected: [entry('new_user_1', 21, userMessage('')).ref] }
        : {}),
      ...('barriers' in patch ? { barriers: [entry('new_user_1', 21, userMessage('')).ref] } : {}),
    })
    const result = await runCompaction(request, { inflation: 1.17 })
    expect(result.outcome).toMatchObject({ kind: 'completed' })
  })

  const walked = async (
    folded: number,
    turns: number,
    patch: Readonly<{
      canHandoff?: boolean
      handoffsSpent?: boolean
      barriers?: true
      handoffSteps?: number
    }> = {},
  ) => {
    const origin = 'ref_origin_0' as never
    const prior = `[OMNE_WZ_SPINE_V3]\n[OMNE_FOLD_META epoch=2 inv=100 mut=10 dup=1 steps=${folded}]`
    const rows = Array.from({ length: turns }, (_, at) => [
      entry(`ask_${at}`, 21 + 2 * at, userMessage(`Go on with part ${at}.`)),
      entry(
        `did_${at}`,
        22 + 2 * at,
        assistantMessage(`Part ${at} is written. ${'More of it follows. '.repeat(600)}`),
      ),
    ]).flat()
    const { request } = makeInput({
      entries: [
        entry('cmp_prev', 20, compactionEntryMessage(prior, { from: origin, to: origin })),
        ...rows,
      ],
      origin,
      archive: 'ses_0',
      base: { kind: 'previous', record: 'cmp_prev' as never, pairings: [] },
      window: 1_000_000,
      canHandoff: patch.canHandoff ?? true,
      ...(patch.handoffsSpent && { handoffsSpent: true }),
      ...(patch.barriers && { barriers: [entry(`ask_${turns - 1}`, 0, userMessage('')).ref] }),
    })
    const { outcome } = await runCompaction(request, {
      configuration: {
        ...DEFAULT_COMPACTION_CONFIGURATION,
        ...(patch.handoffSteps && { handoffSteps: patch.handoffSteps }),
      },
    })
    if (outcome?.kind === 'handoff-advised') return { kind: outcome.kind, text: outcome.baton }
    if (outcome?.kind === 'cannot-fit') return { kind: outcome.reason }
    if (outcome?.kind !== 'completed') throw new Error(JSON.stringify(outcome))
    const written = /steps=(\d+)\]/u.exec(textOf(outcome.message))?.[1]
    return { kind: outcome.kind, steps: Number(written) }
  }

  it('adds the steps it folds to those folded before, and hands the work on at the line', async () => {
    const short = await walked(0, 60)
    if (short.steps === undefined) throw new Error('expected a compaction')
    expect(short.steps).toBeGreaterThan(20)
    expect(short.steps).toBeLessThan(60)
    const folds = short.steps
    expect(await walked(2000 - folds - 1, 60)).toEqual({ kind: 'completed', steps: 1999 })
    const over = await walked(2000 - folds, 60)
    expect(over.kind).toBe('handoff-advised')
    expect(over.text?.diagnostic).toBe(`steps-reached(D=0.000,steps=2000/2000,k=3)`)
    expect(over.text?.text).toContain('steps=0]')
  })

  it('takes the line from its configuration', async () => {
    expect((await walked(60, 60, { handoffSteps: 70 })).kind).toBe('handoff-advised')
    expect((await walked(60, 60, { handoffSteps: 7000 })).kind).toBe('completed')
  })

  it('goes on compacting past the line where the work may not be handed on, and still counts', async () => {
    const child = await walked(5000, 60, { canHandoff: false })
    expect(child.kind).toBe('completed')
    expect(child.steps).toBeGreaterThan(5000)
    expect((await walked(5000, 60, { barriers: true })).kind).toBe('completed')
  })

  it('ends where the handoff was due when the handoffs are spent, and compacts as ever before that', async () => {
    const spent = { canHandoff: false, handoffsSpent: true }
    const due = await walked(2000, 60, { canHandoff: true })
    expect(due.kind).toBe('handoff-advised')
    expect(await walked(2000, 60, spent)).toEqual({ kind: 'handoffs-spent' })
    expect((await walked(0, 60, spent)).kind).toBe('completed')
    // Whether anything is awaited is told by the history that says they are spent.
    expect(await walked(2000, 60, { ...spent, barriers: true })).toEqual({ kind: 'handoffs-spent' })
  })

  it('writes the baton again, shorter, when the meter counts more than the writer thought', async () => {
    const priorText =
      '[OMNE_WZ_SPINE_V3]\n[OMNE_FOLD_META epoch=10 inv=60000 mut=1000 dup=2 steps=0]'
    const origin = 'ref_origin_0' as never
    const rows = Array.from({ length: 400 }, (_, at) =>
      entry(
        `long_${at}`,
        21 + at,
        at % 2 === 0
          ? userMessage(`Rule ${at}: never edit src/limit-${at}.ts.`)
          : assistantMessage(
              `Step ${at}: decided to keep retries=${at}; ${'it holds '.repeat(30)}`,
            ),
      ),
    )
    const { request } = makeInput({
      entries: [
        entry('cmp_prev', 20, compactionEntryMessage(priorText, { from: origin, to: origin })),
        ...rows,
      ],
      origin,
      archive: 'ses_0',
      canHandoff: true,
      base: { kind: 'previous', record: 'cmp_prev' as never, pairings: [] },
      window: 200_000,
    })
    const inflation = 2.4
    const { outcome } = await runCompaction(request, { inflation })
    if (outcome?.kind !== 'handoff-advised') throw new Error(JSON.stringify(outcome))
    const { text } = outcome.baton
    const counted = countPlainTokens({ system: [], tools: [], messages: [userMessage(text)] })
    const ceiling = Math.floor(200_000 * 0.138)
    expect(counted * inflation).toBeLessThanOrEqual(ceiling)
    expect(counted * inflation).toBeGreaterThan(ceiling * 0.5)
    expect(text).toContain('Rule 398: never edit src/limit-398.ts.')
  })

  it('ends cannot-fit when the advised handoff baton never fits the frozen target', async () => {
    const origin = 'ref_origin_0'
    const priorText = [
      '[OMNE_WZ_SPINE_V3]',
      '[OMNE_FOLD_META epoch=10 inv=60000 mut=1000 dup=2 steps=0]',
      '## Chronological User-Turn Ledger (grouped by session; user statements in order, long ones cut at " ... ")',
      '### session="ses_0"',
      'e1: Never touch /etc/hosts and keep sk-alpha intact.',
    ].join('\n')
    const prior = compactionEntryMessage(priorText, { from: origin as never, to: origin as never })
    const entries = [
      entry('cmp_prev', 20, prior),
      entry(
        'new_user_1',
        21,
        userMessage('Continue the migration; keep the red line about sk-alpha.'),
      ),
      entry(
        'new_asst_1',
        22,
        assistantMessage('The migration step finished: tests passed 12 items.'),
      ),
    ]
    const base = { kind: 'previous' as const, record: 'cmp_prev' as never, pairings: [] }
    const { request } = makeInput({
      entries,
      origin: origin as never,
      canHandoff: true,
      base,
      window: 200_000,
    })
    const result = await runCompaction(request, { inflation: 50 })
    expect(result.outcome).toEqual({
      kind: 'cannot-fit',
      reason: 'after-compaction',
      diagnostic: 'the continuity handoff baton exceeds the frozen target',
    })
  })

  it('never advises handoff on the first compaction even when canHandoff is declared', async () => {
    const entries = [
      entry(
        'r_1',
        1,
        reminderMessage(
          '[OMNE_WZ_SPINE_V3]\n[OMNE_FOLD_META epoch=10 inv=60000 mut=1000 dup=2 steps=0]',
        ),
      ),
      entry('r_2', 2, userMessage('Continue the migration.')),
      entry('r_3', 3, assistantMessage('Tests passed 12 items.')),
    ]
    const { request } = makeInput({
      entries,
      archive: 'ses_0',
      canHandoff: true,
      window: 200_000,
    })
    const result = await runCompaction(request, { inflation: 1.17 })
    expect(result.outcome).toMatchObject({ kind: 'completed' })
  })

  it('returns cannot-fit protected-floor when the protected lower bound exceeds retention', async () => {
    const big = 'protected detail '.repeat(400)
    const entries = [
      entry('p_1', 1, userMessage(big)),
      entry('p_2', 2, assistantMessage('Summary of the work.')),
    ]
    const { request } = makeInput({
      entries,
      protected: [entry('p_1', 1, userMessage('')).ref],
      window: 10_000,
    })
    const result = await runCompaction(request)
    expect(result.outcome).toMatchObject({ kind: 'cannot-fit', reason: 'protected-floor' })
  })

  it('returns cannot-fit after-compaction when the frozen frame cannot hold any folded state', async () => {
    const entries = [
      entry('t_1', 1, userMessage('One short request about the build.')),
      entry('t_2', 2, assistantMessage('A short answer about the build.')),
    ]
    const { request } = makeInput({ entries, window: 600, goalLimit: 600 })
    const result = await runCompaction(request)
    expect(result.outcome).toMatchObject({ kind: 'cannot-fit', reason: 'after-compaction' })
  })

  it('keeps the task pending while the meter is unavailable and ends it on meter refusal', async () => {
    const { request } = makeInput({ entries: trajectory(), window: 20_000 })
    const pending = await runCompaction(request, { meterFailure: 'unavailable' })
    expect(pending.outcome).toBeNull()
    expect(pending.failure).toMatchObject({ kind: 'unavailable' })
    const refused = await runCompaction(request, { meterFailure: 'invalid' })
    expect(refused.outcome).toMatchObject({ kind: 'failed', reason: 'execution-failed' })
    expect(refused.failure).toBeNull()
  })

  it('cancels a pending task without executing any model call', async () => {
    const { request } = makeInput({ entries: trajectory(), window: 20_000 })
    const records = new Map<string, CompactionRecord>()
    const key = JSON.stringify([request.ref.authority, request.ref.tenant, request.ref.task])
    const store: CompactionStore = {
      read: async ref =>
        succeed(records.get(JSON.stringify([ref.authority, ref.tenant, ref.task])) ?? null),
      async change(ref, decide) {
        const k = JSON.stringify([ref.authority, ref.tenant, ref.task])
        const result = decide(records.get(k) ?? null)
        if ('failure' in result) return result
        if (result.ok.record !== null) records.set(k, result.ok.record)
        return succeed(result.ok.value)
      },
      pending: async () => succeed({ refs: [], next: null }),
    }
    const meter = createMeter(inputOf(request))
    const executor = createDefaultCompactionExecutor({
      store,
      resources: meter.resources,
      access: async () => succeed(access),
    })
    const provider = createContextCompaction({
      authority: request.ref.authority,
      adoption: request.provider,
      store,
      executor,
      input: readFrozen,
      authorize: async () => succeed(undefined),
      custody: async () => succeed(undefined),
    })
    ok(await provider.service.admit({ ...access, request }))
    const operation = ok(
      (await import('@omne-harness/agent-contract')).decodeCompactionOperationId('cancel-1'),
    )
    ok(await provider.service.cancel({ ...access, ref: request.ref, operation }))
    const settled = await provider.reconcile(request.ref)
    expect(settled).toMatchObject({ ok: { phase: 'terminal', outcome: { kind: 'cancelled' } } })
    expect(records.get(key)?.state.phase).toBe('terminal')
  })

  it('rejects an invalid configuration on construction and verifies no completion', async () => {
    const { request } = makeInput({ entries: trajectory(), window: 20_000 })
    const store: CompactionStore = {
      read: async () => succeed(null),
      change: async () => fail({ kind: 'not-found' }),
      pending: async () => succeed({ refs: [], next: null }),
    }
    expect(() =>
      createDefaultCompactionExecutor({
        configuration: {
          ...DEFAULT_COMPACTION_CONFIGURATION,
          postCompactionMaxPercent: 16,
        } as StateFoldedWzConfiguration,
        store,
        resources: createMeter(inputOf(request)).resources,
        access: async () => succeed(access),
      }),
    ).toThrow(TypeError)
  })

  it('re-encodes with the measured inflation until the whole request stays under the configured share', async () => {
    const entries: Entry[] = [
      entry(
        'tight_userx',
        100,
        userMessage('Keep the tight budget red line must remain value=100.'),
      ),
    ]
    let seq = 101
    for (let index = 0; index < 120; index += 1) {
      const callId = `tight-call-${index}`
      entries.push(
        entry(
          `tight_call_${index}x`,
          seq++,
          assistantMessage(
            `Milestone ${index}: decided fix_${index} in /repo/src/tight_${index}.ts with tests passed ${index + 1} items and value=${index * 3}.`,
            [
              {
                callId,
                name: 'edit_file',
                arguments: { file_path: `/repo/src/tight_${index}.ts` },
              },
            ],
          ),
        ),
        entry(
          `tight_res_${index}x`,
          seq++,
          toolMessage(
            callId,
            `Exit code: ${index % 2}\nERR_TIGHT_${index} failed after ${index * 13} ms in /repo/src/tight_${index}.ts with ${index + 2} checks passed`,
          ),
        ),
      )
      if (index % 3 === 0)
        entries.push(
          entry(
            `tight_user_${index}x`,
            seq++,
            userMessage(
              `Round redline ${index}: must keep constraint_${index} and limit=${index * 7} unchanged forever.`,
            ),
          ),
        )
    }
    const { request } = makeInput({
      entries,
      window: 40_000,
      goalLimit: 6_000,
    })
    const result = await runCompaction(request, { inflation: 1.17 })
    expect(result.failure).toBeNull()
    expect(result.outcome).toMatchObject({ kind: 'completed' })
    if (result.outcome?.kind !== 'completed') throw new Error('expected completed')
    const tokens = await measuredFinal(request, result.outcome.message, 1.17)
    expect(tokens).toBeLessThanOrEqual(Math.floor(40_000 * 0.138))
    expect(result.measurements).toBeGreaterThanOrEqual(3)
  })

  it('keeps the compacted block bounded regardless of the number of prior epochs', async () => {
    const build = (epoch: number) => {
      const origin = 'ref_origin_0'
      const priorText = [
        '[OMNE_WZ_SPINE_V3]',
        `[OMNE_FOLD_META epoch=${epoch} inv=${epoch * 1200} mut=400 dup=1 steps=0]`,
        '## Chronological User-Turn Ledger (grouped by session; user statements in order, long ones cut at " ... ")',
        '### session="ses_0"',
        'e1: Never touch /etc/hosts and keep sk-alpha intact.',
      ].join('\n')
      const entries = [
        entry(
          'cmp_prev',
          epoch * 10,
          compactionEntryMessage(priorText, { from: origin as never, to: origin as never }),
        ),
        entry('u_next', epoch * 10 + 1, userMessage('Continue the migration carefully.')),
        entry(
          'a_next',
          epoch * 10 + 2,
          assistantMessage('Migration step finished: tests passed 12 items.'),
        ),
      ]
      return makeInput({
        entries,
        origin: origin as never,
        archive: 'ses_0',
        canHandoff: false,
        base: { kind: 'previous', record: 'cmp_prev' as never, pairings: [] },
        window: 60_000,
      })
    }
    const early = build(1)
    const late = build(60)
    const a = await runCompaction(early.request)
    const b = await runCompaction(late.request)
    expect(a.outcome).toMatchObject({ kind: 'completed' })
    expect(b.outcome).toMatchObject({ kind: 'completed' })
    if (a.outcome?.kind !== 'completed' || b.outcome?.kind !== 'completed')
      throw new Error('expected completed')
    const sizeA = textOf(a.outcome.message).length
    const sizeB = textOf(b.outcome.message).length
    expect(Math.abs(sizeA - sizeB)).toBeLessThan(200)
    expect(sizeB).toBeLessThan(60_000 * 2)
    expect(
      Math.abs(
        JSON.stringify(early.request.input).length - JSON.stringify(late.request.input).length,
      ),
    ).toBeLessThan(60)
  })
})

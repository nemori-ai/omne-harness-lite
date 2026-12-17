// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import type {
  AgentLoopJournal,
  ExtensionInput,
  LoopData,
  LoopExtensionDeclaration,
  LoopRecordEntry,
} from '@omne-harness/agent-contract'
import { succeed } from '@omne-harness/operation-result'
import { loopJournal, openLoop, resolvedBy } from './loop-world.ts'
import { replyText, type W2Options, type W2World } from './w2-world.ts'

const worlds: W2World[] = []
afterEach(async () => {
  for (const world of worlds.splice(0)) await world.close()
})

const PROBE: LoopExtensionDeclaration = {
  name: 'probe',
  position: 'execution_started',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'probe' },
}
const VERSION = { owner: 'test', name: 'probe', revision: '1', digest: 'test:probe' }
const BASIS = { owner: 'test', record: 'enabled', revision: '1', digest: 'test:enabled' }
const REMINDER = {
  id: `msg_${'c'.repeat(40)}`,
  role: 'system_reminder',
  blocks: [
    {
      kind: 'text',
      id: `blk_${'d'.repeat(32)}`,
      visibility: { toHuman: true, toModel: true },
      text: 'mind the budget',
    },
  ],
}

const talker = {
  start: 'take',
  vars: { said: 'said' },
  nodes: {
    take: { kind: 'take', exits: { taken: { to: 'model' } } },
    model: {
      kind: 'model',
      exits: {
        ...Object.fromEntries(
          [
            'truncated',
            'interrupted',
            'no_reply',
            'not_taken',
            'rejected',
            'needs_compaction',
            'lost',
            'blocked',
          ].map(outcome => [outcome, { to: 'end' }]),
        ),
        reply: [
          { when: 'has(answer.text)', set: { said: 'answer.text' }, to: 'end' },
          { to: 'end' },
        ],
      },
    },
    end: { kind: 'finish', reply: 'said', exits: { vetoed: { to: 'end', back: 'budget' } } },
  },
} as LoopData

const probing: W2Options['enabledExtensions'] = {
  async read(input) {
    const members =
      input.position === 'execution_started'
        ? [{ declaration: PROBE, implementation: VERSION }]
        : []
    return succeed({ members, basis: BASIS })
  },
}

/** Each commit that lands on the record, as the entries it appends together. */
function commitsTo(w: W2World): (readonly LoopRecordEntry[])[] {
  const commits: (readonly LoopRecordEntry[])[] = []
  const journal = loopJournal(w) as { appendLoop: AgentLoopJournal<unknown>['appendLoop'] }
  const append = journal.appendLoop.bind(journal)
  journal.appendLoop = async input => {
    const answer = await append(input)
    if ('ok' in answer) commits.push(input.append)
    return answer
  }
  return commits
}

// A tenant member at execution_started answers `output`; the session's loop takes, asks the model and finishes.
async function startedWith(output: unknown) {
  const w = await openLoop(worlds, talker, {
    model: () => ({ parts: [replyText('said', 'said')], reason: 'stop' }),
    tool: () => ({ content: [] }),
    enabledExtensions: probing,
  })
  const heard: ExtensionInput[] = []
  w.extensions.always(async () =>
    succeed({
      implementation: VERSION,
      invoke: async (input: ExtensionInput) => {
        heard.push(input)
        return { kind: 'output' as const, value: output }
      },
    }),
  )
  const commits = commitsTo(w)
  const resolved = resolvedBy(w)
  await w.createSession('loop-execution-started')
  await w.runRound(1, 'say something', 30_000)
  return { w, heard, commits, resolved }
}

describe('a tenant member at execution_started on the new loop (Agent SPEC 347)', () => {
  it('observed: the pass hangs on the execution, opens before the first call of the loop, and the run goes on', async () => {
    const { w, heard, commits } = await startedWith({ kind: 'observed' })
    expect(await w.lastOutcome()).toBe('completed')
    expect(heard).toHaveLength(1)
    expect(heard[0]).toMatchObject({ position: 'execution_started', earlier: [] })
    const at = (kind: string) =>
      commits.findIndex(commit =>
        commit.some(entry => entry.kind === kind && 'point' in entry && entry.call === 0),
      )
    const opened = commits[at('agent-pass')]
    expect(opened).toEqual([
      {
        kind: 'agent-pass',
        call: 0,
        point: 'execution_started',
        action: null,
        chain: [expect.stringContaining('"probe"')],
      },
    ])
    expect(commits[at('agent-member')]).toMatchObject([
      { kind: 'agent-member', call: 0, point: 'execution_started', action: null, index: 0 },
      { kind: 'agent-passed', call: 0, point: 'execution_started', outcome: 'go' },
    ])
    const first = commits.findIndex(commit => commit.some(entry => entry.kind === 'asked'))
    expect(at('agent-pass')).toBeLessThan(first)
    expect(at('agent-member')).toBeLessThan(first)
  })

  it('inject: the reminder enters history once through message admission, and the run goes on', async () => {
    const { w, resolved } = await startedWith({ kind: 'inject', message: REMINDER })
    expect(await w.lastOutcome()).toBe('completed')
    const history = await w.modelView()
    expect(history.filter(message => message.role === 'system_reminder')).toMatchObject([
      { id: REMINDER.id },
    ])
    expect(resolved.filter(item => item.source === 'reminder')).toEqual([
      { source: 'reminder', decision: 'prepared' },
    ])
  })

  it('stop failed: the execution ends failed with the extension as its cause, and no model call is made', async () => {
    const { w } = await startedWith({
      kind: 'stop',
      terminal: 'failed',
      reason: 'budget exhausted',
    })
    expect(await w.lastOutcome()).toBe('failed')
    const [ended] = w.endedRuns()
    if (ended === undefined) throw new Error('the Run did not end')
    expect(await w.runEnd(ended.run)).toEqual({
      conclusion: 'fail',
      failure: { kind: 'extension-stop' },
      standing: expect.any(Object),
    })
    expect(w.modelCalls).toHaveLength(0)
    const warned = w.warnings.filter(line => line.startsWith('agent run ended with a failure'))
    expect(warned).toHaveLength(1)
    expect(warned[0]).toContain('budget exhausted')
  })
})

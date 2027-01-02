import { describe, expect, it } from 'vitest'
import { reportWaitAnswer } from '@omne-harness/dispatch-tool'
import type { Dispatch } from '@omne-harness/dispatch-contract'
import { writeJsonText } from '@omne-harness/json-text'
import { callFailureText, type CallFailure } from '@omne-harness/tool-contract/provider'
import { answerAgents } from '../src/author.ts'
import { dispatchExecutor } from '../src/dispatching.ts'
import { attachAgents, type AgentsCallSource } from '../src/port.ts'
import type { AgentsArguments } from '../src/protocol.ts'
import { runExecutor } from '../src/workflow.ts'
import { CONTEXT, dispatchOf, world } from './world.ts'

const ID = dispatchOf().id
const PEER = 'b'.repeat(64) as Dispatch['session']
const SESSION = dispatchOf().session

const ARGS = {
  targets: { command: 'targets', params: {} },
  dispatch: {
    command: 'dispatch',
    params: { mode: 'delegate', agent: 'helper', instruction: 'work', loop: 'careful' },
  },
  handoff: { command: 'dispatch', params: { mode: 'handoff', agent: 'helper', instruction: 'w' } },
  effort: {
    command: 'dispatch',
    params: { mode: 'delegate', agent: 'helper', instruction: 'w', effort: 'xhigh' },
  },
  nameAlone: {
    command: 'dispatch',
    params: { mode: 'delegate', agent: 'helper', instruction: 'w', name: '运费' },
  },
  shaped: {
    command: 'dispatch',
    params: { mode: 'delegate', agent: 'helper', instruction: 'w', shape: { type: 'string' } },
  },
  show: { command: 'show', params: { dispatch: ID } },
  withdraw: { command: 'withdraw', params: { dispatch: ID } },
  report: { command: 'report', params: { text: '{"n": 1.5}' } },
  message: { command: 'message', params: { to: PEER, text: 'hello' } },
  named: { command: 'message', params: { to: PEER, text: 'hello', id: 'note-1' } },
  list: { command: 'list', params: { cursor: 'c9' } },
  started: { command: 'list', params: { dispatch: 'started' } },
} as const satisfies Record<string, AgentsArguments>
type Asked = keyof typeof ARGS

type Answer = Readonly<{ ok: unknown }> | Readonly<{ failure: CallFailure }>
function told(subject: string, answer: Answer): string {
  if (!('failure' in answer)) throw new Error(JSON.stringify(answer))
  return callFailureText(subject, answer.failure)
}

function contextOf(w: ReturnType<typeof world>) {
  attachAgents({ context: w.context, limits: {}, finish: async () => undefined } as never, w.bound)
  return w.context as never
}

/** What the model reads when every service of the domain gives the same answer to a call. */
async function saidOf(
  asked: Asked,
  domain: unknown,
  change: Partial<AgentsCallSource> = {},
): Promise<string> {
  const answer = async () => domain as never
  const script = {
    dispatch: answer,
    show: answer,
    withdraw: answer,
    report: answer,
    message: answer,
    list: answer,
  }
  const context = contextOf(world(script, change))
  const args: AgentsArguments = ARGS[asked]
  return told(
    `Agents ${args.command}`,
    args.command === 'dispatch'
      ? await dispatchExecutor.initial(args, null, context)
      : await answerAgents(args, context),
  )
}

const REFUSED: readonly (readonly [Asked, string, string | undefined, string])[] = [
  [
    'dispatch',
    'unknown-agent',
    undefined,
    'Agents dispatch did not run: one thing to correct. agent: no agent definition of that name is open to you; Agents targets lists them; you gave "helper".',
  ],
  [
    'handoff',
    'agent-not-master',
    undefined,
    'Agents dispatch did not run: one thing to correct. mode: a handoff goes to a master definition only; take delegate, or an agent Agents targets lists as master; you gave "handoff".',
  ],
  [
    'dispatch',
    'dispatcher-archived',
    undefined,
    'Agents dispatch did not run: this session is archived, so it dispatches nothing. Sending it again will not help.',
  ],
  [
    'dispatch',
    'too-deep',
    undefined,
    'Agents dispatch did not run: there is no room below this session for this work: a session at the deepest layer dispatches nothing, and a workflow with an agent node or a workflow node needs two layers below. Sending it again will not help. Instead: do the work here, or hand it over with Agents dispatch in mode handoff.',
  ],
  [
    'dispatch',
    'loop-unfit',
    'the definition references no tool named Shell',
    'Agents dispatch did not run: one thing to correct. loop: it does not fit that agent definition: the definition references no tool named Shell; name another, or leave it out; you gave "careful".',
  ],
  [
    'effort',
    'model-unfit',
    'model gpt-x takes no effort xhigh',
    'Agents dispatch did not run: one thing to correct. effort: the new session cannot start on it: model gpt-x takes no effort xhigh; name another model or effort, or leave them out; you gave "xhigh".',
  ],
  [
    'dispatch',
    'allow-unfit',
    'Computer open is asked about here',
    'Agents dispatch did not run: one thing to correct. allow: only what you may do unasked yourself: Computer open is asked about here. Get it approved here first, by doing it once and having it approved for this session, or leave it out.',
  ],
  [
    'shaped',
    'shape-outside-subset',
    'the root is no object',
    'Agents dispatch did not run: one thing to correct. shape: a report cannot be held to it: the root is no object; you gave {"type":"string"}.',
  ],
  [
    'dispatch',
    'too-many-open',
    undefined,
    'Agents dispatch did not run: this session has as many open dispatches as it may. First wait until one of them reports, or take one back with Agents withdraw. Then send the same call again.',
  ],
  [
    'dispatch',
    'context-unavailable',
    undefined,
    'Agents dispatch did not run: this conversation has no moment to fork at now. Sending it again will not help. Instead: use mode delegate and write what the agent must know into instruction.',
  ],
  [
    'dispatch',
    'context-unavailable',
    'a tool call is not answered yet',
    'Agents dispatch did not run: a tool call is not answered yet. Sending it again will not help. Instead: use mode delegate and write what the agent must know into instruction.',
  ],
  [
    'dispatch',
    'conflict',
    undefined,
    'Agents dispatch did not run: this call already asked for another dispatch. Sending it again will not help. Instead: make a new call.',
  ],
  [
    'dispatch',
    'not-permitted',
    undefined,
    'Agents dispatch did not run: this session may not do that with dispatches. Nothing in this call changes that: take another way, or tell the person.',
  ],
  [
    'dispatch',
    'invalid-request',
    undefined,
    'Agents dispatch broke inside: the dispatch services do not take a value this command let through. This is a fault of the tool, not of your call. Nothing was done.',
  ],
  [
    'show',
    'no-such-dispatch',
    undefined,
    `Agents show did not run: one thing to correct. dispatch: no dispatch of that id is known here; Agents list shows yours; you gave "${ID}".`,
  ],
  [
    'withdraw',
    'already-reported',
    undefined,
    'Agents withdraw did not run: the dispatch has already reported. Sending it again will not help. Instead: read the report with Agents show.',
  ],
  [
    'withdraw',
    'failed',
    undefined,
    'Agents withdraw did not run: the dispatch has already ended as failed. Sending it again will not help. Instead: read why with Agents show.',
  ],
  [
    'withdraw',
    'cannot-withdraw-a-handoff',
    undefined,
    'Agents withdraw did not run: work that was handed over cannot be taken back. Sending it again will not help. Instead: ask that session to stop, with Agents message.',
  ],
  [
    'withdraw',
    'unreachable',
    undefined,
    'Agents withdraw changed nothing: the dispatch is in a state this command does not apply to. Read it again with Agents show, then decide.',
  ],
  [
    'report',
    'unfit',
    'the value/n is not a whole number',
    'Agents report did not run: one thing to correct. text: it does not fit the shape the dispatcher declared: the value/n is not a whole number; you gave "{\\"n\\": 1.5}".',
  ],
  [
    'report',
    'not-dispatched',
    undefined,
    'Agents report did not run: no work was dispatched to this session, so it has no report to hand back. Sending it again will not help. Instead: say it in your reply.',
  ],
  [
    'report',
    'already-reported',
    undefined,
    'Agents report did not run: this work has handed back its one report. Sending it again will not help. Instead: end your turn; what is still to say goes with Agents message.',
  ],
  [
    'report',
    'withdrawn',
    undefined,
    'Agents report did not run: the dispatch was withdrawn, so no report of it is taken any more. Sending it again will not help. Instead: end your turn.',
  ],
  [
    'report',
    'no-report-in-this-mode',
    undefined,
    'Agents report did not run: this work was handed over to this session, so nobody waits for a report of it. Sending it again will not help. Instead: say it to the person here, in your reply.',
  ],
  [
    'report',
    'not-started',
    undefined,
    'Agents report did not run: the session of this dispatch is not made yet. Nothing was done; send the same call again in a minute.',
  ],
  [
    'message',
    'to-self',
    undefined,
    `Agents message did not run: one thing to correct. to: a message goes to another session, and this is your own; you gave "${PEER}".`,
  ],
  [
    'message',
    'no-such-session',
    undefined,
    `Agents message did not run: one thing to correct. to: you have no such session; Agents list gives them; you gave "${PEER}".`,
  ],
  [
    'message',
    'archived',
    undefined,
    'Agents message did not run: that session is archived and takes no message. Sending it again will not help.',
  ],
  [
    'nameAlone',
    'name-taken',
    undefined,
    'Agents dispatch did not run: one thing to correct. name: another of your works in a copy has it and is still open; name what this one does; you gave "运费".',
  ],
  [
    'nameAlone',
    'isolation-unsaid',
    undefined,
    'Agents dispatch did not run: one thing to correct. isolated: you have other work open in this place, so say which is meant: true, when it changes any file, also one that no other work touches; false, when it changes none, or must work on what the others have not finished.',
  ],
  [
    'dispatch',
    'copies-not-laid',
    'no room left',
    'Agents dispatch did not run: its copy could not be laid, and nothing was started: no room left. Sending it again will not help. Instead: dispatch the works one at a time, without isolated.',
  ],
  [
    'dispatch',
    'asks-a-person',
    'Running the check of the project (pnpm test)',
    'Agents dispatch did not run: nobody attends that session, so nobody could be asked there, and this needs a person to allow it: Running the check of the project (pnpm test). First do that once here yourself, so that the person is asked and can allow it for this session, which then holds for the work as well; once only does not. Where they do not allow it, dispatch the works one at a time without isolated instead. Then send the same call again.',
  ],
  [
    'dispatch',
    'nothing-to-copy',
    'this session has no workspace it may write',
    'Agents dispatch did not run: this session has no workspace it may write. Sending it again will not help. Instead: leave isolated out.',
  ],
  [
    'message',
    'media-unreadable',
    'the reference names no medium that is ready',
    'Agents message did not run: one thing to correct. media: one of them cannot go with the message: the reference names no medium that is ready; copy every field of the reference as the receipt has it.',
  ],
]

describe('what the model reads when the domain refuses', () => {
  it.each(REFUSED)('%s: %s (%s)', async (asked, reason, detail, text) => {
    expect(
      await saidOf(asked, {
        kind: 'refused',
        reason,
        ...(detail === undefined ? {} : { detail }),
      }),
    ).toBe(text)
  })
})

const SILENT =
  'broke inside: the dispatch services do not answer now. This is a fault of the tool, not of your call. Nothing was done.'

describe('what the model reads when the domain does not answer', () => {
  it('names what the store said, and says when asking again does not help', async () => {
    const outcome = { kind: 'basis-unavailable', said: 'command_limit: 9 > 8', lasting: true }
    expect(await saidOf('dispatch', outcome)).toContain(
      'the dispatch was not written: command_limit: 9 > 8; asking again does not help',
    )
  })

  it.each(['dispatch', 'show', 'withdraw', 'report', 'message', 'started'] as const)(
    '%s: nothing was done',
    async asked => {
      const said = await saidOf(asked, { kind: 'basis-unavailable' })
      expect(said).toBe(`Agents ${ARGS[asked].command} ${SILENT}`)
    },
  )

  it.each([
    ['dispatch', 'whether the work was dispatched is not known. Look with Agents list before'],
    [
      'message',
      'whether the message was sent is not known. Look with a read of that session, with Sessions among your tools, before',
    ],
  ] as const)(
    '%s: another call would be another piece of work, so look first',
    async (asked, text) => {
      expect(await saidOf(asked, { kind: 'unknown' })).toBe(
        `Agents ${asked}: ${text} you send it again.`,
      )
    },
  )

  it.each([
    ['named', 'whether the message was sent'],
    ['report', 'whether the report was handed back'],
    ['withdraw', 'whether the work was taken back'],
  ] as const)('%s: the same call is taken once', async (asked, text) => {
    expect(await saidOf(asked, { kind: 'unknown' })).toBe(
      `Agents ${ARGS[asked].command}: ${text} is not known. Send the same call again, unchanged: what took effect is recalled, not done twice.`,
    )
  })

  it('a write that throws may have been done, a read that throws has not', async () => {
    const down = async () => Promise.reject(new Error('down'))
    const context = contextOf(world({ dispatch: down, show: down }))
    expect(
      told('Agents dispatch', await dispatchExecutor.initial(ARGS.dispatch, null, context)),
    ).toContain('is not known')
    expect(told('Agents show', await answerAgents(ARGS.show, context))).toBe(
      `Agents show ${SILENT}`,
    )
  })
})

describe('what the model reads when a call cannot reach what it needs', () => {
  it('dispatching is not set up, the services are away, or the call acts for nobody', async () => {
    expect(
      told('Agents show', await answerAgents(ARGS.show, { signal: new AbortController().signal })),
    ).toBe(
      'Agents show did not run: dispatching is not set up for this session. Sending it again will not help. Instead: go on without it, and tell the person.',
    )
    expect(await saidOf('show', null, { dispatching: () => undefined })).toBe(
      `Agents show ${SILENT}`,
    )
    expect(await saidOf('show', null, { context: async () => undefined })).toBe(
      `Agents show ${SILENT}`,
    )
    const elsewhere = { context: async () => ({ ...CONTEXT, tenant: 'tenant-b' as never }) }
    expect(await saidOf('show', null, elsewhere)).toBe(
      'Agents show did not run: this call does not act for a session of this tenant. Nothing in this call changes that: take another way, or tell the person.',
    )
  })

  it('the directory refuses the cursor or the caller, or cannot be read; so do the definitions', async () => {
    const page = (failure: 'invalid' | 'denied' | 'unavailable') => ({
      sessions: async () => ({ failure }),
    })
    expect(await saidOf('list', null, page('invalid'))).toBe(
      'Agents list did not run: one thing to correct. cursor: the next of the last list, under the same filters; leave it out to start again; you gave "c9".',
    )
    expect(await saidOf('list', null, page('denied'))).toContain('this session may not do that')
    expect(await saidOf('list', null, page('unavailable'))).toBe(
      'Agents list broke inside: the list of sessions cannot be read now. This is a fault of the tool, not of your call. Nothing was done.',
    )
    expect(await saidOf('targets', null, { targets: async () => undefined })).toBe(
      'Agents targets broke inside: the agent definitions cannot be read now. This is a fault of the tool, not of your call. Nothing was done.',
    )
  })
})

const RUN = {
  command: 'run',
  params: { name: 'triage', input: 'eight items' },
} as const
const runSaid = async (domain: unknown) =>
  told(
    'DynamicWorkflow run',
    await runExecutor.initial(
      RUN,
      null,
      contextOf(world({ dispatch: async () => domain as never })),
    ),
  )

describe('what the model reads when a workflow does not start', () => {
  it.each([
    [
      'no-such-workflow',
      '',
      'one thing to correct. name: no published workflow definition of that name is open to this session; publish it first, or give a graph in place of the name; you gave "triage".',
    ],
    [
      'input-unfit',
      'it is not JSON',
      'one thing to correct. input: it does not fit the shape the workflow declares: it is not JSON; you gave "eight items".',
    ],
    [
      'graph-refused',
      'node "end": a finish says its reply\nnode "read": no tool named Shell',
      '2 things to correct. graph: node "end": a finish says its reply. graph: node "read": no tool named Shell.',
    ],
  ])('%s', async (reason, detail, text) => {
    expect(await runSaid({ kind: 'refused', reason, detail })).toBe(
      `DynamicWorkflow run did not run: ${text}`,
    )
  })

  it('counts the places of a graph past the eighth, and says that a lost start is to be looked up', async () => {
    const detail = Array.from({ length: 30 }, (_, at) => `node ${String(at)}: wrong`).join('\n')
    expect(await runSaid({ kind: 'refused', reason: 'graph-refused', detail })).toContain(
      'graph: node 7: wrong. and more: 22 other places of the graph.',
    )
    expect(await runSaid({ kind: 'unknown' })).toBe(
      'DynamicWorkflow run: whether the workflow was started is not known. Look with Agents list before you send it again.',
    )
  })
})

describe('what the model reads of a dispatch that ended without a report', () => {
  const state = (id: string) => new TextEncoder().encode(JSON.stringify({ dispatch: id }))
  const resumed = async (
    executor: Pick<typeof dispatchExecutor | typeof runExecutor, 'resume'>,
    subject: string,
    response: unknown,
    checkpoint = state(ID),
  ) =>
    told(
      subject,
      await executor.resume({ checkpoint, response: response as never }, null, {} as never),
    )
  const answer = (dispatch: Dispatch) => ({
    kind: 'answer',
    value: JSON.parse(writeJsonText(reportWaitAnswer(dispatch))) as unknown,
  })
  const ended = (change: Partial<Dispatch>) =>
    resumed(dispatchExecutor, 'Agents dispatch', answer(dispatchOf(change)))

  it('says what broke, that what was done stands, and where to read it', async () => {
    expect(
      await ended({ state: 'failed', failure: { cause: 'run-failed', detail: 'it broke' } }),
    ).toBe(
      `Agents dispatch: the dispatch ${ID} ended without a report: run-failed: it broke. What it did until then stands, and its session ${SESSION} still exists. Read there what was done before you dispatch the work again.`,
    )
    expect(
      await ended({
        state: 'failed',
        failure: { cause: 'session-not-created', detail: 'archived' },
      }),
    ).toBe(
      `Agents dispatch: the dispatch ${ID} never started, because its session could not be made: archived. Nothing of the work was done.`,
    )
    expect(
      await ended({ state: 'failed', failure: { cause: 'copies-not-laid', detail: 'no room' } }),
    ).toBe(
      `Agents dispatch: the dispatch ${ID} never started, because its copy could not be laid: no room. Nothing of the work was done.`,
    )
    expect(await ended({ state: 'withdrawn', stop: 'requested' })).toBe(
      `Agents dispatch: the dispatch ${ID} ended without a report: withdrawn. What it did until then stands, and its session ${SESSION} still exists. It was taken back: do not dispatch it again unless you are asked to.`,
    )
  })

  it('goes on where it is not known whether the work was started, and says so', async () => {
    const answered = await dispatchExecutor.resume(
      { checkpoint: state(ID), response: answer(dispatchOf({ state: 'accepted' })) as never },
      null,
      {} as never,
    )
    const text = JSON.stringify(answered)
    expect(answered).toHaveProperty('ok')
    expect(text).toContain('it could not be told whether the session of this work was made')
    expect(text).toContain('do not dispatch it again')
  })

  it('does not say that a session is there, or that nothing was done, where that is not known', async () => {
    expect(await ended({ state: 'withdrawn', stop: 'not-needed' })).toBe(
      `Agents dispatch: the dispatch ${ID} was taken back before its session was made. Nothing of the work was done.`,
    )
    const open = `the dispatch ${ID} was taken back, and it is not known whether its session was made before: asked for ten minutes, it could not be told. It is asked further, and the session is stopped if it is there. Do not take it that nothing was done: read how it stands with Agents show of ${ID}.`
    expect(await ended({ state: 'withdrawn', stop: 'start-not-known' })).toBe(
      `Agents dispatch: ${open}`,
    )
    const interrupted = { by: 'dispatcher', nodes: null } as const
    const run = dispatchOf({
      mode: 'workflow',
      state: 'withdrawn',
      stop: 'start-not-known',
      interrupted,
    })
    expect(await resumed(runExecutor, 'DynamicWorkflow run', answer(run))).toBe(
      `DynamicWorkflow run: ${open}`,
    )
  })

  it.each([
    ['call-stopped', 'a stop of the call that started it'],
    ['dispatcher', 'the session that started it'],
    ['dispatcher-archived', 'the archive of the session that started it'],
    ['carrier', 'a cancel in its own session'],
    ['someone-new', 'someone-new'],
  ])('names who interrupted a workflow (%s) and which nodes finished', async (by, said) => {
    const interrupted = { by: by as never, nodes: { done: ['take', 'sort'], stopped: [] } }
    const run = dispatchOf({ mode: 'workflow', state: 'withdrawn', interrupted })
    expect(await resumed(runExecutor, 'DynamicWorkflow run', answer(run))).toBe(
      `DynamicWorkflow run: the workflow ${ID} was interrupted by ${said}. Nodes that finished: take, sort. Nodes stopped: none. Its session ${SESSION} still exists.`,
    )
  })

  it('says that the work stands when only its outcome cannot be given', async () => {
    const other = dispatchOf({ id: `dsp_${'9'.repeat(64)}` as never, state: 'withdrawn' })
    for (const response of [{ kind: 'no-answer' }, { kind: 'declined' }, answer(other)])
      expect(await resumed(dispatchExecutor, 'Agents dispatch', response)).toBe(
        `Agents dispatch ran to its end and its effects stand, but its result cannot be given: what came back is not the outcome of its dispatch. Do not send it again; read it with Agents show of ${ID}.`,
      )
    const kept = new TextEncoder().encode('not json')
    expect(
      await resumed(dispatchExecutor, 'Agents dispatch', answer(dispatchOf()), kept),
    ).toContain(
      'what this call kept of its dispatch cannot be read. Do not send it again; read it with Agents list.',
    )
  })
})

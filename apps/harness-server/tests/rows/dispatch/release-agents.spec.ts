// @module-tag slow
import type { Asked } from '../../../src/lab/model-gateway/asked.ts'
import { existsSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCalls,
  toolCallsByRequest,
  toolLedger,
  toolLedgerText,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { blockIn, hasBlock } from '../../support/reminder-blocks.ts'
import {
  DISPATCHED,
  call,
  dispatchIn,
  registryAs,
  endedAfter,
  reminders,
  settled,
  settledWhen,
} from './release-support.ts'

const OPTIONS = {
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder'],
} as const

/** A model whose dispatched agents first wait, in a Shell call, for a file the test writes: the child
 * is busy in a tool, as a real one would be, and no model reply is held. `pick` answers every other request. */
function busyChildren(
  pick: Parameters<typeof toolCallsByRequest>[0],
  fileOf: (asked: Asked) => string = () => 'go',
) {
  const wait = (file: string) => ({
    id: 'c_wait',
    tool: 'Shell',
    arguments: JSON.stringify({
      command: 'execute',
      intent: 'wait for the test',
      params: { script: `: > running; while [ ! -f ${file} ]; do sleep 0.1; done; echo released` },
    }),
  })
  const script = toolCallsByRequest(asked =>
    asked.mentions(DISPATCHED) && !asked.answered ? [wait(fileOf(asked))] : pick(asked),
  )
  const inWorkspace = (tree: ReleaseTree, file: string) =>
    join(dirname(tree.storageRoot), 'workspace', file)
  const release = (tree: ReleaseTree, file = 'go') => writeFileSync(inWorkspace(tree, file), '')
  /** The script of a dispatched agent has begun: its Shell call is past its start, where a stop reaches it. */
  const running = (tree: ReleaseTree) =>
    pollUntil(
      'the Shell call of the dispatched agent to run',
      () => existsSync(inWorkspace(tree, 'running')),
      begun => begun,
    )
  return { script, release, running }
}

/** The dispatch call of the tree is parked on its wait. */
const parked = (tree: ReleaseTree) =>
  pollUntil(
    'the dispatch call to wait for its report',
    () => ({
      phase: toolLedger(tree.storageRoot).find(row => row.tool === 'Agents')?.phase,
      stage: toolCalls(tree.storageRoot).find(row => row.tool === 'Agents')?.entry?.stage,
    }),
    seen => seen.phase === 'suspended' && seen.stage === 'parked',
  )

async function cancelFirstRun(tree: ReleaseTree, session: string): Promise<void> {
  const started = (await historyOf(tree, session)).find(entry => entry.kind === 'run.started')
  const run = String(started?.payload['run'])
  const cancelled = await tree.cli([
    'cancel-run',
    '--session',
    session,
    '--run',
    run,
    '--urgency',
    'graceful',
  ])
  expect(cancelled.status, cancelled.stderr).toBe(0)
}

const lateDispatch = (asked: Asked) =>
  asked.mentions('agents: delegate late') && !asked.answered && !asked.mentions('arrived after')
    ? [
        call('c_dispatch', 'dispatch', {
          mode: 'delegate',
          agent: 'coding',
          instruction: 'Say the late word.',
        }),
      ]
    : []

const WHOLE_TIME = ['--since', '2026-01-01T00:00:00Z', '--before', '2030-01-01T00:00:00Z']

/** What a fork must not double: the words of the prefix are found in the source alone, each session is
 * charged for the model calls it made itself, and the diagnostics of the forked session read as any other's. */
async function forkLeavesOneCopy(
  tree: ReleaseTree,
  { parent, child }: Readonly<{ parent: string; child: string }>,
  seen: Readonly<{ childRequests: number; parentRequests: number }>,
): Promise<void> {
  const tenant = savedTenant(tree.home)
  const search = async () => {
    const response = await fetch(
      `http://127.0.0.1:${String(tree.port)}/api/session/v3/search-history`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${savedLoginProof(tree.home)}`,
          'omne-message-id': `m-search-${String(Math.random())}`,
        },
        body: JSON.stringify({
          tenant,
          content: { kind: 'literals', all: ['code word is HERON'], caseSensitive: true },
          cursor: null,
        }),
      },
    )
    return (await response.json()) as {
      outcome: string
      body: { hits?: { session: string; position: string }[]; complete?: boolean }
    }
  }
  const found = await pollUntil(
    'the history index to cover both sessions',
    search,
    answer => answer.outcome === 'succeeded' && answer.body.complete === true,
  )
  const hits = found.body.hits ?? []
  expect(hits.length).toBeGreaterThan(0)
  expect(hits.map(hit => hit.session)).toEqual(hits.map(() => parent))
  expect(new Set(hits.map(hit => hit.position)).size).toBe(hits.length)

  type Usage = {
    body: { total: { calls: number }; groups: { key: string[]; measures: { calls: number } }[] }
  }
  const usage = async (session: string | null) => {
    const scope = session === null ? [] : ['--session', session]
    const time = [...WHOLE_TIME, '--zone', 'UTC', '--tenant', tenant]
    const answer = await tree.cli(['query-usage', ...time, ...scope, '--group-by', 'source'])
    expect(answer.status, answer.stderr).toBe(0)
    const { total, groups } = (JSON.parse(answer.stdout) as Usage).body
    const model = groups.find(group => group.key[0] === 'model')?.measures.calls ?? 0
    return { all: total.calls, model }
  }
  const [ofChild, ofParent, ofTenant] = [await usage(child), await usage(parent), await usage(null)]
  expect(ofChild.model).toBe(seen.childRequests)
  expect(ofParent.model).toBe(seen.childRequests + seen.parentRequests)
  expect(ofTenant.model).toBe(seen.childRequests + seen.parentRequests)
  expect(ofTenant.all).toBe(ofParent.all)

  const diagnostics = await tree.cli([
    'read-session-diagnostics',
    '--session',
    child,
    '--tenant',
    tenant,
  ])
  expect(diagnostics.status, diagnostics.stderr).toBe(0)
  expect(diagnostics.stdout).toContain('run')
}

describe('the Agents tool on the release tree', () => {
  it(
    'spawns an agent whose session is forked from the conversation as it was when the work was dispatched',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const seen: { child?: Asked; childRequests: number; parentRequests: number } = {
        childRequests: 0,
        parentRequests: 0,
      }
      const spawn = (id: string, instruction: string) =>
        call(id, 'dispatch', { mode: 'spawn', agent: 'coding', instruction })
      const script = toolCallsByRequest(asked => {
        if (asked.mentions(DISPATCHED)) seen.childRequests += 1
        else seen.parentRequests += 1
        if (asked.mentions(DISPATCHED)) {
          seen.child ??= asked
          const at = asked.said.findIndex(each => each.text.includes(DISPATCHED))
          return asked.said.slice(at).some(each => each.from === 'tool')
            ? []
            : [call('c_report', 'report', { text: 'I know the word' })]
        }
        if (asked.mentions('agents: spawn now') && !asked.answered)
          return [spawn('c_spawn', 'Tell me the code word.')]
        return []
      })
      // More than the two hundred thousand bytes a copied conversation was once held to, in three inputs:
      // Linux holds one argument of a command to 128 KiB.
      const filler = 'filler words. '.repeat(7_000)
      const exitCode = await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const parent = await tree.startSession(`Remember: the code word is HERON. ${filler}`)
        await settled(tree, parent)
        for (const part of [filler, filler]) {
          const more = await tree.cli(['send-input', '--session', parent, '--text', part])
          expect(more.status, more.stderr).toBe(0)
          await settled(tree, parent)
        }
        const sent = await tree.cli([
          'send-input',
          '--session',
          parent,
          '--text',
          'agents: spawn now',
        ])
        expect(sent.status, sent.stderr).toBe(0)
        // The dispatch starts in the background; its report comes back as the outcome of the call.
        const { outcomes } = await settledWhen(tree, parent, 'the report', seen =>
          seen.outcomes.includes('I know the word'),
        )
        expect(outcomes).toContain('"report":"I know the word"')
        expect(outcomes).toContain(
          'This is background call b1 (Agents dispatch: dispatch c_spawn).',
        )
        const [dispatch] = await (await registryAs(tree, parent)).made()
        if (dispatch === undefined) throw new Error('no dispatch')
        expect(dispatch).toMatchObject({ mode: 'spawn', state: 'reported' })
        expect(dispatch.context).toMatch(/^\["[^"]+","\d+","\d+"\]$/u)

        // The input of the dispatched session holds the work alone; the conversation is not in it.
        // Read it once it is quiet: its run may still be ending after the report.
        await settledWhen(tree, dispatch.session, 'the dispatched session', () => true)
        const child = await historyOf(tree, dispatch.session)
        const told = reminders(child)
        const starting = told.find(text => text.includes(DISPATCHED))
        expect(starting).toContain('This session is forked from the dispatching session')
        expect(starting).toContain('Work:\\nTell me the code word.')
        expect(JSON.stringify(child)).not.toContain('the code word is HERON')
        // Its first runtime context reminder is the whole snapshot: it is told in a scope of its own.
        const context = told.filter(text => text.includes('Runtime context: '))
        expect(context[0]).toContain('Runtime context: the current values')
        // That snapshot tells it the commands it cannot use there: nobody attends a dispatched session, and it may report.
        const closed = blockIn(seen.child, 'session.modes')['closed'] as {
          tool: string
          command: string
        }[]
        const noPerson = 'no person can be asked for an answer in this session now'
        expect(closed).toContainEqual({ tool: 'Ask', command: 'ask', reason: noPerson })
        expect(closed.map(each => `${each.tool} ${each.command}`)).not.toContain('Agents report')
        expect(hasBlock(seen.child, 'goal.examining')).toBe(false)

        // A person reads the conversation it started with through the command line, under its source.
        const read = [
          'read-history',
          '--session',
          dispatch.session,
          '--tenant',
          savedTenant(tree.home),
        ]
        const plain = await tree.cli(read)
        expect(plain.status, plain.stderr).toBe(0)
        expect(plain.stdout).not.toContain('the code word is HERON')
        const whole = await tree.cli([...read, '--inherited'])
        expect(whole.status, whole.stderr).toBe(0)
        const lines = whole.stdout.split('\n')
        expect(lines[0]).toBe(`--- inherited: session ${parent} ---`)
        expect(whole.stdout).toContain('the code word is HERON')
        expect(lines.indexOf('--- this session ---')).toBeGreaterThan(
          lines.findIndex(line => line.includes('agents: spawn now')),
        )
        expect(whole.stdout.endsWith(plain.stdout)).toBe(true)

        // Its first model request is given the conversation of the dispatcher, then its own rows.
        const given = seen.child?.transcript ?? ''
        expect(Buffer.byteLength(given)).toBeGreaterThan(200_000)
        const said = given.indexOf('the code word is HERON')
        const asked = given.indexOf('agents: spawn now')
        const work = given.indexOf(DISPATCHED)
        expect(said).toBeGreaterThan(-1)
        expect(asked).toBeGreaterThan(said)
        expect(work).toBeGreaterThan(asked)
        expect(given).not.toContain('c_spawn')
        expect(given).not.toContain('It starts from a copy of the conversation')

        await forkLeavesOneCopy(tree, { parent, child: dispatch.session }, seen)

        const later = await tree.cli([
          'send-input',
          '--session',
          parent,
          '--text',
          'The word changed to EGRET.',
        ])
        expect(later.status, later.stderr).toBe(0)
        await settledWhen(tree, parent, 'the turn of the later input', endedAfter('EGRET'))
        expect(JSON.stringify(await historyOf(tree, dispatch.session))).not.toContain('EGRET')
        expect(JSON.stringify(await historyOf(tree, parent))).not.toContain(dispatch.session + '/')

        // Archiving the source takes its child with it, as for any child; the prefix stays readable.
        const archived = await tree.cli(['archive-session', '--session', parent])
        expect(archived.status, archived.stderr).toBe(0)
        const after = await tree.cli([...read, '--inherited'])
        expect(after.status, after.stderr).toBe(0)
        expect(after.stdout).toContain('the code word is HERON')
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'shows a person and an agent what the sessions are to each other: the command line and Sessions list give the relation and narrow by it',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const sessions = (id: string, params: Record<string, unknown>) => ({
        id,
        tool: 'Sessions',
        arguments: JSON.stringify({ command: 'list', params }),
      })
      const script = toolCallsByRequest(asked => {
        if (asked.mentions(DISPATCHED))
          return asked.answered ? [] : [call('c_report', 'report', { text: 'done' })]
        if (asked.mentions('sessions: look') && !asked.mentions('c_children'))
          return [
            sessions('c_children', { relation: 'child' }),
            sessions('c_mains', { relation: 'main', attendance: 'attended' }),
          ]
        return lateDispatch(asked)
      })
      const exitCode = await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const parent = await tree.startSession('agents: delegate late')
        await settled(tree, parent)
        const registry = await registryAs(tree, parent)
        // A dispatch makes its session only once it leaves `accepted`; before that there is none to list.
        const [dispatch] = await pollUntil(
          'the session of the dispatch to be made',
          () => registry.made(),
          made => made[0] !== undefined && made[0].state !== 'accepted',
        )
        if (dispatch === undefined) throw new Error('no dispatch')
        const child = dispatch.session
        const rows = async (args: readonly string[]) => {
          const answer = await tree.cli(['list-sessions', ...args])
          expect(answer.status, answer.stderr).toBe(0)
          const listed = (
            JSON.parse(answer.stdout) as { body: { sessions: Record<string, unknown>[] } }
          ).body.sessions
          return Object.fromEntries(listed.map(row => [String(row['session']), row]))
        }
        const all = await rows([])
        expect(all[child]).toMatchObject({
          relation: 'child',
          parent,
          origin: null,
          root: parent,
          depth: 1,
          attendance: 'unattended',
          definition: 'coding',
        })
        expect(all[parent]).toMatchObject({
          relation: 'main',
          parent: null,
          depth: 0,
          attendance: 'attended',
        })
        expect(Object.keys(await rows(['--relation', 'child']))).toEqual([child])
        expect(Object.keys(await rows(['--parent', parent]))).toEqual([child])
        expect(Object.keys(await rows(['--attendance', 'attended']))).toEqual([parent])
        expect(Object.keys(await rows(['--relation', 'handoff']))).toEqual([])
        expect(Object.keys(await rows(['--definition', 'nobody']))).toEqual([])

        const sent = await tree.cli(['send-input', '--session', parent, '--text', 'sessions: look'])
        expect(sent.status, sent.stderr).toBe(0)
        const { results } = await settledWhen(
          tree,
          parent,
          'the turn that looks',
          endedAfter('sessions: look'),
        )
        const [children, mains] = results
          .split('done Sessions list ')
          .slice(1)
          .map(
            part =>
              JSON.parse(part.slice(part.indexOf('\n') + 1).split('\n')[0] ?? '[]') as Record<
                string,
                unknown
              >[],
          )
        expect(children).toMatchObject([
          {
            session: child,
            relation: 'child',
            parent,
            depth: 1,
            attendance: 'unattended',
            definition: 'coding',
          },
        ])
        expect(mains?.map(row => row['session'])).toEqual([parent])
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'lets the dispatched agent run its own tools while the dispatching call waits for the report',
    { tags: ['slow'], timeout: 120_000 },
    async () => {
      const shell = {
        id: 'c_work',
        tool: 'Shell',
        arguments: JSON.stringify({
          command: 'execute',
          intent: 'do the work',
          params: { script: 'echo the child worked' },
        }),
      }
      const script = toolCallsByRequest(asked => {
        if (asked.mentions(DISPATCHED)) {
          if (!asked.answered) return [shell]
          return asked.mentions('c_report')
            ? []
            : [call('c_report', 'report', { text: 'worked with a tool' })]
        }
        return lateDispatch(asked)
      })
      const exitCode = await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const parent = await tree.startSession('agents: delegate late')
        const { outcomes } = await settledWhen(tree, parent, 'the report', seen =>
          seen.outcomes.includes('worked with a tool'),
        )
        expect(outcomes).toContain('"report":"worked with a tool"')
        const [dispatch] = await (await registryAs(tree, parent)).made()
        if (dispatch === undefined) throw new Error('no dispatch')
        const child = await settled(tree, dispatch.session)
        expect(child.results).toContain('the child worked')
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'delegates work to a child session, returns its one report as the result of the call, and lists and shows the dispatch',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const declared: { parent?: Asked; child?: Asked } = {}
      const script = toolCallsByRequest(asked => {
        const dispatched = asked.mentions(DISPATCHED)
        if (dispatched) declared.child ??= asked
        else if (asked.mentions('agents: delegate')) declared.parent ??= asked
        if (dispatched)
          return asked.answered ? [] : [call('c_report', 'report', { text: 'the word is PELICAN' })]
        if (asked.mentions('agents: look') && !asked.mentions('c_show')) {
          const dispatch = dispatchIn(asked)
          return [
            call('c_children', 'list', { relation: 'child' }),
            call('c_reported', 'list', { dispatch: 'reported' }),
            call('c_show', 'show', { dispatch }),
            call('c_bad', 'dispatch', { mode: 'delegate', instruction: 'whose?' }),
            {
              id: 'c_sessions',
              tool: 'Sessions',
              arguments: JSON.stringify({ command: 'list', params: {} }),
            },
          ]
        }
        if (asked.mentions('agents: delegate') && !asked.answered)
          return [
            call('c_targets', 'targets'),
            call('c_dispatch', 'dispatch', {
              mode: 'delegate',
              agent: 'coding',
              instruction: 'Say the code word.',
              expectation: 'One line with the word.',
            }),
          ]
        return []
      })
      const exitCode = await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const parent = await tree.startSession('agents: delegate')
        // The dispatch answers at once with a placeholder; its result comes back as a reminder that wakes the parent.
        const first = await settledWhen(tree, parent, 'the report', seen =>
          seen.outcomes.includes('PELICAN'),
        )
        expect(first.results).toContain('done Agents targets')
        expect(first.results).toMatch(/"agent":"coding","type":"master"/u)
        expect(first.results).toContain('started in the background')
        expect(first.outcomes).toContain(
          'This is background call b1 (Agents dispatch: dispatch c_dispatch).',
        )
        expect(first.outcomes).toContain('done Agents dispatch')
        expect(first.outcomes).toContain('"report":"the word is PELICAN"')
        expect(first.outcomes).toContain('"reportIs":"what the dispatched agent handed back"')
        expect(first.outcomes).toContain('"expectation":"One line with the word."')

        const registry = await registryAs(tree, parent)
        const [dispatch] = await registry.made()
        if (dispatch === undefined) throw new Error('the registry has no dispatch of the parent')
        expect(await registry.delivered(dispatch.id)).toMatchObject({
          state: 'reported',
          mode: 'delegate',
          report: { text: 'the word is PELICAN', origin: 'report' },
          delivery: { kind: 'delivered', to: 'result' },
        })
        const child = await settled(tree, dispatch.session)
        expect(reminders(child.entries).some(text => text.includes('Say the code word.'))).toBe(
          true,
        )
        expect(child.results).toContain('done Agents report')
        // One place only: the outcome of the call, not also an input of the report.
        expect(reminders(first.entries).filter(text => text.includes('PELICAN'))).toHaveLength(1)
        expect(reminders(first.entries).some(text => text.includes('arrived after'))).toBe(false)

        const usageIn = (asked: Asked | undefined) => asked?.tool('Agents')?.description
        expect(usageIn(declared.parent)).toContain('dispatch {mode=')
        // Both are given the whole tool; the one that was not dispatched is told that it cannot report.
        expect(usageIn(declared.parent)).toContain('report {text}')
        expect(usageIn(declared.child)).toContain('report {text}')
        const closedOf = (asked: Asked | undefined) =>
          (blockIn(asked, 'session.modes')['closed'] as { tool: string; command: string }[]).map(
            each => `${each.tool} ${each.command}`,
          )
        expect(closedOf(declared.parent)).toContain('Agents report')
        expect(closedOf(declared.child)).not.toContain('Agents report')

        const sent = await tree.cli(['send-input', '--session', parent, '--text', 'agents: look'])
        expect(sent.status, sent.stderr).toBe(0)
        const second = await settledWhen(
          tree,
          parent,
          'the turn that looks',
          endedAfter('agents: look'),
        )
        const line = new RegExp(
          `"session":"${dispatch.session}","title":[^{}]*"relation":"child","attendance":"unattended","definition":"coding","lifecycle":"[a-z]+","dispatch":\\{"id":"${dispatch.id}","state":"reported","mode":"delegate"\\}`,
          'u',
        )
        expect(second.results).toMatch(line)
        expect(second.results).toContain(
          `{"session":"${dispatch.session}","relation":"child","attendance":"unattended","definition":"coding","dispatch":{"id":"${dispatch.id}","state":"reported","mode":"delegate"}}`,
        )
        expect(second.results).toContain(
          '"delivery":"delivered as the result of the dispatching call"',
        )
        // A dispatch starts in the background before its parameters are read: their failure comes back as its outcome.
        const failed = await settledWhen(tree, parent, 'the outcome of the bad dispatch', seen =>
          seen.outcomes.includes('only a spawn may leave it out'),
        )
        expect(failed.outcomes).toContain(
          'Agents dispatch did not run: one thing to correct. agent: it is missing; only a spawn may leave it out; Agents targets lists them',
        )
        expect(failed.outcomes).toMatch(
          /Usage: Agents \{"command": "dispatch", [^\n]*"params": \{mode=spawn\|delegate\|handoff, agent\?, instruction, expectation\?, shape\?, loop\?, model\?, effort\?=low\|medium\|high\|xhigh\|max, allow\?, isolated\?, name\?\}\}/u,
        )
        expect(second.results).toContain('done Sessions list sessions=')
        const listed =
          second.results.split('\n').find(text => text.includes('done Sessions list')) ?? ''
        expect(second.results.slice(second.results.indexOf(listed))).toContain(dispatch.session)
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'keeps waiting in the background when the dispatching run is cancelled, takes the report as the outcome of the call, and takes one report only',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      // The parent dispatches and, in the same step, waits in a foreground Shell call: its run is still going
      // when it is cancelled, so the cancellation reaches the step and not a run that has already ended.
      const hold = {
        id: 'c_hold',
        tool: 'Shell',
        arguments: JSON.stringify({
          command: 'execute',
          intent: 'hold the run',
          params: { script: 'while [ ! -f hold ]; do sleep 0.1; done; echo held' },
        }),
      }
      const { script, release } = busyChildren(asked => {
        if (!asked.mentions(DISPATCHED))
          return asked.mentions('agents: delegate late') && !asked.answered
            ? [
                call('c_dispatch', 'dispatch', {
                  mode: 'delegate',
                  agent: 'coding',
                  instruction: 'Say the late word.',
                }),
                hold,
              ]
            : []
        if (!asked.mentions('c_report'))
          return [call('c_report', 'report', { text: 'the late word is HERON' })]
        if (asked.mentions('c_again')) return []
        return [
          call('c_again', 'report', { text: 'the late word is HERON' }),
          call('c_other', 'report', { text: 'another report' }),
        ]
      })
      const exitCode = await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const parent = await tree.startSession('agents: delegate late')
        await parked(tree)
        await pollUntil(
          'the Shell call to hold the run',
          () => toolLedger(tree.storageRoot).find(row => row.tool === 'Shell')?.execution,
          execution => execution === 'live',
        )
        const registry = await registryAs(tree, parent)
        const [dispatch] = await registry.made()
        if (dispatch === undefined) throw new Error('the registry has no dispatch of the parent')
        expect(dispatch.state).toBe('started')

        // The cancellation stops the foreground call and leaves the background one waiting for the report.
        await cancelFirstRun(tree, parent)
        const cancelled = await settled(tree, parent)
        expect(
          JSON.stringify(cancelled.entries.find(entry => entry.kind === 'run.terminal')),
        ).toContain('"outcome":"cancelled"')
        expect(cancelled.outcomes).not.toContain('HERON')
        expect(toolLedger(tree.storageRoot).find(row => row.tool === 'Agents')?.phase).toBe(
          'suspended',
        )

        release(tree)
        expect(await registry.delivered(dispatch.id)).toMatchObject({
          state: 'reported',
          report: { text: 'the late word is HERON', origin: 'report' },
          delivery: { kind: 'delivered', to: 'result' },
        })
        const woken = await settledWhen(tree, parent, 'the report', seen =>
          seen.outcomes.includes('the late word is HERON'),
        )
        const arrived = reminders(woken.entries).filter(text =>
          text.includes('the late word is HERON'),
        )
        expect(arrived).toHaveLength(1)
        expect(arrived[0]).toContain(
          'This is background call b1 (Agents dispatch: dispatch c_dispatch).',
        )

        const child = await settled(tree, dispatch.session)
        expect(child.results).toMatch(/done Agents report\n\{[^\n]*"recalled":true/u)
        expect(child.results).toContain(
          'Agents report did not run: this work has handed back its one report.',
        )
        expect((await registry.shown(dispatch.id)).report?.text).toBe('the late word is HERON')
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'stops waiting when a person stops the background dispatch: the dispatch goes on, and its report arrives once as an input that wakes the session',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const { script, release } = busyChildren(asked =>
        asked.mentions(DISPATCHED)
          ? asked.mentions('c_report')
            ? []
            : [call('c_report', 'report', { text: 'the stopped word is IBIS' })]
          : lateDispatch(asked),
      )
      const exitCode = await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const parent = await tree.startSession('agents: delegate late')
        await parked(tree)
        const registry = await registryAs(tree, parent)
        const [dispatch] = await registry.made()
        if (dispatch === undefined) throw new Error('the registry has no dispatch of the parent')

        const listed = await tree.cli(['calls', 'list', '--session', parent, '--json'])
        expect(listed.status, listed.stderr).toBe(0)
        const [reference] = (
          JSON.parse(listed.stdout) as { body: { calls: { producer: { call: string } }[] } }
        ).body.calls.map(item => item.producer.call)
        if (reference === undefined) throw new Error('the dispatch is not in the background')
        const stop = await tree.cli(['calls', 'stop', '--session', parent, '--call', reference])
        expect(stop.status, stop.stderr).toBe(0)
        expect(
          await pollUntil(
            'the dispatch call to end',
            () => toolLedger(tree.storageRoot).find(row => row.tool === 'Agents'),
            row => row?.phase === 'settled',
          ),
        ).toMatchObject({ terminal: 'interrupted', waits: [{ phase: 'closed' }] })
        expect((await registry.shown(dispatch.id)).state).toBe('started')

        release(tree)
        expect(await registry.delivered(dispatch.id)).toMatchObject({
          state: 'reported',
          delivery: { kind: 'delivered', to: 'input' },
        })
        const woken = await settledWhen(tree, parent, 'the report as an input', seen =>
          reminders(seen.entries).some(text => text.includes('the stopped word is IBIS')),
        )
        const arrived = reminders(woken.entries).filter(text =>
          text.includes('the stopped word is IBIS'),
        )
        expect(arrived).toHaveLength(1)
        expect(arrived[0]).toContain('arrived after your call stopped waiting')
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'takes back the open dispatch of a session that is archived, and archives the session it dispatched with it',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const { script, release, running } = busyChildren(asked =>
        asked.mentions(DISPATCHED) ? [] : lateDispatch(asked),
      )
      await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const parent = await tree.startSession('agents: delegate late')
        await parked(tree)
        const registry = await registryAs(tree, parent)
        const [dispatch] = await registry.made()
        if (dispatch === undefined) throw new Error('the registry has no dispatch of the parent')
        const bystander = await tree.startSession('hello, I stay')
        await settled(tree, bystander)
        await running(tree)
        expect(await tree.archive(parent)).toHaveProperty('ok')

        const taken = await pollUntil(
          'the dispatch to be taken back',
          () => registry.shown(dispatch.id),
          shown => shown.state === 'withdrawn',
        )
        expect(taken).toMatchObject({ state: 'withdrawn', report: null })
        const listed = async (command: string) => {
          const answer = await tree.cli([command])
          expect(answer.status, answer.stderr).toBe(0)
          return answer.stdout
        }
        const archived = await pollUntil(
          'the dispatched session to follow its parent into the archive',
          () => listed('list-archived-sessions'),
          text => text.includes(dispatch.session),
        )
        const byOf = (session: string) =>
          new RegExp(`"session":"${session}"[^{}]*"archivedBy":"([a-z]+)"`, 'u').exec(archived)?.[1]
        expect(byOf(parent)).toBe('person')
        expect(byOf(dispatch.session)).toBe('parent')
        expect(archived).not.toContain(bystander)
        const response = await fetch(
          `http://127.0.0.1:${String(tree.port)}/api/session/v3/list-sessions`,
          {
            method: 'POST',
            headers: {
              'content-type': 'application/json',
              authorization: `Bearer ${savedLoginProof(tree.home)}`,
              'omne-message-id': 'm-list-after-archive',
            },
            body: JSON.stringify({ tenant: savedTenant(tree.home), cursor: null }),
          },
        )
        const open = await response.text()
        expect(open).toContain(bystander)
        expect(open).not.toContain(parent)
        expect(open).not.toContain(dispatch.session)

        // Not released before the stop arrived: a command let go meanwhile would end on its own.
        const child = await pollUntil(
          'the run of the dispatched session to end',
          () => historyOf(tree, dispatch.session),
          entries => entries.some(entry => entry.kind === 'run.terminal'),
        )
        expect(JSON.stringify(child.find(entry => entry.kind === 'run.terminal'))).toContain(
          '"outcome":"cancelled"',
        )
        expect((await registry.shown(dispatch.id)).state).toBe('withdrawn')
        const stopped = await pollUntil(
          'Tool to report the call of the dispatched session as stopped',
          () => toolLedger(tree.storageRoot).find(row => row.tool === 'Shell'),
          row => row?.phase === 'settled',
        )
        expect(stopped?.terminal).toBe('interrupted')
        release(tree)
      })
    },
  )

  it(
    'refuses a dispatch over the limit of open ones, withdraws one before its report, and refuses a report that comes after the withdrawal',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const target = { id: '' }
      const many = [1, 2, 3, 4].map(n =>
        call(`c_many_${String(n)}`, 'dispatch', {
          mode: 'delegate',
          agent: 'coding',
          instruction: `Do part ${String(n)}.`,
        }),
      )
      const { script, release } = busyChildren(
        asked => {
          if (asked.mentions(DISPATCHED)) return []
          if (asked.mentions('agents: withdraw'))
            return asked.mentions('c_withdraw')
              ? []
              : [
                  call('c_withdraw', 'withdraw', { dispatch: target.id }),
                  call('c_withdraw_again', 'withdraw', { dispatch: target.id }),
                ]
          return asked.mentions('agents: many') && !asked.answered ? many : []
        },
        asked => (asked.mentions('Do part 1.') ? 'go-first' : 'go-rest'),
      )
      const exitCode = await onReleaseTree({ ...OPTIONS, script }, async tree => {
        const parent = await tree.startSession('agents: many')
        const registry = await registryAs(tree, parent)
        const open = await pollUntil(
          'three dispatches to start',
          () => registry.made(),
          made => made.filter(dispatch => dispatch.state === 'started').length === 3,
        )
        expect(open).toHaveLength(3)
        const refused = await pollUntil(
          'the fourth dispatch call to end',
          () => toolLedger(tree.storageRoot).filter(row => row.tool === 'Agents'),
          // The ledger file holds what the slot has put on disk: the three waits land a moment apart.
          rows =>
            rows.filter(row => row.phase === 'settled').length === 1 &&
            rows.filter(row => row.phase === 'suspended').length === 3,
        )
        expect(refused).toHaveLength(4)
        expect(toolLedgerText(tree.storageRoot)).toContain(
          'this session has as many open dispatches as it may',
        )

        const first = open.find(dispatch => dispatch.instruction === 'Do part 1.')
        if (first === undefined) throw new Error('the first part was not dispatched')
        release(tree, 'go-rest')
        for (const dispatch of open.filter(item => item.id !== first.id))
          expect(await registry.delivered(dispatch.id)).toMatchObject({
            state: 'reported',
            report: { text: 'done', origin: 'final-reply' },
            delivery: { kind: 'delivered', to: 'result' },
          })

        target.id = first.id
        const sent = await tree.cli([
          'send-input',
          '--session',
          parent,
          '--text',
          'agents: withdraw',
        ])
        expect(sent.status, sent.stderr).toBe(0)
        const second = await settledWhen(
          tree,
          parent,
          'the turn that withdraws',
          endedAfter('agents: withdraw'),
        )
        const withdrew = `done Agents withdraw\n{"dispatch":"${first.id}","state":"withdrawn","stop":`
        expect(second.results.split(withdrew)).toHaveLength(3)
        expect(second.results).toContain('"recalled":false')
        expect(second.results).toContain('"recalled":true')
        const child = await registryAs(tree, first.session)
        expect(await child.dispatching.report(child.ctx, 'a report after the withdrawal')).toEqual({
          kind: 'refused',
          reason: 'withdrawn',
        })
        const stopped = await pollUntil(
          'the stop of the withdrawn run to be confirmed',
          () => registry.shown(first.id),
          dispatch => dispatch.stop === 'confirmed',
        )
        expect(stopped).toMatchObject({ state: 'withdrawn', report: null })
        const withdrawn = await historyOf(tree, first.session)
        expect(JSON.stringify(withdrawn.filter(entry => entry.kind === 'run.terminal'))).toContain(
          '"outcome":"cancelled"',
        )
        release(tree, 'go-first')
        expect((await registry.shown(first.id)).state).toBe('withdrawn')
      })
      expect(exitCode).toBe(0)
    },
  )
})

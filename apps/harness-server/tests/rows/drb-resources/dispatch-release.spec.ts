// @module-tag slow
// Starts the release tree, holds an agent definition in a DRB, and hands a task over through it.
import { existsSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { DrbServices } from '@omne-harness/drb-contract'
import { drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallReferences,
  toolCalls,
  toolCallsByRequest,
  toolCallsThenText,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'
import { DISPATCHED, answered, call, registryAs } from '../dispatch/release-support.ts'

type Message = Readonly<{ role: string; content: unknown }>
const textOf = (message: Message): string =>
  typeof message.content === 'string' ? message.content : JSON.stringify(message.content)

/** A session does the DRB calls its last input plans; a dispatched agent waits for the test, then reports. */
const script = toolCallsByRequest(body => {
  if (body.includes(DISPATCHED)) {
    const stopped = body.includes('Say the stopped word.')
    const [at, go] = stopped ? ['running-2', 'go-2'] : ['running', 'go']
    if (!answered(body))
      return [
        {
          id: 'c_wait',
          tool: 'Shell',
          arguments: JSON.stringify({
            command: 'execute',
            intent: 'wait for the test',
            params: {
              script: `: > ${at}; while [ ! -f ${go} ]; do sleep 0.1; done; echo released`,
            },
          }),
        },
      ]
    const word = stopped ? 'the stopped word is IBIS' : 'the word is EGRET'
    return body.includes('done Agents report') ? [] : [call('c_report', 'report', { text: word })]
  }
  const { messages } = JSON.parse(body) as { messages: readonly Message[] }
  const at = messages.findLastIndex(
    message => message.role === 'user' && /PLAN /u.test(textOf(message)),
  )
  const found = at < 0 ? null : /PLAN (.*) END/su.exec(textOf(messages[at]!))?.[1]
  if (found === null || found === undefined) return []
  if (messages.slice(at + 1).some(message => message.role === 'assistant')) return []
  const text =
    typeof messages[at]!.content === 'string' ? found : (JSON.parse(`"${found}"`) as string)
  return [
    {
      id: `call_${String(at)}`,
      tool: 'DRB',
      arguments: JSON.stringify({ command: 'do', params: JSON.parse(text) as unknown }),
    },
  ]
})
const NOT_KNOWN =
  'it is not known whether the call was made or how it ended. Do not do it under a new request: the same operation with the same request recalls that call and never sends it twice; history shows the call it led to'
const plan = (params: Record<string, unknown>) => `PLAN ${JSON.stringify(params)} END`
const inWorkspace = (tree: ReleaseTree, file: string) =>
  join(dirname(tree.storageRoot), 'workspace', file)

async function ran(tree: ReleaseTree, args: readonly string[]): Promise<string> {
  const done = await tree.cli(args)
  expect(done.status, `${args.join(' ')}: ${done.stdout}${done.stderr}`).toBe(0)
  return done.stdout
}

async function lastTextOf(tree: ReleaseTree, session: string, runs: number): Promise<string> {
  const entries = await pollUntil(
    `${String(runs)} runs of ${session} end`,
    () => historyOf(tree, session),
    seen => seen.filter(entry => entry.kind === 'run.terminal').length >= runs,
  )
  return toolResults(entries).at(-1) ?? ''
}
async function lastResultOf(tree: ReleaseTree, session: string, runs: number) {
  const text = await lastTextOf(tree, session, runs)
  return JSON.parse(text.slice(text.indexOf('\n') + 1)) as Record<string, unknown>
}

async function agentDrb(tree: ReleaseTree): Promise<string> {
  const services = tree.scope.get(drbKey) as DrbServices
  const { tenant, principal } = tree.registrar()
  const asker = { tenant: drbTenantOf(tenant)!, principal }
  const made = await services.manage.create(
    asker,
    { kind: 'person', principal: 'erin' },
    {
      title: 'poster',
      purpose: 'a test',
      scope: '',
      members: [
        {
          ref: { kind: 'dispatch.agent', identity: 'coding' },
          role: { name: 'coder', purpose: 'who writes the code' },
        },
      ],
      request: 'agent-member',
    },
  )
  if (made.kind !== 'done') throw new Error(JSON.stringify(made))
  return made.value.drb.id
}

describe('an agent definition as a member of a DRB, on the release tree', () => {
  it(
    'is ready when the tenant sees the definition, offers the three operations of Agents, follows the reports about it, and names no definition it cannot see',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
        const services = tree.scope.get(drbKey) as DrbServices
        const { tenant, principal } = tree.registrar()
        const asker = { tenant: drbTenantOf(tenant)!, principal }
        const made = await services.manage.create(
          asker,
          { kind: 'person', principal: 'erin' },
          {
            title: 'poster',
            purpose: 'a test',
            scope: '',
            members: [
              {
                ref: { kind: 'dispatch.agent', identity: 'coding' },
                role: { name: 'coder', purpose: 'who writes the code' },
              },
            ],
            request: 'agent-member',
          },
        )
        if (made.kind !== 'done') throw new Error(JSON.stringify(made))
        const shown = await services.manage.show(asker, made.value.drb.id)
        if (shown.kind !== 'done') throw new Error(JSON.stringify(shown))
        const [member] = shown.value.members ?? []
        expect({
          availability: member?.availability,
          operations:
            member === undefined || 'unsupported' in member.operations
              ? member?.operations
              : member.operations.map(each => [each.name, each.effect]),
          changes: member?.changes,
        }).toEqual({
          availability: { state: 'ready' },
          operations: [
            ['dispatch', 'external'],
            ['show', 'internal'],
            ['withdraw', 'internal'],
          ],
          changes: {
            state: 'observable',
            source: 'dispatch.reports',
            filter: { scope: { kind: 'subject', equals: 'coding' } },
            subscriptions: ['delivered', 'failed'].map(type => ({
              type,
              scope: { kind: 'subject', equals: 'coding' },
            })),
            standing: { state: 'watching' },
          },
        })

        const unseen = await services.manage.create(
          asker,
          { kind: 'person', principal: 'erin' },
          {
            title: 'nobody',
            purpose: 'a test',
            scope: '',
            members: [
              {
                ref: { kind: 'dispatch.agent', identity: 'no-such-definition' },
                role: { name: 'nobody', purpose: 'nobody' },
              },
            ],
            request: 'unseen-member',
          },
        )
        expect(unseen.kind === 'refused' ? unseen.refusal.code : unseen.kind).toBe(
          'member-not-found',
        )
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'hands a task to the definition as a delegate and waits for its report, which is the result of the call, while another session sees it run',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const options = { script, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const drb = await agentDrb(tree)
        const created = async () =>
          (
            JSON.parse(await ran(tree, ['create-session', '--definition', 'coding'])) as {
              body: { session: string }
            }
          ).body.session
        const a = await created()
        const task = { instruction: 'Say the code word.', expectation: 'One line.' }
        await ran(tree, [
          'send-input',
          '--session',
          a,
          '--text',
          plan({ drb, operation: 'coder.dispatch', input: task, request: 'task-1' }),
        ])
        const registry = await registryAs(tree, a)
        const [dispatch] = await pollUntil(
          'the dispatch of a',
          () => registry.made(),
          made => made.length === 1,
        )
        if (dispatch === undefined) throw new Error('no dispatch')
        await pollUntil(
          'the dispatched agent to be at work',
          async () => existsSync(inWorkspace(tree, 'running')),
          begun => begun,
        )
        expect((await historyOf(tree, a)).filter(entry => entry.kind === 'run.terminal')).toEqual(
          [],
        )

        const b = await created()
        await ran(tree, [
          'send-input',
          '--session',
          b,
          '--text',
          plan({ drb, operation: 'coder.show', input: { dispatch: dispatch.id } }),
        ])
        const seen = await lastResultOf(tree, b, 1)
        const view = {
          dispatch: dispatch.id,
          mode: 'delegate',
          agent: 'coding',
          session: dispatch.session,
          dispatcher: dispatch.dispatcher,
          delivery: null,
          expectation: 'One line.',
        }
        expect(seen).toEqual({
          call: expect.any(String) as unknown,
          recalled: false,
          result: { ...view, state: 'started' },
        })

        writeFileSync(inWorkspace(tree, 'go'), '')
        const handed = await lastResultOf(tree, a, 1)
        expect(handed).toEqual({
          call: expect.any(String) as unknown,
          recalled: false,
          result: {
            dispatch: dispatch.id,
            session: dispatch.session,
            state: 'reported',
            report: 'the word is EGRET',
            reportIs: 'what the dispatched agent handed back',
            expectation: 'One line.',
          },
        })
        expect(await registry.delivered(dispatch.id)).toMatchObject({
          state: 'reported',
          delivery: { kind: 'delivered', to: 'result' },
        })

        // The call of a is stopped while it waits: what the dispatch does then is what dispatch and Tool say.
        const stopped = { instruction: 'Say the stopped word.' }
        await ran(tree, [
          'send-input',
          '--session',
          a,
          '--text',
          plan({ drb, operation: 'coder.dispatch', input: stopped, request: 'task-2' }),
        ])
        const second = await pollUntil(
          'the second dispatch of a',
          () => registry.made(),
          made => made.length === 2,
        )
        const other = second.find(each => each.id !== dispatch.id)
        if (other === undefined) throw new Error('no second dispatch')
        await pollUntil(
          'the second dispatched agent to be at work',
          async () => existsSync(inWorkspace(tree, 'running-2')),
          begun => begun,
        )
        const running = toolCalls(tree.storageRoot)
          .filter(each => each.tool === 'DRB' && each.phase !== 'settled')
          .map(each => each.call)
        const waiting = toolCallReferences(tree.storageRoot, 'DRB').filter(reference =>
          running.includes(JSON.parse(reference)[2] as string),
        )
        expect(waiting).toHaveLength(1)
        await ran(tree, ['calls', 'stop', '--session', a, '--call', waiting[0]!])
        const cut = await lastTextOf(tree, a, 2)
        const shownAfter = await registry.shown(other.id)
        // The stopped call ends not known; stopping it withdraws nothing: the dispatch goes on.
        expect({ cut, state: shownAfter.state, delivery: shownAfter.delivery }).toEqual({
          cut: `${NOT_KNOWN}\nThe call was stopped before it finished; the text above is what it left.`,
          state: 'started',
          delivery: null,
        })
        writeFileSync(inWorkspace(tree, 'go-2'), '')
        const late = await registry.delivered(other.id)
        // Its wait was closed with the stopped call, so the report comes to a as an input.
        expect({ state: late.state, report: late.report, delivery: late.delivery }).toEqual({
          state: 'reported',
          report: { text: 'the stopped word is IBIS', origin: 'report' },
          delivery: { kind: 'delivered', to: 'input' },
        })
      })
      expect(exitCode).toBe(0)
    },
  )
})

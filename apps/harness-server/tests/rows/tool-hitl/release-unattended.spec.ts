// @module-tag slow
import { describe, expect, it } from 'vitest'
import { partInput, sessionNamed, systemPart } from '../../support/system-part.ts'
import { blockIn } from '../../support/reminder-blocks.ts'
import { setGate } from '../authorization/release-flow-support.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsThenText,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'

const NOTIFICATIONS = { kind: 'asset', category: 'tool', name: 'Notifications' } as const

const ASK = JSON.stringify({
  command: 'ask',
  params: {
    questions: [{ title: 'Which port?', options: [{ label: '8081' }, { label: '3000' }] }],
  },
})
const SEND = JSON.stringify({
  command: 'send',
  intent: 'tell the owner the build passed',
  params: { id: 'build-1', title: 'done', body: 'the build passed' },
})
const SUBSCRIBE = JSON.stringify({
  command: 'subscribe',
  params: {
    source: 'agent.posts',
    type: 'routine',
    level: 'weak',
    scope: { kind: 'subject', equals: 'build' },
    note: 'watch the build',
  },
})

type Declared = Readonly<{ name: string; description: string }>

/** The tools one model request declares, from the body the gateway received. */
function declared(body: string): readonly Declared[] {
  const tools = (JSON.parse(body) as { tools?: readonly Record<string, unknown>[] }).tools ?? []
  return tools.map(tool => {
    const fn = (tool['function'] ?? tool) as { name?: unknown; description?: unknown }
    return { name: String(fn.name), description: String(fn.description) }
  })
}

const closedIn = (body: string | undefined): unknown => blockIn(body, 'session.modes')['closed']

const menuOf = (tools: readonly Declared[], name: string) =>
  tools.find(tool => tool.name === name)?.description

/** A session with nobody at its other end, created and started as a part of another domain does it. */
async function startUnattended(tree: ReleaseTree, name: string): Promise<string> {
  const part = systemPart(tree)
  const session = sessionNamed(name)
  const created = await part.create(session, { attendance: 'unattended', initial: null })
  if (!('ok' in created)) throw new Error(JSON.stringify(created))
  expect(created.ok.state.attendance).toBe('unattended')
  expect(await part.accept(session, partInput(`${name}-start`, 'start'))).toHaveProperty('ok')
  return session
}

const ended = (tree: ReleaseTree, session: string) =>
  pollUntil(
    'the Run to end',
    () => historyOf(tree, session),
    seen => seen.some(entry => entry.kind === 'run.terminal'),
  )

describe('the commands a session is given do not follow the conditions they declare; a call does (TL-62)', () => {
  it(
    'an attended auto-drive session is given Ask though nobody answers there, and the send of Notifications',
    { timeout: 240_000 },
    async () => {
      const bodies: string[] = []
      const script = toolCallsThenText(body => (bodies.push(body), []))
      await onReleaseTree(
        { script, permission: 'bypass-permissions', collaboration: 'auto-drive' },
        async tree => {
          await tree.startSession('start')
          const [first] = await pollUntil(
            'the first model request',
            async () => bodies,
            seen => seen.length > 0,
          )
          const tools = declared(first ?? '{}')
          expect(tools.map(tool => tool.name)).toContain('Ask')
          expect(menuOf(tools, 'Notifications')).toMatch(/^send \{/mu)
          expect(tools.map(tool => tool.name)).toContain('Shell')
        },
      )
    },
  )

  it(
    'an unattended session is given Ask and the send of Notifications too, and reads why not when it calls them',
    { timeout: 240_000 },
    async () => {
      const bodies: string[] = []
      const script = toolCallsThenText(body => {
        bodies.push(body)
        return [
          { id: 'call_ask', tool: 'Ask', arguments: ASK },
          { id: 'call_send', tool: 'Notifications', arguments: SEND },
        ]
      })
      await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
        const session = await startUnattended(tree, 'unattended')
        const history = await ended(tree, session)
        const tools = declared(bodies[0] ?? '{}')
        expect(tools.map(tool => tool.name)).toContain('Ask')
        const menu = menuOf(tools, 'Notifications')
        expect(menu).toMatch(/^inbox \{/mu)
        expect(menu).toMatch(/^send \{/mu)
        expect(toolResults(history)).toEqual([
          'Ask: the command "ask" is not available here: no person can be asked for an answer in this session now. Continue without it, or stop and report what you need.',
          'Notifications: the command "send" is not available here: no person attends this session. Continue without it, or stop and report what you need.',
        ])
        expect(await tree.cards({ states: ['pending', 'decided', 'invalidated'] })).toEqual([])
      })
    },
  )

  it(
    'an attended session and an unattended one are given the same tools, byte for byte',
    { timeout: 240_000 },
    async () => {
      const bodies: string[] = []
      const script = toolCallsThenText(body => (bodies.push(body), []))
      const toolsOf = (body: string | undefined): string =>
        JSON.stringify((JSON.parse(body ?? '{}') as { tools?: unknown }).tools)
      await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
        await tree.startSession('start')
        const [attended] = await pollUntil(
          'the first model request',
          async () => bodies,
          seen => seen.length > 0,
        )
        const before = bodies.length
        await ended(tree, await startUnattended(tree, 'alike'))
        const unattended = bodies[before]
        expect(declared(unattended ?? '{}').length).toBeGreaterThan(5)
        expect(toolsOf(unattended)).toBe(toolsOf(attended))
      })
    },
  )

  it(
    'the first reminder of a session tells the model the commands it cannot use there, and why: each session its own',
    { timeout: 240_000 },
    async () => {
      const bodies: string[] = []
      const script = toolCallsThenText(body => (bodies.push(body), []))
      await onReleaseTree({ script, permission: 'bypass-permissions' }, async tree => {
        await tree.startSession('start')
        const [attended] = await pollUntil(
          'the first model request',
          async () => bodies,
          seen => seen.length > 0,
        )
        const before = bodies.length
        await ended(tree, await startUnattended(tree, 'told'))
        expect(closedIn(attended)).toEqual([
          {
            tool: 'Agents',
            command: 'report',
            reason: 'this session was not dispatched by another agent',
          },
        ])
        expect(closedIn(bodies[before])).toEqual([
          {
            tool: 'Ask',
            command: 'ask',
            reason: 'no person can be asked for an answer in this session now',
          },
          {
            tool: 'Ask',
            command: 'form',
            reason: 'no person can be asked for an answer in this session now',
          },
          { tool: 'Notifications', command: 'send', reason: 'no person attends this session' },
          {
            tool: 'Agents',
            command: 'report',
            reason: 'this session was not dispatched by another agent',
          },
          {
            tool: 'Goal',
            command: 'propose',
            reason: 'no person attends this session to confirm a goal',
          },
          {
            tool: 'Browser',
            command: 'handoff',
            reason: 'no person can be asked for an answer in this session now',
          },
        ])
        // What the goal domain answers comes in the block of its own: neither session examines for a goal.
        const notExamining = 'this session does not examine for a goal'
        for (const body of [attended, bodies[before]])
          expect(blockIn(body, 'goal.examining')).toEqual({
            examining: false,
            closed: [
              { tool: 'Goal', command: 'brief', reason: notExamining },
              { tool: 'Goal', command: 'submit', reason: notExamining },
            ],
          })
      })
    },
  )

  it(
    'an unattended session refuses an action a person would have to decide, and says nobody can approve',
    { timeout: 240_000 },
    async () => {
      const script = toolCallsThenText(() => [
        { id: 'call_subscribe', tool: 'Notifications', arguments: SUBSCRIBE },
      ])
      await onReleaseTree({ script, permission: 'auto_permission' }, async tree => {
        await setGate(tree, NOTIFICATIONS, 'subscribe', 'ask', 'subscribe-asks')
        const session = await startUnattended(tree, 'nobody')
        const results = toolResults(await ended(tree, session)).join('\n')
        expect(results).toContain('no person can be asked here')
        expect(results).not.toContain('done Notifications subscribe')
        expect(await tree.cards({ states: ['pending', 'decided', 'invalidated'] })).toEqual([])
      })
    },
  )
})

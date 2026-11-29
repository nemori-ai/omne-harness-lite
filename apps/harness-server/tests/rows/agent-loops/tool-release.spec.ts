// @module-tag slow
// Starts the release tree: an agent writes a loop, publishes it and selects it with the Loops tool; the next run is the loop's.
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import {
  askerIn,
  extensions,
  files,
  plannedModel,
  type PlannedCall,
} from '../../support/planned-calls.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { onReleaseTree, textsOf, toolCallsByRequest } from '../../support/release-tree.ts'
import type { GatewayScript } from '../../fixtures/model-gateway.ts'
import { settled } from '../dispatch/release-support.ts'

const LOOP = `---
name: terse
summary: Answers every run with one fixed line and asks no model.
---
`
const SCRIPT = "await take()\nreturn finish('the terse loop took it')\n"

// Loops is not resident in the coding definition: the agent reaches it through Tools.
const loops = (command: string, params: Record<string, unknown> = {}): PlannedCall => ({
  tool: 'Tools',
  command: 'execute',
  params: { name: 'Loops', command, arguments: params },
})
const write = (path: string, text: string) =>
  files('write', { path, text, mode: 'create', parents: true })

type Message = Readonly<{
  role: string
  content: unknown
  tool_call_id?: string
  tool_calls?: readonly Readonly<{ id: string; function: Readonly<{ arguments: string }> }>[]
}>
const recovers = (message: Message) =>
  message.tool_calls?.every(call => call.function.arguments.includes('"read_result"')) === true

/** The recovery call a forward not yet ended names (pending, or its association not yet confirmed), as Tools tells the model to copy it. */
function recoveryOf(message: Message | undefined): unknown {
  if (message?.role !== 'tool' || typeof message.content !== 'string') return undefined
  try {
    const answer = JSON.parse(message.content) as { next?: unknown }
    return typeof answer.next === 'object' && answer.next !== null ? answer.next : undefined
  } catch {
    return undefined
  }
}

// The planned model, which also does what Tools asks of a forward still pending: it reads the result
// with the recovery call before the next step, and those reads are not steps of the plan.
const following: GatewayScript = request => {
  const body = JSON.parse(request.body) as { messages: readonly Message[] }
  const next = recoveryOf(body.messages.at(-1))
  if (next !== undefined) {
    const id = `recover_${String(body.messages.length)}`
    return toolCallsByRequest(() => [{ id, tool: 'Tools', arguments: JSON.stringify(next) }])(
      request,
    )
  }
  const reads = new Set(
    body.messages
      .filter(recovers)
      .flatMap(message => message.tool_calls?.map(call => call.id) ?? []),
  )
  const messages = body.messages.filter(
    message =>
      !recovers(message) &&
      !(message.tool_call_id !== undefined && reads.has(message.tool_call_id)),
  )
  return plannedModel({ ...request, body: JSON.stringify({ ...body, messages }) })
}

describe('the Loops tool on the release tree', () => {
  it(
    'an agent writes a loop and selects it: this run keeps its loop, the next run is the new one; a name it does not hold is refused',
    { tags: ['slow'], timeout: 420_000 },
    async () => {
      const options = { script: following, permission: 'bypass-permissions' }
      const exitCode = await onReleaseTree(options, async tree => {
        const created = await tree.cli(['create-session', '--definition', 'coding'])
        expect(created.status, created.stderr).toBe(0)
        const session = String(
          (JSON.parse(created.stdout) as { body: { session: string } }).body.session,
        )
        const said = await askerIn(tree)(
          session,
          [write('loops/terse/LOOP.md', LOOP)],
          [write('loops/terse/loop.ts', SCRIPT)],
          [
            extensions('publish', {
              id: 'op-loop-terse',
              category: 'LoopDefinition',
              name: 'terse',
              dir: 'loops/terse',
            }),
          ],
          [loops('list')],
          [loops('use', { name: 'nope' })],
          [loops('use', { name: 'terse' })],
          [loops('current')],
        )
        expect(said).toContain('done OmneExtensions publish')
        expect(said).toContain(
          'done Loops list loops=1\n[{"name":"terse","summary":"Answers every run with one fixed line and asks no model."',
        )
        expect(said).toContain('refused reason=no loop definition named nope for this user')
        expect(said).toContain('done Loops use loop=terse changed=true')
        expect(said).toContain('done Loops current loop=terse')

        // The selection is the session's, as a person's would be.
        const target = { tenant: tenantOf(savedTenant(tree.home)), session }
        expect(await tree.clients.session['read-loop-selection'](target)).toMatchObject({
          outcome: 'succeeded',
          body: { loop: 'terse' },
        })
        // The run that selected it went on with the loop it started with: the model spoke last.
        const first = await settled(tree, session)
        const firstReply = first.entries.filter(entry => entry.kind === 'message.assistant').at(-1)
        expect(textsOf(firstReply?.payload)).not.toContain('the terse loop took it')

        const sent = await tree.cli(['send-input', '--session', session, '--text', 'hello'])
        expect(sent.status, sent.stderr).toBe(0)
        const next = await settled(tree, session, 2)
        const ends = next.entries.filter(entry => entry.kind === 'run.terminal')
        expect(JSON.stringify(ends.at(-1)?.payload)).toContain('"completed"')
        const reply = next.entries.filter(entry => entry.kind === 'message.assistant').at(-1)
        expect(textsOf(reply?.payload)).toEqual(['the terse loop took it'])
      })
      expect(exitCode).toBe(0)
    },
  )
})

// @module-tag slow
// Starts the release tree; the agent makes, shows, leaves and releases a DRB with the DRB tool.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { DrbServices, ResourceKind } from '@omne-harness/drb-contract'
import { drbKey, putResourceKind } from '@omne-harness/drb-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { pendingCard } from '../authorization/release-flow-support.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'

type Call = Readonly<{ tool: string; command: string; params: Record<string, unknown> }>
type Message = Readonly<{ role: string; content: unknown; tool_calls?: readonly unknown[] }>
type Reply = { outcome: string; body: Record<string, unknown> }

const plan = (...steps: readonly (readonly Call[])[]) => `PLAN ${JSON.stringify(steps)} END`
const textOf = (message: Message): string =>
  typeof message.content === 'string' ? message.content : JSON.stringify(message.content)

// The model makes the calls of the step it is at: one step for each of its earlier turns with calls.
const planned = toolCallsByRequest(body => {
  const { messages } = JSON.parse(body) as { messages: readonly Message[] }
  const at = messages.findLastIndex(
    message => message.role === 'user' && /PLAN /u.test(textOf(message)),
  )
  const found = at < 0 ? null : /PLAN (.*) END/su.exec(textOf(messages[at]!))?.[1]
  if (found === null || found === undefined) return []
  const text =
    typeof messages[at]!.content === 'string' ? found : (JSON.parse(`"${found}"`) as string)
  const steps = JSON.parse(text) as readonly (readonly Call[])[]
  const done = messages
    .slice(at + 1)
    .filter(message => message.role === 'assistant' && (message.tool_calls?.length ?? 0) > 0).length
  return (steps[done] ?? []).map((call, index) => ({
    id: `call_${String(at)}_${String(done)}_${String(index)}`,
    tool: call.tool,
    arguments: JSON.stringify({ command: call.command, intent: 'test call', params: call.params }),
  }))
})

/** A kind for this test only: a member is a directory on this machine, and gives it as its root. */
const directoryKind: ResourceKind = {
  title: 'Test directory',
  resolve: async ref => ({ state: 'found', title: ref.identity, describe: 'a directory' }),
  availability: async () => ({ state: 'ready' }),
  operations: async () => ({ state: 'unsupported', reason: 'files are worked with Files' }),
  changes: async () => ({ state: 'unsupported', reason: 'not in this test' }),
  contributes: async ref => ({
    roots: [{ directory: ref.identity, scope: { read: [ref.identity], write: [ref.identity] } }],
    layer: [],
  }),
  settle: async () => ({ state: 'done' }),
}
const KIND = 'test.directory'

async function ok(tree: ReleaseTree, args: readonly string[]): Promise<Reply> {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as Reply
}

const drbCall = (command: string, params: Record<string, unknown>): Call => ({
  tool: 'DRB',
  command,
  params,
})
const options = {
  script: planned,
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder'],
}
const reminders = (entries: Awaited<ReturnType<typeof historyOf>>) =>
  entries
    .filter(entry => entry.kind === 'message.system_reminder')
    .map(entry => JSON.stringify(entry.payload))
    .filter(text => text.includes('session.working-directory'))
const inEntry = (text: string) => JSON.stringify(text).slice(1, -1)

describe('an agent works with a DRB through the DRB tool', () => {
  it(
    'makes one and uses it, shows the one it uses, leaves it, and asks a person before releasing it',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-tool-')))
      const exitCode = await onReleaseTree(options, async tree => {
        putResourceKind(tree.scope, KIND, directoryKind)
        const services = tree.scope.get(drbKey) as DrbServices
        const { tenant, principal } = tree.registrar()
        const asker = { tenant: drbTenantOf(tenant)!, principal }
        const created = await ok(tree, ['create-session', '--definition', 'coding'])
        const session = String(created.body['session'])
        let runs = 0
        const step = async (...calls: readonly Call[]) => {
          await ok(tree, ['send-input', '--session', session, '--text', plan(calls)])
          runs += 1
          const entries = await pollUntil(
            `${String(runs)} runs end`,
            () => historyOf(tree, session),
            seen => seen.filter(entry => entry.kind === 'run.terminal').length >= runs,
          )
          return { entries, answers: toolResults(entries).join('\n') }
        }

        const made = await step(
          drbCall('create', {
            title: 'poster',
            purpose: 'a poster for the spring event',
            scope: '',
            members: [
              {
                ref: { kind: KIND, identity: directory },
                role: { name: 'drafts', purpose: 'drafts' },
              },
            ],
            request: 'make-poster',
            use: true,
          }),
        )
        expect(made.answers).toContain('done DRB create')
        const listed = await services.manage.list(asker, { state: 'open', text: '', limit: 10 })
        if (listed.kind !== 'done') throw new Error(JSON.stringify(listed))
        const id = listed.value[0]!.id
        const selected = await ok(tree, ['read-resource-selection', '--session', session])
        expect(selected.body['resource']).toEqual({ kind: 'drb', drb: id })

        const shown = await step(drbCall('show', {}))
        expect(shown.answers).toContain(`"drb":"${id}"`)
        const told = reminders(shown.entries)
        expect(told.at(-1)).toContain(inEntry(`"state":"drb"`))

        const left = await step(drbCall('leave', {}))
        expect(left.answers).toContain(`"left":"${id}"`)
        const none = await ok(tree, ['read-resource-selection', '--session', session])
        expect(none.body['resource']).toBeNull()

        const impact = await services.close.impact(asker, id, 'release')
        if (impact.kind !== 'done') throw new Error(JSON.stringify(impact))
        const releasing = [drbCall('release', { drb: id, basis: impact.value.basis })]
        await ok(tree, ['send-input', '--session', session, '--text', plan(releasing)])
        const card = JSON.stringify(await pendingCard(tree, session, 'DRB release'))
        for (const label of ['释放 DRB', '受影响的会话', '订阅者', '没收场的操作', '依据'])
          expect(card).toContain(label)
      })
      expect(exitCode).toBe(0)
    },
  )
})

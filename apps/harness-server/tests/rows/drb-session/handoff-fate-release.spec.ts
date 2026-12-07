// @module-tag slow
// Starts the release tree: a session hands a DRB over to a busy one, and where the handoff went is read from that session.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  bindDirectoryPath,
  type DrbServices,
  type HandoffFate,
  type ResourceKind,
} from '@omne-harness/drb-contract'
import { drbKey, putResourceKind } from '@omne-harness/drb-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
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

const KIND = 'test.directory'
/** A kind for this test only: a member is a directory on this machine with one operation, write, whose gate asks. */
const directoryKind: ResourceKind = {
  title: 'Test directory',
  reference: 'a directory on this machine by its absolute path',
  resolve: async ref => ({ state: 'found', title: ref.identity, describe: 'a directory' }),
  availability: async () => ({ state: 'ready' }),
  operations: async ref => ({
    state: 'supported',
    value: [
      {
        name: 'write',
        summary: 'write a new file in this directory',
        parameters: { type: 'object' },
        target: { tool: 'Files', command: 'write' },
        effect: 'internal',
        bind(input) {
          const { path, text } = input as { path: string; text: string }
          const bound = bindDirectoryPath(ref.identity, path)
          return bound.ok
            ? { ok: true, arguments: { path: bound.path, text, mode: 'create' } }
            : { ok: false, reason: bound.reason }
        },
      },
    ],
  }),
  changes: async () => ({ state: 'unsupported', reason: 'not in this test' }),
  contributes: async ref => ({
    roots: [{ directory: ref.identity, scope: { read: [ref.identity], write: [ref.identity] } }],
    layer: [],
  }),
  settle: async () => ({ state: 'done' }),
}

const drbCall = (command: string, params: Record<string, unknown>): Call => ({
  tool: 'DRB',
  command,
  params,
})

async function ok(tree: ReleaseTree, args: readonly string[]): Promise<Reply> {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as Reply
}

const runsOf = (entries: readonly { kind: string }[]) =>
  entries.filter(entry => entry.kind === 'run.terminal').length

/** One step of a session: one input whose run ends; it answers the tool results of that run alone. */
const stepOf =
  (tree: ReleaseTree, session: string) =>
  async (...calls: readonly Call[]) => {
    const before = await historyOf(tree, session)
    await ok(tree, ['send-input', '--session', session, '--text', plan(calls)])
    const entries = await pollUntil(
      `${String(runsOf(before) + 1)} runs of ${session} end`,
      () => historyOf(tree, session),
      seen => runsOf(seen) > runsOf(before),
    )
    return toolResults(entries).slice(toolResults(before).length).join('\n')
  }

async function sessionOf(tree: ReleaseTree) {
  const created = await ok(tree, ['create-session', '--definition', 'coding'])
  const session = String(created.body['session'])
  return { session, step: stepOf(tree, session) }
}

const options = { script: planned, permission: 'auto_permission' }

describe('S-DRB18: where a handoff went is read from the session it was handed to (DRB-20)', () => {
  it(
    'waits while that session is held by its own work, and ends with the run that took it',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-fate-')))
      const exitCode = await onReleaseTree(options, async tree => {
        putResourceKind(tree.scope, KIND, directoryKind)
        const services = tree.scope.get(drbKey) as DrbServices
        const { tenant, principal } = tree.registrar()
        const asker = { tenant: drbTenantOf(tenant)!, principal }
        const a = await sessionOf(tree)
        const made = await a.step(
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
        expect(made).toContain('done DRB create')
        const listed = await services.manage.list(asker, { state: 'open', text: '', limit: 10 })
        if (listed.kind !== 'done') throw new Error(JSON.stringify(listed))
        const id = listed.value[0]!.id

        /** A session that uses the DRB and is held by a card of its own work: nothing it is sent is taken meanwhile. */
        const held = async (file: string) => {
          const { session, step } = await sessionOf(tree)
          expect(await step(drbCall('use', { drb: id }))).toContain('done DRB use')
          const write = {
            operation: 'drafts.write',
            input: { path: file, text: 'x' },
            request: file,
          }
          await ok(tree, [
            'send-input',
            '--session',
            session,
            '--text',
            plan([drbCall('do', write)]),
          ])
          return { session, card: await pendingCard(tree, session, `Files write of ${file}`) }
        }
        const fates = async (): Promise<Readonly<Record<string, HandoffFate | null>>> => {
          const read = await services.manage.history(asker, id, 0, 50, ['handoff'])
          if (read.kind !== 'done') throw new Error(JSON.stringify(read))
          return Object.fromEntries(
            read.value.map(each => [
              each.what.kind === 'handoff' ? each.what.input : '',
              each.fate,
            ]),
          )
        }
        const hand = (to: string, request: string) =>
          a.step(drbCall('handoff', { to, message: 'take the poster over', request }))

        const b = await held('b.md')
        expect(await hand(b.session, 'h1')).toContain('done DRB handoff')
        const waiting = { kind: 'waiting', returnedFrom: null }
        expect(await fates()).toEqual({ h1: waiting })
        const shown = await a.step(drbCall('show', {}), drbCall('history', { kinds: ['handoff'] }))
        expect(shown.split('"fate":{"kind":"waiting","returnedFrom":null}').length - 1).toBe(3)

        await answerCard(tree, b.card, ['--option', 'allow-once'], 'allow-b-write')
        const ended = await pollUntil(
          'the handoff to B ends',
          fates,
          seen => seen['h1']?.kind === 'ended',
        )
        const h1 = ended['h1']
        if (h1?.kind !== 'ended') throw new Error(JSON.stringify(ended))
        const runs = (await historyOf(tree, b.session))
          .filter(entry => entry.kind === 'run.terminal')
          .map(entry => JSON.stringify(entry))
        expect([h1.outcome, runs.some(text => text.includes(h1.run))]).toEqual(['completed', true])
      })
      expect(exitCode).toBe(0)
    },
  )
})

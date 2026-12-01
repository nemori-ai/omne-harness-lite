// @module-tag slow
// Starts the release tree, selects a DRB for a session, and checks where its file tools work.
import { existsSync, mkdirSync, mkdtempSync, readFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { describe, expect, it } from 'vitest'
import type { DrbServices, ResourceKind, ResourceRef } from '@omne-harness/drb-contract'
import { drbKey, putResourceKind } from '@omne-harness/drb-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'

type Call = Readonly<{ tool: 'Files'; command: string; params: Record<string, unknown> }>
type Message = Readonly<{ role: string; content: unknown; tool_calls?: readonly unknown[] }>
type Reply = { outcome: string; body: Record<string, unknown> }

const write = (path: string, text = 'written'): Call => ({
  tool: 'Files',
  command: 'write',
  params: { path, text, mode: 'create' },
})
const readFile = (path: string): Call => ({ tool: 'Files', command: 'read', params: { path } })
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
  reference: 'a test resource by its identity',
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

/** DRB as the registrar of the tree asks it, in the server's own process. */
function drbOf(tree: ReleaseTree) {
  const services = tree.scope.get(drbKey) as DrbServices
  const { tenant, principal } = tree.registrar()
  const asker = { tenant: drbTenantOf(tenant)!, principal }
  // An actor names its principal in text; the principal object only asks.
  const person = { kind: 'person', principal: 'registrar' } as const
  const done = <T>(outcome: Awaited<ReturnType<DrbServices['manage']['show']>> | unknown): T => {
    const answer = outcome as { kind: string; value: T }
    if (answer.kind !== 'done') throw new Error(`DRB answered ${JSON.stringify(outcome)}`)
    return answer.value
  }
  return {
    async create(directories: readonly string[]) {
      const ref = (identity: string): ResourceRef => ({ kind: KIND, identity })
      const made = await services.manage.create(asker, person, {
        title: 'two directories',
        purpose: 'a test',
        scope: '',
        members: directories.map((directory, index) => ({
          ref: ref(directory),
          role: { name: `dir${String(index)}`, purpose: 'a directory to work in' },
        })),
        request: 'two directories',
      })
      return done<{ drb: { id: string } }>(made).drb.id
    },
    async moveLastFirst(id: string) {
      const shown = done<{ drb: { definition: { revision: number; members: { id: string }[] } } }>(
        await services.manage.show(asker, id as never),
      )
      const { revision, members } = shown.drb.definition
      const last = members.at(-1)!.id
      done(
        await services.manage.adjust(asker, person, id as never, revision, {
          move: [{ id: last as never, to: 0 }],
        }),
      )
    },
    async release(id: string) {
      const impact = done<{ basis: string }>(
        await services.close.impact(asker, id as never, 'release'),
      )
      done(await services.close.release(asker, person, id as never, impact.basis))
    },
  }
}

const reminders = (entries: Awaited<ReturnType<typeof historyOf>>) =>
  entries
    .filter(entry => entry.kind === 'message.system_reminder')
    .map(entry => JSON.stringify(entry.payload))
    .filter(text => text.includes('session.working-directory'))
/** A piece of a value as it stands inside the JSON of a history entry. */
const inEntry = (text: string) => JSON.stringify(text).slice(1, -1)
const read = (path: string) => readFileSync(path, 'utf8').trim()

const options = {
  script: planned,
  permission: 'bypass-permissions',
  extraHistoryKinds: ['message.system_reminder'],
}

function directories() {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'drb-directory-')))
  return ['first', 'second', 'outside'].map(name => {
    mkdirSync(join(base, name))
    return join(base, name)
  }) as [string, string, string]
}

/** A session of the coding definition that selected a new DRB of the two directories, and its steps. */
async function inDrb(tree: ReleaseTree, first: string, second: string) {
  putResourceKind(tree.scope, KIND, directoryKind)
  const drb = drbOf(tree)
  const id = await drb.create([first, second])
  const created = await ok(tree, ['create-session', '--definition', 'coding'])
  const session = String(created.body['session'])
  await ok(tree, ['select-resource', '--session', session, '--drb', id])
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
  return { drb, id, session, step }
}

const fresh = (seen: readonly string[], now: readonly string[]) =>
  now.slice(seen.length).map(text => text.split('<previous>')[0]!)

describe('a session that selected a DRB works in the roots its members give', () => {
  it(
    'is told the roots in member order, follows a new order, is told the DRB cannot be used once released, and works in the default again with none',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const [first, second] = directories()
      const exitCode = await onReleaseTree(options, async tree => {
        const { drb, id, session, step } = await inDrb(tree, first, second)
        const selection = await ok(tree, ['read-resource-selection', '--session', session])
        expect(selection.body).toEqual({
          resource: { kind: 'drb', drb: id },
          state: 'drb',
          directory: first,
          roots: [
            { member: 'm1', directory: first },
            { member: 'm2', directory: second },
          ],
          reason: null,
          revision: expect.any(String),
        })

        const one = reminders((await step()).entries)
        expect(one).toHaveLength(1)
        expect(one[0]).toContain(inEntry(`"state":"drb"`))
        expect(one[0]).toContain(inEntry(`"drb":"${id}"`))
        expect(one[0]).toContain(inEntry(`"directory":${JSON.stringify(first)}`))
        const both = `[${JSON.stringify(first)},${JSON.stringify(second)}]`
        expect(one[0]).toContain(inEntry(`"files":{"read":${both},"write":${both}}`))

        await drb.moveLastFirst(id)
        const moved = fresh(one, reminders((await step()).entries))
        expect(moved).toHaveLength(1)
        expect(moved[0]).toContain(inEntry(`"directory":${JSON.stringify(second)}`))
        const after = await ok(tree, ['read-resource-selection', '--session', session])
        expect(after.body['directory']).toBe(second)

        await drb.release(id)
        const gone = await step(write('gone.txt'))
        expect(gone.answers).toContain('the DRB selected for this session cannot be used now')
        const fallback = join(dirname(tree.storageRoot), 'workspace')
        for (const directory of [first, second, fallback])
          expect(existsSync(join(directory, 'gone.txt'))).toBe(false)
        const unusable = fresh([...one, ...moved], reminders(gone.entries))
        expect(unusable).toHaveLength(1)
        expect(unusable[0]).toContain(inEntry(`"state":"unusable"`))
        expect(unusable[0]).toContain(inEntry(`"drb":"${id}"`))

        await ok(tree, ['select-resource', '--session', session, '--none'])
        await step(write('back.txt', 'by default'))
        expect(read(join(fallback, 'back.txt'))).toBe('by default')
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'reads and writes with Files in each root and is refused outside them',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const [first, second, outside] = directories()
      const exitCode = await onReleaseTree(options, async tree => {
        const { step } = await inDrb(tree, first, second)
        const one = await step(
          write(join(first, 'a.txt'), 'in the first'),
          write(join(second, 'b.txt'), 'in the second'),
          write('relative.txt', 'in the directory'),
          write(join(outside, 'x.txt')),
        )
        expect(read(join(first, 'a.txt'))).toBe('in the first')
        expect(read(join(second, 'b.txt'))).toBe('in the second')
        expect(read(join(first, 'relative.txt'))).toBe('in the directory')
        expect(existsSync(join(outside, 'x.txt'))).toBe(false)
        const x = JSON.stringify(join(outside, 'x.txt'))
        expect(one.answers).toContain(`reason=outsideScope path=${x} effect=write`)
        const two = await step(readFile(join(first, 'a.txt')), readFile(join(second, 'b.txt')))
        expect(two.answers).toContain('in the first')
        expect(two.answers).toContain('in the second')
      })
      expect(exitCode).toBe(0)
    },
  )
})

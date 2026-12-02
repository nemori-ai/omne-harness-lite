// @module-tag slow
// Starts the release tree; the agent makes, shows, leaves and releases a DRB with the DRB tool.
import {
  existsSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
  writeFileSync,
} from 'node:fs'
import { request } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { bindDirectoryPath, type DrbServices, type ResourceKind } from '@omne-harness/drb-contract'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import { notificationInboxKey } from '@omne-harness/notification-cordis-contract/cordis'
import { drbKey, putResourceKind } from '@omne-harness/drb-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { savedLoginProof, savedTenant } from '../../r9/support.ts'
import { answerCard, pendingCard } from '../authorization/release-flow-support.ts'
import { faceOf } from '../../governance/tenant-settings-support.ts'
import { loginAccess } from '../../model/public-stream-support.ts'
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
      {
        name: 'replace',
        summary: 'replace a file in this directory at the version read before',
        parameters: { type: 'object' },
        target: { tool: 'Files', command: 'write' },
        effect: 'internal',
        bind(input) {
          const { path, ...rest } = input as {
            path: string
            text: string
            expected_version: string
          }
          const bound = bindDirectoryPath(ref.identity, path)
          return bound.ok
            ? { ok: true, arguments: { path: bound.path, ...rest, mode: 'replace' } }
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

/** A session of the coding definition that made and selected a DRB of one directory, and its steps. */
async function inOwnDrb(
  tree: ReleaseTree,
  directory: string,
  ref: Record<string, unknown> = { kind: KIND, identity: directory },
) {
  putResourceKind(tree.scope, KIND, directoryKind)
  const created = await ok(tree, ['create-session', '--definition', 'coding'])
  const session = String(created.body['session'])
  let runs = 0
  const send = (calls: readonly Call[]) =>
    ok(tree, ['send-input', '--session', session, '--text', plan(calls)])
  const step = async (...calls: readonly Call[]) => {
    await send(calls)
    runs += 1
    const entries = await pollUntil(
      `${String(runs)} runs end`,
      () => historyOf(tree, session),
      seen => seen.filter(entry => entry.kind === 'run.terminal').length >= runs,
    )
    return { entries, answers: toolResults(entries).join('\n') }
  }
  await step(
    drbCall('create', {
      title: 'drafts',
      purpose: 'drafts of a poster',
      scope: '',
      members: [{ ref, role: { name: 'drafts', purpose: 'drafts' } }],
      request: 'make-drafts',
      use: true,
    }),
  )
  return { session, step, send, ran: () => runs, count: () => (runs += 1) }
}

const writing = (path: string, request: string) =>
  drbCall('do', { operation: 'drafts.write', input: { path, text: 'first draft' }, request })

describe('an agent does an operation of a member through the DRB tool', () => {
  it(
    'writes into the member, records the call, refuses a path outside it, and recalls a request instead of writing again',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-do-')))
      const exitCode = await onReleaseTree(options, async tree => {
        const { step } = await inOwnDrb(tree, directory)
        const done = await step(writing('a.md', 'w1'))
        expect(done.answers).toContain('done DRB do')
        const file = join(directory, 'a.md')
        expect(readFileSync(file, 'utf8')).toBe('first draft')
        const written = statSync(file).mtimeMs

        const history = await step(drbCall('history', {}))
        expect(history.answers).toMatch(/"kind":"call","of":\d+,"call":"[^"]+"/)

        const outside = await step(writing('../outside.md', 'w2'))
        expect(outside.answers).toContain('refused out-of-scope')
        expect(existsSync(join(directory, '..', 'outside.md'))).toBe(false)
        expect(readdirSync(directory)).toEqual(['a.md'])

        const again = await step(writing('a.md', 'w1'))
        expect(again.answers).toContain('"recalled":true')
        expect(statSync(file).mtimeMs).toBe(written)
        expect(readdirSync(directory)).toEqual(['a.md'])
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'asks with the card of the target tool when its gate asks, and does it once the person allows',
    { tags: ['slow'], timeout: 180_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-do-ask-')))
      const asking = { ...options, permission: 'auto_permission' }
      const exitCode = await onReleaseTree(asking, async tree => {
        const { session, send, count } = await inOwnDrb(tree, directory)
        await send([writing('b.md', 'w3')])
        const runs = count()
        const card = await pendingCard(tree, session, 'Files write')
        expect(JSON.stringify(card.question)).toContain(
          '"target":{"tool":"Files","command":"write"',
        )
        await answerCard(tree, card, ['--option', 'allow-once'], 'allow-files-write')
        const entries = await pollUntil(
          'the run of the operation to end',
          () => historyOf(tree, session),
          seen => seen.filter(entry => entry.kind === 'run.terminal').length >= runs,
        )
        expect(toolResults(entries).join('\n')).toContain('done DRB do')
        expect(readFileSync(join(directory, 'b.md'), 'utf8')).toBe('first draft')
      })
      expect(exitCode).toBe(0)
    },
  )
})

describe('an operation the target refuses through the DRB tool', () => {
  it(
    'answers what the target said when it refuses a stale version, changes nothing, and replaces at the version read',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-do-stale-')))
      const exitCode = await onReleaseTree(options, async tree => {
        const { step } = await inOwnDrb(tree, directory)
        await step(writing('a.md', 'w1'))
        const file = join(directory, 'a.md')
        const replacing = (expected: string, request: string) =>
          drbCall('do', {
            operation: 'drafts.replace',
            input: { path: 'a.md', text: 'by the agent', expected_version: expected },
            request,
          })
        const stale = await step(replacing('stale-version', 'r1'))
        const answer =
          toolResults(stale.entries).at(-1) ??
          ''
            .split('\n')
            .filter(line => line.includes('DRB do'))
            .join('\n')
        expect(answer).toContain('done DRB do')
        expect(answer).toMatch(/"result":\{"text":"rejected [^}]*reason=conflict"\}/u)
        expect(readFileSync(file, 'utf8')).toBe('first draft')
        const history = await step(drbCall('history', {}))
        expect(history.answers).toMatch(
          /"kind":"call","of":\d+,"call":"[^"]+"[^]*"kind":"call","of":\d+,"call":"[^"]+"/u,
        )

        const read = await step({ tool: 'Files', command: 'read', params: { path: file } })
        const readText = toolResults(read.entries).at(-1) ?? ''
        const current = /version="([^"]+)"/u.exec(readText)?.[1]
        expect(current, readText).toBeDefined()
        const fresh = await step(replacing(current!, 'r2'))
        expect(toolResults(fresh.entries).at(-1)).toMatch(/^done DRB do/u)
        expect(
          readFileSync(file, 'utf8'),
          `${readText}\n---\n${toolResults(fresh.entries).at(-1)}`,
        ).toBe('by the agent')
      })
      expect(exitCode).toBe(0)
    },
  )
})

type Http = Readonly<{ status: number; json: Reply }>
/** One operation of drbs/v2 as the person logged in on this machine asks it. */
function asPerson(tree: ReleaseTree, operation: string, body: unknown): Promise<Http> {
  const text = JSON.stringify(body)
  return new Promise<Http>((resolve, reject) => {
    const req = request(
      {
        host: '127.0.0.1',
        port: tree.port,
        method: 'POST',
        path: `/api/drbs/v2/${operation}`,
        headers: {
          host: `127.0.0.1:${tree.port}`,
          authorization: `Bearer ${savedLoginProof(tree.home)}`,
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(text)),
          'omne-message-id': `m-${String(Math.random())}`,
        },
      },
      res => {
        let reply = ''
        res.setEncoding('utf8')
        res.on('data', (chunk: string) => (reply += chunk))
        res.on('end', () =>
          resolve({ status: res.statusCode ?? 0, json: JSON.parse(reply) as Reply }),
        )
      },
    )
    req.on('error', reject)
    req.end(text)
  })
}

describe('a person reads the impact of releasing a DRB a session did an operation through', () => {
  /** The impact as the person logged in reads it through drbs/v2. */
  const impactOf = async (tree: ReleaseTree) => {
    const tenant = savedTenant(tree.home)
    const listed = await asPerson(tree, 'list', { tenant, state: 'open', text: '', limit: 10 })
    const drbs = listed.json.body['drbs'] as readonly Readonly<{ id: string }>[]
    const read = await asPerson(tree, 'impact', { tenant, drb: drbs[0]!.id, action: 'release' })
    const body = read.json.body as Readonly<{ impact?: { unsettled: unknown }; calls?: unknown }>
    return {
      status: read.status,
      outcome: read.json.outcome,
      unsettled: body.impact?.unsettled,
      calls: body.calls,
    }
  }

  it(
    'answers the impact, not an unavailable basis, once the call of the session is over',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-person-impact-')))
      const exitCode = await onReleaseTree(options, async tree => {
        const { step } = await inOwnDrb(tree, directory)
        await step(writing('a.md', 'w1'))
        expect(await impactOf(tree)).toEqual({
          status: 200,
          outcome: 'succeeded',
          unsettled: [],
          calls: [],
        })
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'lists the operation of a session whose call still waits at the gate of its target',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-person-running-')))
      const asking = { ...options, permission: 'auto_permission' }
      const exitCode = await onReleaseTree(asking, async tree => {
        const { session, send, count } = await inOwnDrb(tree, directory)
        await send([writing('b.md', 'w3')])
        const runs = count()
        const card = await pendingCard(tree, session, 'Files write')
        expect(await impactOf(tree)).toEqual({
          status: 200,
          outcome: 'succeeded',
          unsettled: [expect.stringMatching(/^operation #\d+$/u)],
          calls: [],
        })
        await answerCard(tree, card, ['--option', 'allow-once'], 'allow-files-write')
        await pollUntil(
          'the run of the operation to end',
          () => historyOf(tree, session),
          seen => seen.filter(entry => entry.kind === 'run.terminal').length >= runs,
        )
      })
      expect(exitCode).toBe(0)
    },
  )
})

/** What a session's agent holds from DRB, oldest first: the type and the title. */
async function heardBy(tree: ReleaseTree, session: string) {
  const recipient = { kind: 'agent', ref: session } as const
  const { tenant } = tree.registrar()
  const ctx = {
    tenant: tenantIdSchema.parse(drbTenantOf(tenant)),
    subject: null,
    actor: { kind: 'agent', recipient },
  } as const
  const page = await tree.scope
    .get(notificationInboxKey)
    ?.list(ctx, { recipient, filter: 'all', after: null, limit: 50 })
  if (page?.kind !== 'done') return []
  return page.value.entries
    .filter(entry => entry.source === 'drb.drbs')
    .map(entry => [entry.type, entry.title])
}

describe('S-DRB06: a person does an operation of a member on the panel', () => {
  it(
    'writes the file through the same operation, records the person, and tells the session subscribed it was a person',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-person-do-')))
      const exitCode = await onReleaseTree(options, async tree => {
        const { session, step } = await inOwnDrb(tree, directory)
        expect((await step(drbCall('subscribe', {}))).answers).toContain('done DRB subscribe')
        const tenant = savedTenant(tree.home)
        const listed = await asPerson(tree, 'list', { tenant, state: 'open', text: '', limit: 10 })
        const drb = (listed.json.body['drbs'] as readonly Readonly<{ id: string }>[])[0]!.id
        const body = {
          tenant,
          drb,
          operation: 'drafts.write',
          input: { path: 'p.md', text: 'by a person' },
          request: 'p1',
        }
        const done = await asPerson(tree, 'do', body)
        expect([done.status, done.json.outcome], JSON.stringify(done)).toEqual([200, 'succeeded'])
        expect(readFileSync(join(directory, 'p.md'), 'utf8')).toBe('by a person')
        const again = await asPerson(tree, 'do', body)
        expect([again.json.outcome, again.json.body['call']]).toEqual([
          'no-change',
          done.json.body['call'],
        ])
        const history = await asPerson(tree, 'history', { tenant, drb, after: 0, limit: 50 })
        const entries = history.json.body['entries'] as readonly Readonly<{
          by: unknown
          what: Readonly<{ kind: string; call?: string }>
        }>[]
        const calls = entries
          .filter(entry => entry.what.kind === 'call')
          .map(entry => entry.what.call)
        expect([entries.at(-2)?.by, calls.at(-1), calls.length]).toEqual([
          { kind: 'person', principal: expect.any(String) },
          done.json.body['call'],
          1,
        ])
        const heard = await pollUntil(
          'the operation of the person reaches the session',
          () => heardBy(tree, session),
          all => all.length >= 1,
        )
        expect(heard).toEqual([['drb.operation', 'drafts：人在「drafts」做了 write']])
      })
      expect(exitCode).toBe(0)
    },
  )
})

/** The last tool result of a step, from its JSON on: what show answers. */
const jsonOf = (entries: Awaited<ReturnType<typeof historyOf>>) => {
  const text = toolResults(entries).at(-1) ?? ''
  return JSON.parse(text.slice(text.indexOf('{'))) as Record<string, unknown>
}

describe('S-DRB06: a member whose changes can only be queried', () => {
  it(
    'shows that a workspace member can only be queried and how, and a subscription to the DRB itself is made as ever',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const blog = realpathSync(mkdtempSync(join(tmpdir(), 'drb-query-only-')))
      const exitCode = await onReleaseTree(options, async tree => {
        const registered = (await ok(tree, ['workspace', 'register', blog])).body
        const ref = {
          kind: 'workspace',
          identity: String(registered['workspace']),
          scope: { instance: String(registered['instance']) },
        }
        const { step } = await inOwnDrb(tree, blog, ref)
        const shown = jsonOf((await step(drbCall('show', {}))).entries)
        const members = shown['members'] as readonly Readonly<{ changes: unknown }>[]
        const subscribed = toolResults((await step(drbCall('subscribe', {}))).entries).at(-1)
        expect([members.map(member => member.changes), subscribed]).toEqual([
          [
            {
              state: 'query-only',
              how: 'list and read read it again; the workspace does not watch its directories',
            },
          ],
          `done DRB subscribe\n{"subscribed":"${String(shown['drb'])}"}`,
        ])
      })
      expect(exitCode).toBe(0)
    },
  )
})

describe('S-DRB10: the gate of an agent releasing a DRB is asked of a person at most', () => {
  it(
    'refuses auto for it in the settings, offers only deny and ask, and still asks a person',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-release-gate-')))
      const asking = { ...options, permission: 'auto_permission' }
      const exitCode = await onReleaseTree(asking, async tree => {
        const face = faceOf(tree)
        const { principal, tenant } = await loginAccess(tree)
        const owner = { kind: 'asset', category: 'tool', name: 'DRB' } as const
        const item = { principal, tenant, owner, item: 'release' }
        const before = await face.describe(item)
        if (before.kind !== 'described') throw new Error(JSON.stringify(before))
        const written = await face.set({
          ...item,
          operation: 'release-auto',
          expectedRevision: before.item.revision,
          value: { kind: 'permission', pick: 'auto' },
        })
        const { session, send } = await inOwnDrb(tree, directory)
        const services = tree.scope.get(drbKey) as DrbServices
        const { tenant: of, principal: who } = tree.registrar()
        const asker = { tenant: drbTenantOf(of)!, principal: who }
        const listed = await services.manage.list(asker, { state: 'open', text: '', limit: 10 })
        if (listed.kind !== 'done') throw new Error(JSON.stringify(listed))
        const id = listed.value[0]!.id
        const impact = await services.close.impact(asker, id, 'release')
        if (impact.kind !== 'done') throw new Error(JSON.stringify(impact))
        await send([drbCall('release', { drb: id, basis: impact.value.basis })])
        const card = await pendingCard(tree, session, 'DRB release')
        const { choices, bound, effective } = before.item as unknown as Readonly<{
          choices: readonly Readonly<{ value: string }>[]
          bound: readonly string[]
          effective: unknown
        }>
        expect([
          written,
          choices.map(choice => choice.value),
          bound,
          effective,
          card.question.kind,
        ]).toEqual([
          { kind: 'not-writable', reason: 'out-of-bound' },
          ['deny', 'ask', 'auto'],
          ['deny', 'ask'],
          { kind: 'value', value: 'ask', source: 'default' },
          'release',
        ])
      })
      expect(exitCode).toBe(0)
    },
  )
})

describe('S-DRB11: an operation still running when its DRB is released', () => {
  it(
    'ends after the release with its result in the session that made it, stays unsettled at release in the record, and leaves the directory and its files',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-released-running-')))
      writeFileSync(join(directory, 'kept.md'), 'kept')
      const asking = { ...options, permission: 'auto_permission' }
      const exitCode = await onReleaseTree(asking, async tree => {
        const { session, send, count } = await inOwnDrb(tree, directory)
        await send([writing('b.md', 'w3')])
        const runs = count()
        const card = await pendingCard(tree, session, 'Files write')
        const services = tree.scope.get(drbKey) as DrbServices
        const { tenant, principal } = tree.registrar()
        const asker = { tenant: drbTenantOf(tenant)!, principal }
        const listed = await services.manage.list(asker, { state: 'open', text: '', limit: 10 })
        if (listed.kind !== 'done') throw new Error(JSON.stringify(listed))
        const id = listed.value[0]!.id
        const impact = await services.close.impact(asker, id, 'release')
        if (impact.kind !== 'done') throw new Error(JSON.stringify(impact))
        const person = { kind: 'person', principal: 'owner' } as const
        const released = await services.close.release(asker, person, id, impact.value.basis)
        expect(released.kind).toBe('done')
        await answerCard(tree, card, ['--option', 'allow-once'], 'allow-files-write')
        const entries = await pollUntil(
          'the run of the operation to end',
          () => historyOf(tree, session),
          seen => seen.filter(entry => entry.kind === 'run.terminal').length >= runs,
        )
        const history = await services.manage.history(asker, id, 0, 50)
        if (history.kind !== 'done') throw new Error(JSON.stringify(history))
        const seq = history.value.find(entry => entry.what.kind === 'operation')?.seq
        expect([
          toolResults(entries).at(-1),
          history.value.map(({ what }) =>
            what.kind === 'unsettled-at-release' ? what : what.kind,
          ),
          readdirSync(directory).sort(),
          readFileSync(join(directory, 'kept.md'), 'utf8'),
        ]).toEqual([
          expect.stringMatching(/^done DRB do\n\{"call":"[^"]+[^]*"effect":"created"/u),
          [
            'created',
            'used',
            'operation',
            { kind: 'unsettled-at-release', call: `operation #${String(seq)}` },
            'released',
          ],
          ['b.md', 'kept.md'],
          'kept',
        ])
      })
      expect(exitCode).toBe(0)
    },
  )
})

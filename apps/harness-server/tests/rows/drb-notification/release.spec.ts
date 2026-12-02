// @module-tag slow
// Starts the release tree: sessions subscribe to a DRB with the DRB tool and hear what is done through it and that it was released.
import { mkdtempSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import {
  bindDirectoryPath,
  type DrbId,
  type DrbServices,
  type ResourceKind,
} from '@omne-harness/drb-contract'
import { drbKey, putResourceKind } from '@omne-harness/drb-cordis-contract/cordis'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import { notificationInboxKey } from '@omne-harness/notification-cordis-contract/cordis'
import {
  scheduleProgramsKey,
  type ScheduleProgramsService,
} from '@omne-harness/schedule-cordis-contract/cordis'
import { simulatedTime } from '@omne-harness/time-source/simulated'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import {
  historyOf,
  onReleaseTreeRuns,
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
/** A kind for this test only: a member is a directory on this machine with one operation, write. */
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

/** A session of the coding definition and its steps. */
async function sessionOf(tree: ReleaseTree) {
  const created = await ok(tree, ['create-session', '--definition', 'coding'])
  const session = String(created.body['session'])
  return { session, step: stepOf(tree, session) }
}

const askerOf = (tree: ReleaseTree) => {
  const { tenant, principal } = tree.registrar()
  return { tenant: drbTenantOf(tenant)!, principal }
}

/** What a session's agent holds from DRB, oldest first: the identity, the type and the title. */
async function heard(tree: ReleaseTree, session: string) {
  const recipient = { kind: 'agent', ref: session } as const
  const ctx = {
    tenant: tenantIdSchema.parse(askerOf(tree).tenant),
    subject: null,
    actor: { kind: 'agent', recipient },
  } as const
  const page = await tree.scope
    .get(notificationInboxKey)
    ?.list(ctx, { recipient, filter: 'all', after: null, limit: 50 })
  if (page?.kind !== 'done') return page?.kind ?? 'absent'
  return page.value.entries
    .filter(entry => entry.source === 'drb.drbs')
    .map(entry => [entry.identity.eventId, entry.type, entry.title])
}

/** A, subscribed, makes and uses a DRB of one directory; B uses it, and subscribes too when asked; A writes once through it when asked. */
async function subscribedAndUsing(
  tree: ReleaseTree,
  directory: string,
  then: Readonly<{ writes: boolean; bSubscribes: boolean }>,
) {
  putResourceKind(tree.scope, KIND, directoryKind)
  const a = await sessionOf(tree)
  const b = await sessionOf(tree)
  const made = await a.step(
    drbCall('create', {
      title: 'poster',
      purpose: 'a poster for the spring event',
      scope: '',
      members: [
        { ref: { kind: KIND, identity: directory }, role: { name: 'drafts', purpose: 'drafts' } },
      ],
      request: 'make-poster',
      use: true,
    }),
  )
  expect(made).toContain('done DRB create')
  const services = tree.scope.get(drbKey) as DrbServices
  const listed = await services.manage.list(askerOf(tree), { state: 'open', text: '', limit: 10 })
  if (listed.kind !== 'done') throw new Error(JSON.stringify(listed))
  const id = listed.value[0]!.id
  expect(await a.step(drbCall('subscribe', {}))).toContain('done DRB subscribe')
  expect(await b.step(drbCall('use', { drb: id }))).toContain('done DRB use')
  if (then.bSubscribes)
    expect(await b.step(drbCall('subscribe', {}))).toContain('done DRB subscribe')
  if (then.writes) {
    const write = {
      operation: 'drafts.write',
      input: { path: 'a.md', text: 'first' },
      request: 'w1',
    }
    expect(await a.step(drbCall('do', write))).toContain('done DRB do')
  }
  return { a: a.session, b: b.session, id, services }
}

const options = { script: planned, permission: 'bypass-permissions' }
/** A session as a title names it: the head of a long reference. */
const shortOf = (session: string) => (session.length > 12 ? `${session.slice(0, 8)}…` : session)
const operationOf = (id: DrbId, session: string, seq: number) => [
  `operation:${id}:${String(seq)}`,
  'drb.operation',
  `poster：agent（会话 ${shortOf(session)}）在「drafts」做了 write`,
]

/** Lets the given time go by a second at a time, as a clock does: the periodic scans of the tree finish between ticks. */
async function pass(time: ReturnType<typeof simulatedTime>, ms: number): Promise<void> {
  for (let gone = 0; gone < ms; gone += 1_000) {
    time.advance(Math.min(1_000, ms - gone))
    await new Promise(resolve => setTimeout(resolve, 20))
  }
}

describe('DRB as a source of notification, on the release tree', () => {
  it(
    'tells the session subscribed what was done through the DRB, and nothing to a session that only uses it',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-source-')))
      const exitCodes = await onReleaseTreeRuns(options, [
        async tree => {
          const { a, b, id, services } = await subscribedAndUsing(tree, directory, {
            writes: true,
            bSubscribes: false,
          })
          const seen = await pollUntil(
            'the operation reaches A',
            () => heard(tree, a),
            all => Array.isArray(all) && all.length >= 1,
          )
          const shown = await services.manage.show(askerOf(tree), id)
          if (shown.kind !== 'done') throw new Error(JSON.stringify(shown))
          expect([seen, await heard(tree, b), shown.value.subscribers]).toEqual([
            [operationOf(id, a, 4)],
            [],
            { kind: 'read', value: [a] },
          ])
        },
      ])
      expect(exitCodes).toEqual([0])
    },
  )

  it(
    'S-DRB17: tells a session subscribed to the outer DRB and one subscribed to an inner one of an operation through the inner one, once each',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const left = realpathSync(mkdtempSync(join(tmpdir(), 'drb-left-')))
      const right = realpathSync(mkdtempSync(join(tmpdir(), 'drb-right-')))
      const exitCodes = await onReleaseTreeRuns(options, [
        async tree => {
          putResourceKind(tree.scope, KIND, directoryKind)
          const services = tree.scope.get(drbKey) as DrbServices
          const person = { kind: 'person', principal: 'owner' } as const
          const make = async (title: string, members: readonly unknown[]) => {
            const made = await services.manage.create(askerOf(tree), person, {
              title,
              purpose: '',
              scope: '',
              members: members as never,
              request: `make-${title}`,
            })
            if (made.kind !== 'done') throw new Error(JSON.stringify(made))
            return made.value.drb.id
          }
          const member = (ref: unknown, name: string) => ({ ref, role: { name, purpose: name } })
          const l = await make('left', [member({ kind: KIND, identity: left }, 'drafts')])
          const r = await make('right', [member({ kind: KIND, identity: right }, 'drafts')])
          const outer = await make('outer', [
            member({ kind: 'drb', identity: l }, 'left'),
            member({ kind: 'drb', identity: r }, 'right'),
          ])
          const a = await sessionOf(tree)
          const b = await sessionOf(tree)
          expect(await a.step(drbCall('use', { drb: outer }))).toContain('done DRB use')
          expect(await a.step(drbCall('subscribe', {}))).toContain('done DRB subscribe')
          expect(await b.step(drbCall('use', { drb: l }))).toContain('done DRB use')
          expect(await b.step(drbCall('subscribe', {}))).toContain('done DRB subscribe')
          const write = {
            operation: 'drafts.write',
            input: { path: 'a.md', text: 'first' },
            request: 'w1',
          }
          expect(await b.step(drbCall('do', write))).toContain('done DRB do')
          const seen = await pollUntil(
            'the operation reaches A and B',
            async () => [await heard(tree, a.session), await heard(tree, b.session)],
            all => all.every(each => Array.isArray(each) && each.length >= 1),
          )
          const told = [
            `operation:${l}:3`,
            'drb.operation',
            `left：agent（会话 ${shortOf(b.session)}）在「drafts」做了 write`,
          ]
          await pollUntil(
            'nothing owed',
            () => services.outbox.pending(askerOf(tree).tenant),
            read => read.kind === 'read' && read.value.length === 0,
          )
          expect([seen, await heard(tree, a.session), await heard(tree, b.session)]).toEqual([
            [[told], [told]],
            [told],
            [told],
          ])
        },
      ])
      expect(exitCodes).toEqual([0])
    },
  )

  it(
    'S-DRB21: a remark left on a member reaches each session that follows the DRB once, none that only uses it, and enters no session as a user input',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-note-')))
      const exitCodes = await onReleaseTreeRuns(options, [
        async tree => {
          const { a, b, id, services } = await subscribedAndUsing(tree, directory, {
            writes: false,
            bSubscribes: true,
          })
          const c = await sessionOf(tree)
          expect(await c.step(drbCall('use', { drb: id }))).toContain('done DRB use')
          const words = 'the date is the 12th, not the 11th'
          const note = drbCall('note', { message: words, member: 'drafts', request: 'n1' })
          const first = await stepOf(tree, a)(note)
          const again = await stepOf(tree, a)(note)
          const notesOf = async (session: string) => {
            const all = await heard(tree, session)
            return Array.isArray(all) ? all.filter(([, type]) => type === 'drb.note') : all
          }
          const toB = await pollUntil(
            'the remark reaches B',
            () => notesOf(b),
            all => Array.isArray(all) && all.length >= 1,
          )
          const read = await services.manage.history(askerOf(tree), id, 0, 50, ['note'])
          if (read.kind !== 'done') throw new Error(JSON.stringify(read))
          const seq = read.value[0]!.seq
          await stepOf(tree, b)(drbCall('show', {}))
          const asUser = async (session: string) =>
            (await historyOf(tree, session)).filter(
              entry => entry.kind === 'message.user' && JSON.stringify(entry).includes('12th'),
            ).length
          expect([
            first.includes('done DRB note'),
            again.includes('"recalled":true'),
            toB,
            await notesOf(c.session),
            read.value.map(each => each.what),
            [await asUser(b), await asUser(c.session)],
          ]).toEqual([
            true,
            true,
            [
              [
                `note:${id}:${String(seq)}`,
                'drb.note',
                `poster：agent（会话 ${shortOf(a)}）对「drafts」留了反馈`,
              ],
            ],
            [],
            [{ kind: 'note', member: [expect.any(String)], words, request: 'n1' }],
            [0, 0],
          ])
        },
      ])
      expect(exitCodes).toEqual([0])
    },
  )

  it(
    'S-DRB09: refuses a handoff to an archived session, and hands one to a session that can take it once however often it is sent',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-handoff-')))
      const exitCodes = await onReleaseTreeRuns(options, [
        async tree => {
          const { a, b, id, services } = await subscribedAndUsing(tree, directory, {
            writes: false,
            bSubscribes: false,
          })
          const gone = await sessionOf(tree)
          await tree.archive(gone.session)
          const hand = (to: string) =>
            drbCall('handoff', { to, message: 'take the poster over', request: 'h1' })
          const refused = await stepOf(tree, a)(hand(gone.session))
          // The handoff enters B as a system reminder, which this history view does not list: B's runs tell it.
          const before = runsOf(await historyOf(tree, b))
          const first = await stepOf(tree, a)(hand(b))
          const again = await stepOf(tree, a)(hand(b))
          await pollUntil(
            'B takes the handoff and its run ends',
            () => historyOf(tree, b),
            seen => runsOf(seen) > before,
          )
          await new Promise(resolve => setTimeout(resolve, 5_000))
          const runs = runsOf(await historyOf(tree, b)) - before
          const history = await services.manage.history(askerOf(tree), id, 0, 50)
          if (history.kind !== 'done') throw new Error(JSON.stringify(history))
          expect([
            refused.includes('the session is archived'),
            first.includes('done DRB handoff'),
            again.includes('done DRB handoff'),
            runs,
            history.value.filter(each => each.what.kind === 'handoff').map(each => each.what),
          ]).toEqual([true, true, true, 1, [{ kind: 'handoff', to: b, input: 'h1' }]])
        },
      ])
      expect(exitCodes).toEqual([0])
    },
  )

  it(
    'closes the DRB once for each subscriber when the process stopped after the release committed and before it was handed, and admits no subscription after',
    { tags: ['slow'], timeout: 600_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-close-')))
      const facts: { a: string; b: string; id: DrbId } = { a: '', b: '', id: '' as DrbId }
      const exitCodes = await onReleaseTreeRuns(
        { ...options, withoutRows: run => (run === 1 ? ['drb-notification'] : []) },
        [
          async tree => {
            const { a, b, id } = await subscribedAndUsing(tree, directory, {
              writes: false,
              bSubscribes: true,
            })
            Object.assign(facts, { a, b, id })
          },
          async tree => {
            const services = tree.scope.get(drbKey) as DrbServices
            const impact = await services.close.impact(askerOf(tree), facts.id, 'release')
            if (impact.kind !== 'done') throw new Error(JSON.stringify(impact))
            const person = { kind: 'person', principal: 'owner' } as const
            const released = await services.close.release(
              askerOf(tree),
              person,
              facts.id,
              impact.value.basis,
            )
            expect(released.kind).toBe('done')
            const pending = await services.outbox.pending(askerOf(tree).tenant)
            expect(pending.kind === 'read' && pending.value.map(item => item.id)).toEqual([
              `closed:${facts.id}`,
            ])
          },
          async tree => {
            const services = tree.scope.get(drbKey) as DrbServices
            const closing = [`closed:${facts.id}`, 'drb.released', 'DRB 已释放：poster']
            const seen = await pollUntil(
              'the closing reaches A and B',
              async () => [await heard(tree, facts.a), await heard(tree, facts.b)],
              all => all.every(each => Array.isArray(each) && each.length >= 1),
            )
            const again = await services.use.subscribe(askerOf(tree), facts.a, facts.id, null)
            await services.manage.create(
              askerOf(tree),
              { kind: 'person', principal: 'owner' },
              {
                title: 'another',
                purpose: '',
                scope: '',
                members: [],
                request: 'another',
              },
            )
            await pollUntil(
              'nothing owed',
              () => services.outbox.pending(askerOf(tree).tenant),
              read => read.kind === 'read' && read.value.length === 0,
            )
            expect([
              seen,
              await heard(tree, facts.a),
              await heard(tree, facts.b),
              again.kind === 'refused' && again.refusal.code,
            ]).toEqual([[[closing], [closing]], [closing], [closing], 'released'])
          },
        ],
      )
      expect(exitCodes).toEqual([0, 0, 0])
    },
  )

  it(
    'S-DRB12: deleting a DRB in use and subscribed closes it once for each session subscribed, and nothing of it comes after',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-delete-')))
      const exitCodes = await onReleaseTreeRuns(options, [
        async tree => {
          const { a, b, id, services } = await subscribedAndUsing(tree, directory, {
            writes: false,
            bSubscribes: true,
          })
          const impact = await services.close.impact(askerOf(tree), id, 'delete')
          if (impact.kind !== 'done') throw new Error(JSON.stringify(impact))
          const person = { kind: 'person', principal: 'owner' } as const
          const deleted = await services.close.delete(askerOf(tree), person, id, impact.value.basis)
          expect(deleted.kind).toBe('done')
          const seen = await pollUntil(
            'the closing reaches A and B',
            async () => [await heard(tree, a), await heard(tree, b)],
            all => all.every(each => Array.isArray(each) && each.length >= 1),
          )
          const write = { operation: 'drafts.write', input: { path: 'b.md', text: 'x' } }
          const after = await stepOf(tree, a)(drbCall('do', { ...write, drb: id }))
          await pollUntil(
            'nothing owed',
            () => services.outbox.pending(askerOf(tree).tenant),
            read => read.kind === 'read' && read.value.length === 0,
          )
          const closing = [`closed:${id}`, 'drb.released', `DRB 已删除：${id}`]
          expect([
            seen,
            await heard(tree, a),
            await heard(tree, b),
            after,
            await shownAs(services, tree, id),
          ]).toEqual([
            [[closing], [closing]],
            [closing],
            [closing],
            'refused not-found: no such DRB. Next: find lists the DRBs of this tenant.\nThe tool reported that this call failed; the text above says why.',
            'not-found',
          ])
        },
      ])
      expect(exitCodes).toEqual([0])
    },
  )

  it(
    'S-DRB15: an outer DRB idle a minute sleeps on the idle check, hears nothing through its inner one, and wakes when its session shows it',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-sleep-')))
      const time = simulatedTime({ wall: Date.parse('2026-12-02T10:00:00.000Z') })
      time.run({ speed: 1 })
      const timed = { ...options, time: { source: time.source, protocol: 'simulated-clock' } }
      const exitCodes = await onReleaseTreeRuns(timed, [
        async tree => {
          putResourceKind(tree.scope, KIND, directoryKind)
          const services = tree.scope.get(drbKey) as DrbServices
          const made = await madeBy(tree)
          const inner = await made('inner', [{ kind: KIND, identity: directory }], undefined)
          const outer = await made('outer', [{ kind: 'drb', identity: inner }], 1)
          const [o, w, i] = [await sessionOf(tree), await sessionOf(tree), await sessionOf(tree)]
          expect(await o.step(drbCall('use', { drb: outer }))).toContain('done DRB use')
          expect(await o.step(drbCall('subscribe', {}))).toContain('done DRB subscribe')
          expect(await w.step(drbCall('use', { drb: inner }))).toContain('done DRB use')
          expect(await i.step(drbCall('use', { drb: inner }))).toContain('done DRB use')
          expect(await i.step(drbCall('subscribe', {}))).toContain('done DRB subscribe')
          await pass(time, 61_000)
          await idleCheck(tree)
          const asleep = await standingOf(services, tree, outer)
          const write = { operation: 'drafts.write', input: { path: 'a.md', text: 'x' } }
          expect(await w.step(drbCall('do', write))).toContain('done DRB do')
          await pollUntil(
            'the operation reaches I',
            () => heard(tree, i.session),
            all => Array.isArray(all) && all.length >= 1,
          )
          await pollUntil(
            'nothing owed',
            () => services.outbox.pending(askerOf(tree).tenant),
            read => read.kind === 'read' && read.value.length === 0,
          )
          const shown = await o.step(drbCall('show', {}))
          expect([
            asleep,
            (await heard(tree, i.session)).length,
            await heard(tree, o.session),
            /state\\*"\s*:\s*\\*"awake/u.test(shown),
            shown.includes('没有变化') || /no change/iu.test(shown),
            await sleepsOf(services, tree, outer),
          ]).toEqual([
            'sleeping',
            1,
            [],
            true,
            false,
            [
              ['slept', 'system'],
              ['woke', 'agent'],
            ],
          ])
        },
      ])
      expect(exitCodes).toEqual([0])
    },
  )

  it(
    'S-DRB15: a DRB no session uses sleeps once its last record is a minute old, and its own sleep does not wake it',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const directory = realpathSync(mkdtempSync(join(tmpdir(), 'drb-unused-')))
      const time = simulatedTime({ wall: Date.parse('2026-12-02T10:00:00.000Z') })
      time.run({ speed: 1 })
      const timed = { ...options, time: { source: time.source, protocol: 'simulated-clock' } }
      const exitCodes = await onReleaseTreeRuns(timed, [
        async tree => {
          putResourceKind(tree.scope, KIND, directoryKind)
          const services = tree.scope.get(drbKey) as DrbServices
          const id = await (await madeBy(tree))('alone', [{ kind: KIND, identity: directory }], 1)
          await idleCheck(tree)
          const early = await standingOf(services, tree, id)
          await pass(time, 61_000)
          await idleCheck(tree)
          await idleCheck(tree)
          expect([
            early,
            await standingOf(services, tree, id),
            await sleepsOf(services, tree, id),
          ]).toEqual(['awake', 'sleeping', [['slept', 'system']]])
        },
      ])
      expect(exitCodes).toEqual([0])
    },
  )
})

/** Makes a DRB as a person: its members are the refs given, each named drafts; a number makes it sleep after that many idle minutes. */
async function madeBy(tree: ReleaseTree) {
  const services = tree.scope.get(drbKey) as DrbServices
  const person = { kind: 'person', principal: 'owner' } as const
  return async (title: string, refs: readonly unknown[], afterMinutes: number | undefined) => {
    const sleep = afterMinutes === undefined ? {} : { sleep: { kind: 'idle', afterMinutes } }
    const made = await services.manage.create(askerOf(tree), person, {
      title,
      purpose: '',
      scope: '',
      members: refs.map(ref => ({ ref, role: { name: 'drafts', purpose: 'drafts' } })) as never,
      request: `make-${title}`,
      ...(sleep as object),
    })
    if (made.kind !== 'done') throw new Error(JSON.stringify(made))
    return made.value.drb.id
  }
}

/** Runs the program of the idle check once, as the schedule would for the deployment. */
async function idleCheck(tree: ReleaseTree) {
  const programs = tree.scope.get(scheduleProgramsKey) as ScheduleProgramsService
  const program = programs.get('drb.idle-check', null)
  if (program === undefined) throw new Error('no program drb.idle-check for the deployment')
  const signal = new AbortController().signal
  const context = { signal, jobId: 'job-idle', principal: { kind: 'system' } } as const
  expect(await program.run({}, context as never)).toEqual({ result: true })
}

/** What show answers: the code of a refusal, or the kind of answer. */
async function shownAs(services: DrbServices, tree: ReleaseTree, id: DrbId) {
  const shown = await services.manage.show(askerOf(tree), id)
  return shown.kind === 'refused' ? shown.refusal.code : shown.kind
}

async function standingOf(services: DrbServices, tree: ReleaseTree, id: DrbId) {
  const shown = await services.manage.show(askerOf(tree), id)
  return shown.kind === 'done' ? shown.value.standing : shown.kind
}

/** The sleeps and wakes in a DRB's record, with who did each. */
async function sleepsOf(services: DrbServices, tree: ReleaseTree, id: DrbId) {
  const read = await services.manage.history(askerOf(tree), id, 0, 50)
  if (read.kind !== 'done') throw new Error(JSON.stringify(read))
  return read.value
    .filter(each => each.what.kind === 'slept' || each.what.kind === 'woke')
    .map(each => [each.what.kind, each.by.kind])
}

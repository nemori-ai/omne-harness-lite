// @module-tag slow
// Starts the release tree: what a session reaches changes in one place, whatever changed it, and DRB follows.
import { describe, expect, it } from 'vitest'
import type { DrbId, DrbServices, RecordEntry, ResourceKind } from '@omne-harness/drb-contract'
import { drbKey, putResourceKind } from '@omne-harness/drb-cordis-contract/cordis'
import { tenantIdSchema } from '@omne-harness/notification-contract'
import { notificationSubscriptionsKey } from '@omne-harness/notification-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import {
  historyOf,
  onReleaseTree,
  pollUntil,
  toolCallsByRequest,
  toolResults,
  type ReleaseTree,
} from '../../support/release-tree.ts'

type Call = Readonly<{ tool: 'DRB'; command: string; params: Record<string, unknown> }>
type Message = Readonly<{ role: string; content: unknown; tool_calls?: readonly unknown[] }>
type Reply = { outcome: string; body: Record<string, unknown> }

const plan = (calls: readonly Call[]) => `PLAN ${JSON.stringify([calls])} END`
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

const KIND = 'test.thing'
/** A kind for this test only: a member that gives nothing and does nothing. */
const thingKind: ResourceKind = {
  title: 'Test thing',
  reference: 'a test resource by its identity',
  resolve: async ref => ({ state: 'found', title: ref.identity, describe: 'a thing' }),
  availability: async () => ({ state: 'ready' }),
  operations: async () => ({ state: 'unsupported', reason: 'not in this test' }),
  changes: async () => ({ state: 'unsupported', reason: 'not in this test' }),
  contributes: async () => ({ roots: [], layer: [] }),
  settle: async () => ({ state: 'done' }),
}

async function ok(tree: ReleaseTree, args: readonly string[]): Promise<Reply> {
  const ran = await tree.cli(args)
  expect(ran.status, ran.stderr).toBe(0)
  return JSON.parse(ran.stdout) as Reply
}

const SESSION_SIDE = { kind: 'system', component: 'drb' } as const

/** DRB as the registrar of the tree asks it, in the server's own process. */
function drbOf(tree: ReleaseTree) {
  putResourceKind(tree.scope, KIND, thingKind)
  const services = tree.scope.get(drbKey) as DrbServices
  const { tenant, principal } = tree.registrar()
  const asker = { tenant: drbTenantOf(tenant)!, principal }
  const person = { kind: 'person', principal: 'registrar' } as const
  const done = <T>(outcome: unknown): T => {
    const answer = outcome as { kind: string; value: T }
    if (answer.kind !== 'done') throw new Error(`DRB answered ${JSON.stringify(outcome)}`)
    return answer.value
  }
  const member = (kind: string, identity: string, name: string) => ({
    ref: { kind, identity },
    role: { name, purpose: name },
  })
  return {
    services,
    asker,
    person,
    async make(title: string, inner?: DrbId): Promise<DrbId> {
      const members = [
        member(KIND, title, 'thing'),
        ...(inner === undefined ? [] : [member('drb', inner, 'inner')]),
      ]
      const made = await services.manage.create(asker, person, {
        title,
        purpose: '',
        scope: '',
        members,
        request: `make-${title}`,
      })
      return done<{ drb: { id: DrbId } }>(made).drb.id
    },
    /** Who subscribes to the DRB and who uses it, as it shows them. */
    async around(id: DrbId) {
      const shown = done<{ subscribers: unknown; users: unknown }>(
        await services.manage.show(asker, id),
      )
      const refs = (read: unknown) =>
        (read as { kind: string; value: readonly unknown[] }).value.map(each =>
          typeof each === 'string' ? each : (each as { ref: string }).ref,
        )
      return { subscribers: refs(shown.subscribers), users: refs(shown.users) }
    },
    /** Who began and stopped using it, oldest first. */
    async noted(id: DrbId) {
      const records = done<readonly RecordEntry[]>(await services.manage.history(asker, id, 0, 50))
      return records
        .filter(entry => entry.what.kind === 'used' || entry.what.kind === 'left')
        .map(entry => [entry.by, entry.what])
    },
    done,
  }
}

/** The DRBs a session's agent subscribes to, as Notification keeps them. */
async function subscribedBy(tree: ReleaseTree, session: string) {
  const recipient = { kind: 'agent', ref: session } as const
  const tenant = drbTenantOf(tree.registrar().tenant)!
  const ctx = {
    tenant: tenantIdSchema.parse(tenant),
    subject: null,
    actor: { kind: 'agent', recipient },
  }
  const listed = await tree.scope.get(notificationSubscriptionsKey)?.list(ctx as never, recipient)
  if (listed?.kind !== 'done') return listed?.kind ?? 'absent'
  const scopes = listed.value
    .filter(each => each.source === 'drb.drbs' && each.level !== 'off')
    .map(each => (each.scope as { equals?: string }).equals)
  return [...new Set(scopes)]
}

/** A session of the coding definition and its steps: one input whose run ends, answering its tool results alone. */
async function sessionOf(tree: ReleaseTree) {
  const created = await ok(tree, ['create-session', '--definition', 'coding'])
  const session = String(created.body['session'])
  const step = async (command: string, params: Record<string, unknown> = {}) => {
    const before = await historyOf(tree, session)
    const runs = (entries: readonly { kind: string }[]) =>
      entries.filter(entry => entry.kind === 'run.terminal').length
    const text = plan([{ tool: 'DRB', command, params }])
    await ok(tree, ['send-input', '--session', session, '--text', text])
    const entries = await pollUntil(
      `a run of ${session} ends`,
      () => historyOf(tree, session),
      seen => runs(seen) > runs(before),
    )
    return toolResults(entries).slice(toolResults(before).length).join('\n')
  }
  return { session, step }
}

const options = { script: planned, permission: 'bypass-permissions' }
const used = (session: string) => [SESSION_SIDE, { kind: 'used', consumer: session }]
const left = (session: string) => [SESSION_SIDE, { kind: 'left', consumer: session }]

describe('what a session reaches, on the release tree', () => {
  it(
    'follows a selection through the session protocol and an archive: who began and stopped is noted, a subscription out of reach ends, one never in reach is refused',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const exitCode = await onReleaseTree(options, async tree => {
        const drb = drbOf(tree)
        // The intent ends when the session leaves; what was written for it is removed by the reconciling after that commit.
        const unfollowed = (id: DrbId) =>
          pollUntil(
            'its subscriptions to end',
            () => drb.around(id),
            now => now.subscribers.length === 0,
          )
        const poster = await drb.make('poster')
        const away = await drb.make('away')
        const s = await sessionOf(tree)
        await ok(tree, ['select-resource', '--session', s.session, '--drb', poster])
        await pollUntil(
          'S begins to use the poster',
          () => drb.noted(poster),
          n => n.length === 1,
        )
        expect(await s.step('subscribe')).toContain('done DRB subscribe')
        expect(await drb.around(poster)).toEqual({ subscribers: [s.session], users: [s.session] })
        await ok(tree, ['select-resource', '--session', s.session, '--drb', away])
        await pollUntil(
          'S leaves the poster',
          () => drb.noted(poster),
          n => n.length === 2,
        )
        expect([await drb.noted(poster), await unfollowed(poster)]).toEqual([
          [used(s.session), left(s.session)],
          { subscribers: [], users: [] },
        ])

        const t = await sessionOf(tree)
        expect(await t.step('use', { drb: poster })).toContain('done DRB use')
        expect(await t.step('subscribe')).toContain('done DRB subscribe')
        expect(await drb.around(poster)).toEqual({ subscribers: [t.session], users: [t.session] })
        await tree.archive(t.session)
        await pollUntil(
          'T leaves the poster',
          () => drb.noted(poster),
          n => n.length === 4,
        )
        expect([await drb.noted(poster), await unfollowed(poster)]).toEqual([
          [used(s.session), left(s.session), used(t.session), left(t.session)],
          { subscribers: [], users: [] },
        ])

        const u = await sessionOf(tree)
        expect(await u.step('subscribe', { drb: poster })).toContain(
          'refused out-of-reach: what this consumer selected does not reach this DRB',
        )
        expect(await drb.around(poster)).toEqual({ subscribers: [], users: [] })
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'marks a quick change from A to B to C by state: each DRB begins and stops being used at most once, and the record ends at C',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const exitCode = await onReleaseTree(options, async tree => {
        const drb = drbOf(tree)
        const [a, b, c] = [await drb.make('a'), await drb.make('b'), await drb.make('c')]
        const r = await sessionOf(tree)
        await ok(tree, ['select-resource', '--session', r.session, '--drb', a])
        await pollUntil(
          'R begins with A',
          () => drb.noted(a),
          n => n.length === 1,
        )
        for (const id of [b, c])
          await ok(tree, ['select-resource', '--session', r.session, '--drb', id])
        await pollUntil(
          'R ends at C',
          () => drb.noted(c),
          n => n.length === 1,
        )
        await pollUntil(
          'R leaves A',
          () => drb.noted(a),
          n => n.length === 2,
        )
        const atB = await drb.noted(b)
        expect([[], [used(r.session), left(r.session)]]).toContainEqual(atB)
        // The same wake told twice more reads the same state: it marks nothing. The next selection is taken after them.
        for (const _ of [1, 2])
          tree.scope.parallel(
            'session-cordis-contract/committed',
            tree.registrar().tenant as never,
            r.session as never,
            '0' as never,
            null as never,
            ['session.workspace-changed'],
          )
        await ok(tree, ['select-resource', '--session', r.session, '--drb', a])
        await pollUntil(
          'R is back at A',
          () => drb.noted(a),
          n => n.length === 3,
        )
        expect([await drb.noted(a), await drb.noted(c), await drb.around(a)]).toEqual([
          [used(r.session), left(r.session), used(r.session)],
          [used(r.session), left(r.session)],
          { subscribers: [], users: [r.session] },
        ])
      })
      expect(exitCode).toBe(0)
    },
  )

  it(
    'lets a session that selected the outer DRB subscribe to an inner one, and ends that when the outer one lets the inner one go',
    { tags: ['slow'], timeout: 480_000 },
    async () => {
      const exitCode = await onReleaseTree(options, async tree => {
        const drb = drbOf(tree)
        const inner = await drb.make('inner')
        const outer = await drb.make('outer', inner)
        const s = await sessionOf(tree)
        await ok(tree, ['select-resource', '--session', s.session, '--drb', outer])
        expect(await s.step('subscribe', { drb: inner })).toContain('done DRB subscribe')
        expect(await subscribedBy(tree, s.session)).toEqual([inner])
        const shown = drb.done<{ drb: { definition: { members: readonly { id: string }[] } } }>(
          await drb.services.manage.show(drb.asker, outer),
        )
        const member = shown.drb.definition.members[1]!.id
        drb.done(
          await drb.services.manage.adjust(drb.asker, drb.person, outer, 1, {
            remove: [member as never],
          }),
        )
        // The intent ends in the adjusting commit; what was written for it is removed by the reconciling after it.
        const after = await pollUntil(
          'the subscription to the inner DRB to end',
          async () => [await subscribedBy(tree, s.session), await drb.around(inner)],
          ([subscribed]) => Array.isArray(subscribed) && subscribed.length === 0,
        )
        expect(after).toEqual([[], { subscribers: [], users: [] }])
      })
      expect(exitCode).toBe(0)
    },
  )
})

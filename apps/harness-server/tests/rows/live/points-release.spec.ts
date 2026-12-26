// @module-tag slow
// Starts the release tree with the live model open to the tenant and a double of the live upstream, and hangs a
// tenant's extensions on the two points the official loop live declares: live.before_open rewrites the loop's own
// part of the instructions, or vetoes the call; live.after_hangup adds a reminder once the call has ended.
import { LIVE_LOOP } from '@omne-harness/agent'
import type { LoopExtensionDeclaration, LoopPointPosition } from '@omne-harness/agent-contract'
import type { LegView } from '@omne-harness/live-contract'
import type { BuiltinExtensions } from '@omne-harness/loop-extension-contract'
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { historyOf, textsOf, type ReleaseTree } from '../../support/release-tree.ts'
import { tenantOf as publishingTenantOf } from '../loop-extension/support.ts'
import {
  createSession,
  follow,
  lastView,
  legsOf,
  loginText,
  OFFER,
  selectionOf,
  textOnly,
  TIMEOUT,
  withUpstream,
  within,
} from './support.ts'

const node = (name: string) =>
  (LIVE_LOOP.definition.graph as { nodes: Record<string, Record<string, string>> }).nodes[name]!
// The loop's own part of the instructions, as it ships.
const FRONT = JSON.parse(
  node('before_open')['object']!.match(/'instructions': (".*")\}$/su)![1]!,
) as string
const PHRASE = 'Greet the caller as captain.'
const NOTE = 'Write the minutes of the call.'
const REFUSAL = 'calls are closed tonight'

const OPENER: LoopExtensionDeclaration<LoopPointPosition> = {
  name: 'opener',
  position: 'live.before_open',
  power: 'veto',
  implementation: { kind: 'builtin', builtinName: 'opener' },
}
const CLOSER: LoopExtensionDeclaration<LoopPointPosition> = {
  name: 'closer',
  position: 'live.after_hangup',
  power: 'rewrite',
  implementation: { kind: 'builtin', builtinName: 'closer' },
}

const id = (prefix: string, digit: string, length: number) => `${prefix}_${digit.repeat(length)}`
const reminder = {
  id: id('msg', 'a', 40),
  role: 'system_reminder',
  blocks: [
    {
      kind: 'text',
      id: id('blk', 'a', 32),
      visibility: { toHuman: true, toModel: true },
      text: NOTE,
    },
  ],
}

/** The opener rewrites or vetoes as the test says; the closer adds the note. Both are a tenant's, published and run. */
async function hang(tree: ReleaseTree) {
  const mode = { opener: 'rewrite' as 'rewrite' | 'veto' }
  const subjects: unknown[] = []
  const builtins = tree.scope.get('loopExtensionBuiltins') as BuiltinExtensions
  builtins.register('opener', async input => {
    const subject = input.subject as Readonly<{ voice: unknown; instructions: string }>
    subjects.push(subject)
    const value =
      mode.opener === 'veto'
        ? { kind: 'veto', reason: REFUSAL }
        : {
            kind: 'rewrite',
            subject: { ...subject, instructions: `${subject.instructions} ${PHRASE}` },
          }
    return { kind: 'output', value }
  })
  builtins.register('closer', async () => ({
    kind: 'output',
    value: { kind: 'inject', message: reminder },
  }))
  const publisher = await publishingTenantOf(tree)
  await publisher.publish(OPENER)
  await publisher.publish(CLOSER)
  await publisher.run('opener', true)
  await publisher.run('closer', true)
  return { mode, subjects }
}

const reminders = async (tree: ReleaseTree, session: string) =>
  (await historyOf(tree, session))
    .filter(entry => entry.kind === 'message.system_reminder')
    .map(entry => textsOf(entry.payload).join('\n'))
    .filter(text => text === NOTE)

describe('extensions on the points of the official loop live, on the release tree', () => {
  it(
    'before_open rewrites the loop part of the instructions the call opens with, or vetoes the call; after_hangup adds a reminder after the call ended',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      await withUpstream(
        {
          script: textOnly,
          permission: 'bypass-permissions',
          rowConfig: { live: { expiryMs: 2000 } },
        },
        async (tree, upstream) => {
          const { mode, subjects } = await hang(tree)
          const tenant = savedTenant(tree.home)
          const login = await loginText(tree)
          const legs = legsOf(tree)

          const session = await createSession(tree, 'general-purpose')
          const given = await legs.offer({ tenant, session, login, request: 'r1', offer: OFFER })
          const leg = (given as { view: LegView }).view.leg
          const mine = follow(legs, tenant, login, leg)
          const [made] = await within('the made session', upstream.made, seen => seen.length > 0)
          if (made === undefined) throw new Error('no session was made')
          expect(subjects).toEqual([{ voice: null, instructions: FRONT }])
          const sent = (made.body as { session: { instructions: string } }).session.instructions
          const own = `${FRONT} ${PHRASE}`
          expect(sent.slice(-own.length)).toEqual(own)
          await within(
            'the leg connected',
            () => lastView(mine),
            view => view?.state === 'connected',
          )
          expect(await reminders(tree, session)).toEqual([])
          await upstream.hangUp(made.id)
          await within(
            'the loop selected back',
            () => selectionOf(tree, session),
            loop => loop === null,
          )
          expect(
            await within(
              'the note',
              () => reminders(tree, session),
              seen => seen.length > 0,
            ),
          ).toEqual([NOTE])

          mode.opener = 'veto'
          const refused = await createSession(tree, 'general-purpose')
          const again = await legs.offer({
            tenant,
            session: refused,
            login,
            request: 'r2',
            offer: OFFER,
          })
          const vetoedLeg = (again as { view: LegView }).view.leg
          const theirs = follow(legs, tenant, login, vetoedLeg)
          const entries = await within(
            'the vetoed round to end',
            () => historyOf(tree, refused),
            seen => seen.some(entry => entry.kind === 'run.terminal'),
          )
          const reply = entries.filter(entry => entry.kind === 'message.assistant').at(-1)
          expect(textsOf(reply?.payload).join('')).toContain(
            `The call was refused before it opened: ${REFUSAL}`,
          )
          expect(await selectionOf(tree, refused)).toBeNull()
          const ended = await within(
            'the vetoed leg ended',
            () => lastView(theirs),
            view => view?.state === 'ended',
          )
          expect([ended?.state, upstream.made().length]).toEqual(['ended', 1])
        },
      )
    },
  )
})

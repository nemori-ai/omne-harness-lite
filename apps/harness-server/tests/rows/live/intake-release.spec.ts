// @module-tag slow
// Starts the release tree with the live model open to the tenant, a double of the live upstream, and the test source
// test.ticker on live.intake-sources (C401, C402; AG-67). A member calls with the ticker on: each entry's text goes to
// the call as context and wakes no one; the session the call spawned gets the latest entries the source keeps, with
// their originals, in the one message of the next delegation; an entry that wakes goes at once. After the call ends
// the ticker is stopped and nothing more comes in.
import type { IntakeContent } from '@omne-harness/live-contract'
import { describe, expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { historyOf } from '../../support/release-tree.ts'
import { mediaClientOf, noisePng } from '../media-access/support.ts'
import { uploaded } from '../media-intake/support.ts'
import {
  childrenOf,
  createSession,
  follow,
  lastView,
  legsOf,
  loginText,
  OFFER,
  putSource,
  textOnly,
  ticker,
  TICKER,
  TIMEOUT,
  WAIT_MS,
  withUpstream,
  within,
} from './support.ts'

type Routed = Readonly<{ source: { name: string }; said: unknown }>
type Block = Readonly<{ text?: string; ref?: unknown }>
type Entry = Readonly<{ kind: string; payload: unknown }>

const EVERY_MS = 2100
const CARRY = 2
const ENTRIES = 20

const MESSAGE = 'A message from the agent of another session'

/** The messages another session's agent sent to this one, each as the words it reads and the originals with them. */
const arrivedIn = (entries: readonly Entry[]) =>
  entries
    .filter(entry => entry.kind === 'message.system_reminder')
    .map(
      entry => (entry.payload as { message?: { blocks?: readonly Block[] } }).message?.blocks ?? [],
    )
    .map(blocks => ({
      text: blocks.flatMap(block => (block.text === undefined ? [] : [block.text])).join('\n'),
      refs: blocks.flatMap(block => (block.ref === undefined ? [] : [block.ref])),
    }))
    .filter(message => message.text.includes(MESSAGE))
const runsIn = (entries: readonly Entry[], kind = 'run.started') =>
  entries.filter(entry => entry.kind === kind).length
const ticksIn = (text: string) =>
  [...text.matchAll(/^tick (\d+)$/gmu)].map(match => Number(match[1]))

describe('the input sources of a call on the release tree (C401, C402, AG-67)', () => {
  it(
    'tells the call each entry and wakes no one; the next delegation carries the latest the source keeps; an entry that wakes goes at once; after the call the ticker stops',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      await withUpstream(
        // The open call holds one model call of the tenant's share: with the shared default of one the session
        // spawned could not finish a round while the call is open.
        { script: textOnly, permission: 'bypass-permissions', unacknowledgedResults: 8 },
        async (tree, upstream) => {
          const { client, tenant: wire } = mediaClientOf(tree.port, tree.home)
          const contents: IntakeContent[] = []
          for (const name of ['ticker-even', 'ticker-odd']) {
            const ref = await uploaded(client, wire, name, noisePng(16, 12 + contents.length))
            const { storage, key, mediaType, bytes, digest } = ref
            contents.push({ storage, key, mediaType, bytes, digest })
          }
          const of = (n: number) => contents[n % 2]
          const tick = ticker(contents, EVERY_MS, CARRY)
          await putSource(tree, tick.source)
          const tenant = savedTenant(tree.home)
          const session = await createSession(tree, 'general-purpose')
          const login = await loginText(tree)
          const legs = legsOf(tree)
          expect(await legs.sources({ tenant, session })).toEqual({
            kind: 'sources',
            sources: [{ source: TICKER, label: 'Ticker', default: false, on: false }],
          })
          const given = await legs.offer({
            tenant,
            session,
            login,
            request: 'r1',
            offer: OFFER,
            sources: [TICKER],
          })
          const leg = (given as { view: { leg: { leg: string } } }).view.leg as never
          const mine = follow(legs, tenant, login, leg)
          await within(
            'the leg connected',
            () => lastView(mine),
            view => view?.state === 'connected',
          )
          const [made] = upstream.made()
          if (made === undefined) throw new Error('no session was made')
          const toldNow = () =>
            (upstream.made()[0]?.heard ?? [])
              .filter(message => message['type'] === 'session.thinking.append')
              .map(message => message['content'])
          const routedOf = async (from: string) =>
            (await historyOf(tree, from))
              .filter(entry => entry.kind === 'intake.routed')
              .map(entry => entry.payload as Routed)
              .filter(routed => routed.source.name === 'live.intake')
          const [child] = await within(
            'the spawned session',
            () => childrenOf(tree, session),
            seen => seen.length === 1,
          )
          const back = async () => (await historyOf(tree, String(child))) as readonly Entry[]
          await within('the call told the first entry', toldNow, told => told.length > 0)
          await within(
            'the spawned session answered its brief',
            back,
            seen => runsIn(seen, 'run.terminal') === 1,
          )
          const told = await within(
            `the call told ${String(ENTRIES)} entries`,
            toldNow,
            seen => seen.length >= ENTRIES,
            ENTRIES * EVERY_MS + WAIT_MS,
          )
          expect(told.slice(0, 3)).toEqual(['tick 1', 'tick 2', 'tick 3'])
          const [first] = await routedOf(session)
          expect(first?.said).toEqual({
            source: TICKER,
            text: 'tick 1',
            contents: [of(1)],
            carry: CARRY,
          })
          const quiet = await back()
          expect([runsIn(quiet), arrivedIn(quiet)]).toEqual([1, []])

          upstream.say(made.id, {
            type: 'session.delegation.created',
            offset_ms: 900,
            delegation: { id: 'd1' },
          })
          const [handed] = await within(
            'the delegation in the spawned session',
            async () => arrivedIn(await back()),
            seen => seen.length > 0,
          )
          const kept = ticksIn(handed?.text ?? '')
          expect(handed?.text).toContain(['d1', ...kept.map(n => `tick ${String(n)}`)].join('\n'))
          expect(kept).toEqual([kept[0], Number(kept[0]) + 1])
          expect(Number(kept[0])).toBeGreaterThanOrEqual(ENTRIES - 1)
          expect(handed?.refs).toEqual(kept.map(of))
          await within('the round of the delegation', back, seen => runsIn(seen) === 2)

          tick.wakeNext()
          const arrived = await within(
            'the entry that wakes in the spawned session',
            async () => arrivedIn(await back()),
            seen => seen.length > 1,
          )
          const woke = ticksIn(arrived[1]?.text ?? '')
          expect(arrived[1]?.text).toContain(woke.map(n => `tick ${String(n)}`).join('\n'))
          expect(Number(woke[0])).toBeGreaterThan(Number(kept[1]))
          expect(woke.slice(1).every(n => n > Number(kept[1]) && n < Number(woke[0]))).toBe(true)
          expect(arrived[1]?.refs).toEqual([...woke.slice(1), Number(woke[0])].map(of))
          await new Promise(resolve => setTimeout(resolve, 3 * EVERY_MS))
          const after = await back()
          expect([arrivedIn(after).length, runsIn(after)]).toEqual([2, 3])

          await upstream.hangUp(made.id)
          await within(
            'the leg ended',
            () => lastView(mine),
            view => view?.state === 'ended',
          )
          await within(
            'the ticker stopped',
            () => tick.counts.stopped,
            stopped => stopped === 1,
          )
          const [emitted, routed] = [tick.counts.emitted, (await routedOf(session)).length]
          await new Promise(resolve => setTimeout(resolve, 3 * EVERY_MS))
          expect([tick.counts.emitted, (await routedOf(session)).length]).toEqual([emitted, routed])
        },
      )
    },
  )
})

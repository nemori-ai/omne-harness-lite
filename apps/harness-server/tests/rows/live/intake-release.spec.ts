// @module-tag slow
// Starts the release tree with the live model open to the tenant, a double of the live upstream, and the test source
// test.ticker on live.intake-sources (C401, C402). A member calls with the ticker on: each entry's text goes to the
// call as context, the entry with its original to the session the call spawned, and both are in the anchor's log.
// After the call ends the ticker is stopped and nothing more comes in.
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
  withUpstream,
  within,
} from './support.ts'

type Routed = Readonly<{ source: { name: string }; said: unknown }>
type Blocks = Readonly<{ message?: { blocks?: readonly Readonly<{ ref?: unknown }>[] } }>

const EVERY_MS = 2500

describe('the input sources of a call on the release tree (C401, C402)', () => {
  it(
    'gives the text of an entry to the call and the entry with its original to the spawned session, both in the log; after the call the ticker stops',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      await withUpstream(
        { script: textOnly, permission: 'bypass-permissions' },
        async (tree, upstream) => {
          const { client, tenant: wire } = mediaClientOf(tree.port, tree.home)
          const ref = await uploaded(client, wire, 'ticker-picture', noisePng(16, 12))
          const { storage, key, mediaType, bytes, digest } = ref
          const content: IntakeContent = { storage, key, mediaType, bytes, digest }
          const tick = ticker(content, EVERY_MS)
          await putSource(tree, tick.source)
          const tenant = savedTenant(tree.home)
          const session = await createSession(tree, 'coding')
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
          const told = await within(
            'the call told the first entry',
            () =>
              (upstream.made()[0]?.heard ?? [])
                .filter(message => message['type'] === 'session.thinking.append')
                .map(message => message['content']),
            contents => contents.length > 0,
          )
          expect(told[0]).toEqual('tick 1')
          const routedOf = async (of: string) =>
            (await historyOf(tree, of))
              .filter(entry => entry.kind === 'intake.routed')
              .map(entry => entry.payload as Routed)
              .filter(routed => routed.source.name === 'live.intake')
          const [first] = await routedOf(session)
          expect(first?.said).toEqual({
            source: TICKER,
            text: 'tick 1',
            contents: [content],
            carry: 1,
          })
          const [child] = await within(
            'the spawned session',
            () => childrenOf(tree, session),
            seen => seen.length === 1,
          )
          const refs = await within(
            'the original in the spawned session',
            async () =>
              (await historyOf(tree, String(child))).flatMap(entry =>
                ((entry.payload as Blocks).message?.blocks ?? []).flatMap(block =>
                  block.ref === undefined ? [] : [block.ref],
                ),
              ),
            seen => seen.length > 0,
          )
          expect(refs[0]).toEqual(content)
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

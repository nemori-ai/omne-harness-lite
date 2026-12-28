// @module-tag slow
// Starts the release tree with the live model open to the tenant and a double of the live upstream (C10). A tenant
// publishes a Plugin whose input source of a call hands entries in through the port `intake` from its pull, and writes
// what the port answered into the session through its own session source: taken once for one request, too fast with
// how long to wait, and refused for a source another put and for an entry of no shape.
import { describe, expect, it } from 'vitest'
import {
  pluginServerKey,
  type PluginServerService,
} from '../../../src/rows/plugin-server/service.ts'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { historyOf, pollUntil } from '../../support/release-tree.ts'
import {
  createSession,
  follow,
  frontSession,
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

const SOURCE = 'notes.screen'
const SAID = 'notes.said'

const MANIFEST = JSON.stringify({
  schema: 1,
  name: 'notes',
  summary: 'Hands what the screen shows into a call.',
  server: {
    needs: ['sessions', 'intake'],
    members: [
      {
        point: 'session.input-sources',
        key: SAID,
        data: { name: SAID, label: 'Said', accepts: { subject: 'member' }, wake: 'as-requested' },
      },
      { point: 'live.intake-sources', key: SOURCE, module: 'source.js', export: 'source' },
    ],
  },
})

const CODE = `export function source() {
  return {
    name: '${SOURCE}',
    label: 'Screen',
    enabled: false,
    async pull({ cursor, session, ports }) {
      if (cursor !== null) return { cursor }
      const give = (source, text, request) => ports.intake.give({ source, session, entry: { text }, request })
      const said = answer => answer.outcome + (answer.reason ? ' ' + answer.reason : '')
      const answers = [
        await give('${SOURCE}', 'the build is green', 'g-1'),
        await give('${SOURCE}', 'the build is green', 'g-1'),
        await give('${SOURCE}', 'a second one', 'g-2'),
        await give('${TICKER}', 'not mine', 'g-3'),
        await give('${SOURCE}', '', 'g-4'),
      ]
      await ports.sessions.send({ source: '${SAID}', session, text: answers.map(said).join(' | '), request: 'r-1' })
      return { cursor: 1 }
    },
  }
}
`

type Entry = Readonly<{ kind: string; payload: unknown }>
type Routed = Readonly<{ source: { name: string }; said?: unknown }>
const REF = { storage: 'local', key: 'k', mediaType: 'image/png', bytes: '1', digest: 'sha256:aa' }

describe('the port intake on the release tree (C10)', () => {
  it(
    'a tenant Plugin hands an entry in at once as the member in the call: once for one request, too fast within the interval, refused for a source it did not put and for no entry',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      await withUpstream(
        { script: textOnly, permission: 'bypass-permissions' },
        async (tree, upstream) => {
          const tenant = savedTenant(tree.home)
          await putSource(tree, ticker([REF], 60_000).source)
          const made = await uploadPlugin(tree.clients.assets, tenantOf(tenant), 'notes', {
            'plugin.json': MANIFEST,
            'source.js': CODE,
          })
          expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
          await pollUntil(
            'notes to load for its tenant',
            () =>
              (tree.scope.get(pluginServerKey) as PluginServerService).states(tenant)?.get('notes'),
            state => state?.kind === 'loaded',
          )
          const session = await createSession(tree, 'general-purpose')
          const login = await loginText(tree)
          const legs = legsOf(tree)
          const given = await legs.offer({
            tenant,
            session,
            login,
            request: 'r1',
            offer: OFFER,
            sources: [SOURCE],
          })
          const leg = (given as { view: { leg: { leg: string } } }).view.leg as never
          const mine = follow(legs, tenant, login, leg)
          await within(
            'the leg connected',
            () => lastView(mine),
            view => view?.state === 'connected',
          )
          const read = async () =>
            [
              ...(await historyOf(tree, frontSession(tree, leg))),
              ...(await historyOf(tree, session)),
            ] as readonly Entry[]
          const routedOf = (entries: readonly Entry[], name: string) =>
            entries
              .filter(entry => entry.kind === 'intake.routed')
              .map(entry => entry.payload as Routed)
              .filter(routed => routed.source.name === name)
          const entries = await within(
            'what the port answered, written into the session',
            read,
            seen => routedOf(seen, SAID).length > 0,
          )
          const report =
            /done \| done \| refused too-fast: wait (\d+) ms \| refused not-its-source: test\.ticker is not a source notes put on live\.intake-sources \| refused invalid: the entry has neither text nor contents/u.exec(
              JSON.stringify(entries),
            )
          expect(report, JSON.stringify(entries).slice(-1500)).not.toBeNull()
          const wait = Number(report?.[1])
          expect(wait > 0 && wait <= 2000, String(wait)).toBe(true)
          expect(routedOf(entries, 'live.intake').map(routed => routed.said)).toEqual([
            { source: SOURCE, text: 'the build is green', carry: 1 },
          ])
          const [call] = upstream.made()
          if (call === undefined) throw new Error('no session was made')
          await upstream.hangUp(call.id)
          await within(
            'the leg ended',
            () => lastView(mine),
            view => view?.state === 'ended',
          )
        },
      )
    },
  )
})

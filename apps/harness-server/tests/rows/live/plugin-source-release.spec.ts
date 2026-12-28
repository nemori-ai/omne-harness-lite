// @module-tag slow
// Starts the release tree with the live model open to the tenant and a double of the live upstream. A tenant publishes a
// Plugin whose input source of a call sends, from its pull, an input of the Plugin's own session source through the port
// `sessions`. That source takes members alone, so the send is done only when the pull runs as the member who pressed
// call in the tenant, not as Live.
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
  textOnly,
  TIMEOUT,
  withUpstream,
  within,
} from './support.ts'

const SOURCE = 'notes.ticker'
const SAID = 'notes.said'

const MANIFEST = JSON.stringify({
  schema: 1,
  name: 'notes',
  summary: 'Tells the session what a call heard.',
  server: {
    needs: ['sessions'],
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
    label: 'Ticker',
    enabled: false,
    async pull({ cursor, session, ports }) {
      if (cursor !== null) return { cursor }
      const sent = await ports.sessions.send({ source: '${SAID}', session, text: 'heard in the call', request: 'r-1' })
      return { entry: { text: 'sent: ' + sent.outcome + (sent.reason ? ' ' + sent.reason : '') }, cursor: 1 }
    },
  }
}
`

type Entry = Readonly<{ kind: string; payload: unknown }>
type Routed = Readonly<{ source: { name: string; entry?: string }; said?: unknown }>

describe("a tenant Plugin's input source of a call", () => {
  it(
    'pulls as the member who pressed call in the tenant: its port sends an input of a source that takes members alone',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      await withUpstream(
        { script: textOnly, permission: 'bypass-permissions' },
        async (tree, upstream) => {
          const tenant = savedTenant(tree.home)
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
          const routed = async () =>
            (
              [
                ...(await historyOf(tree, frontSession(tree, leg))),
                ...(await historyOf(tree, session)),
              ] as readonly Entry[]
            )
              .filter(entry => entry.kind === 'intake.routed')
              .map(entry => entry.payload as Routed)
          const seen = await within(
            'the entry of the source and the input it sent',
            routed,
            all =>
              all.some(each => each.source.name === SAID) &&
              all.some(each => each.source.name === 'live.intake'),
          )
          expect([
            seen.find(each => each.source.name === 'live.intake')?.said,
            seen.filter(each => each.source.name === SAID).map(each => each.source.entry),
          ]).toEqual([{ source: SOURCE, text: 'sent: done', carry: 1 }, ['login']])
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

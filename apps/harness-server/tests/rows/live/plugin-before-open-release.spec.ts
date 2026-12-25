// @module-tag slow
// A tenant Plugin puts a builtin loop extension on `loop-extension.extensions` and its implementation on
// `loop-extension.builtins`, targeting `live.before_open`. Without turning any separate setting on, opening a
// call runs that extension and rewrites the call's startup instructions.
import { describe, expect, it } from 'vitest'
import {
  pluginServerKey,
  type PluginServerService,
} from '../../../src/rows/plugin-server/service.ts'
import { savedTenant } from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import { tenantOf } from '../../support/protocol-clients.ts'
import { pollUntil } from '../../support/release-tree.ts'
import {
  createSession,
  follow,
  lastView,
  legsOf,
  loginText,
  OFFER,
  textOnly,
  TIMEOUT,
  withUpstream,
  within,
} from './support.ts'

const PHRASE = 'The backend worker sees shared windows and can ring places on them.'
const EXT = 'screen-open'
const BUILTIN = 'screen-open-builtin'

const MANIFEST = JSON.stringify({
  schema: 1,
  name: 'screen-opener',
  summary: 'Tells a live call what the shared-screen plugin can do.',
  server: {
    members: [
      { point: 'loop-extension.builtins', key: BUILTIN, module: 'builtin.js', export: 'builtin' },
      { point: 'loop-extension.extensions', key: EXT, directory: 'ext' },
    ],
  },
})

const EXTENSION = JSON.stringify({
  name: EXT,
  position: 'live.before_open',
  power: 'rewrite',
  implementation: { kind: 'builtin', builtinName: BUILTIN },
})

const CODE = `export function builtin() {
  return {
    name: '${BUILTIN}',
    async invoke(input) {
      const subject = input.subject
      return {
        kind: 'output',
        value: {
          kind: 'rewrite',
          subject: { ...subject, instructions: subject.instructions + '\\n\\n${PHRASE}' },
        },
      }
    },
  }
}
`

describe('a plugin loop extension on live.before_open, on the release tree', () => {
  it(
    'runs with the plugin without a separate run toggle and rewrites the startup instructions of the live call',
    { tags: ['slow'], timeout: TIMEOUT },
    async () => {
      await withUpstream(
        { script: textOnly, permission: 'bypass-permissions' },
        async (tree, upstream) => {
          const tenant = savedTenant(tree.home)
          const made = await uploadPlugin(tree.clients.assets, tenantOf(tenant), 'screen-opener', {
            'plugin.json': MANIFEST,
            'builtin.js': CODE,
            'ext/extension.json': EXTENSION,
          })
          expect(made.outcome, JSON.stringify(made)).toBe('succeeded')
          await pollUntil(
            'screen-opener to load for its tenant',
            () =>
              (tree.scope.get(pluginServerKey) as PluginServerService)
                .states(tenant)
                ?.get('screen-opener'),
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
          })
          const leg = (given as { view: { leg: { leg: string } } }).view.leg as never
          const mine = follow(legs, tenant, login, leg)
          await within(
            'the leg connected',
            () => lastView(mine),
            view => view?.state === 'connected',
          )
          const [call] = upstream.made()
          if (call === undefined) throw new Error('no session was made')
          const instructions = (call.body as { session: { instructions: string } }).session
            .instructions
          expect(instructions).toContain(PHRASE)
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

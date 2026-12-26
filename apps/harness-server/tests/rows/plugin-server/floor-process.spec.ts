// @module-tag slow
import { join } from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import {
  freePort,
  newScratch,
  operatorLayer,
  runOmne,
  savedTenant,
  startServer,
  writeOperator,
  type Scratch,
  type ServerHandle,
} from '../../r9/support.ts'
import { uploadPlugin } from '../../support/plugin-packages.ts'
import {
  originOf,
  protocolClients,
  savedCredentials,
  tenantOf,
} from '../../support/protocol-clients.ts'
import { registerAndLogin, type Cli } from '../session-diagnostics/support.ts'

const CREDENTIAL = 'erin-pw-FLOOR-41d9'
const MANIFEST = JSON.stringify({
  schema: 1,
  name: 'tidy',
  summary: 'A protocol of its own.',
  server: {
    members: [{ point: 'access.protocols', key: 'tidy/v1', module: 'protocol.js', export: 'make' }],
  },
})
const WORKS = `export const make = () => ({
  contract: { name: 'tidy', major: 1, operations: { ping: { effect: 'read', limit: 'small', body: { kind: 'object', fields: {} }, result: { kind: 'text' } } } },
  handlers: { ping: async () => ({ outcome: 'succeeded', body: 'pong' }) },
})
`
/** Loading this one would take the whole server down if its code ran in the process. */
const DOWN = `process.exit(7)\n${WORKS}`

let scratch: Scratch | undefined
let server: ServerHandle | undefined

afterEach(async () => {
  await server?.kill()
  scratch?.remove()
  server = undefined
  scratch = undefined
})

describe('a tenant plugin cannot take the server down (PL-I35)', () => {
  it(
    'a plugin whose code tries to end the process while it loads: the server stays up and serves, the plugin is not in effect and says why; a new version is loaded',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      scratch = newScratch('plugin-floor-')
      const port = await freePort()
      const operatorPath = join(scratch.base, 'operator.json')
      writeOperator(operatorPath, operatorLayer({ storageRoot: scratch.storageRoot, port }))
      server = await startServer({ stateRoot: scratch.stateRoot, operatorPath, port })
      const home = join(scratch.base, 'home-erin')
      const cli: Cli = (args, credential) =>
        runOmne({
          args: [...args],
          home,
          server: originOf(port),
          cwd: scratch!.base,
          ...(credential === undefined ? {} : { credential }),
        })
      await registerAndLogin(cli, 'erin', CREDENTIAL)
      const session = await cli([
        'create-session',
        '--definition',
        'general-purpose',
        '--model',
        'anthropic/claude-sonnet-5.6',
      ])
      expect(session.status, session.stderr).toBe(0)
      const tenant = tenantOf(savedTenant(home))
      const assets = () => protocolClients(originOf(port), savedCredentials(home)).assets

      const made = await uploadPlugin(assets(), tenant, 'tidy', {
        'plugin.json': MANIFEST,
        'protocol.js': DOWN,
      })
      expect(made.outcome).toBe('succeeded')
      const said = async () => {
        const read = await assets()['describe-asset']({ tenant, category: 'plugin', name: 'tidy' })
        return read.outcome === 'succeeded'
          ? JSON.stringify(read.body.effect ?? null)
          : read.outcome
      }
      const reported = Date.now() + 30_000
      while (!(await said()).includes('process is not defined') && Date.now() < reported)
        await new Promise(resolve => setTimeout(resolve, 200))
      expect(await said()).toContain('ReferenceError: process is not defined')

      const fixed = await uploadPlugin(
        assets(),
        tenant,
        'tidy',
        { 'plugin.json': MANIFEST, 'protocol.js': WORKS },
        'up-tidy-2',
      )
      expect(fixed.outcome).toBe('succeeded')
      const ping = async () => {
        const reply = await fetch(`${originOf(port)}/api/tidy/v1/ping`, {
          method: 'POST',
          headers: {
            'content-type': 'application/json',
            authorization: `Bearer ${savedCredentials(home)().proof}`,
            'omne-acting-tenant': savedTenant(home),
            'omne-message-id': `m-${Math.random()}`,
          },
          body: '{}',
        })
        return [reply.status, await reply.text()] as const
      }
      const loaded = Date.now() + 30_000
      while ((await ping())[0] !== 200 && Date.now() < loaded)
        await new Promise(resolve => setTimeout(resolve, 200))
      expect(await ping()).toEqual([200, expect.stringContaining('pong')])
      const exits = await Promise.race([
        server.exited,
        new Promise(resolve => setTimeout(() => resolve('up'), 2000)),
      ])
      expect(exits).toBe('up')
    },
  )
})

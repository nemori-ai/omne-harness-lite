// #2688: the operations of the released protocols that are a person's own decision. The code of a plugin is lent a client
// that does not send them, so an operation that decides for a person belongs here.
import type { Context } from '@deepseek-ai/cordis'
import { connectionPlugin, defineProtocolClient } from '@omne-harness/client-assembly/cordis'
import { installOn } from '@omne-harness/plugin-ui'
import { accessProtocol, type ProtocolContract } from '@omne-harness/public-contract'
import type { Transport } from '@omne-harness/sdk/core'
import { RENDER_POINT, definePart } from '@omne-harness/shell-contract'
import { ReferenceShell, startShellOf } from '@omne-harness/shell-contract/testing'
import { expect, it } from 'vitest'
import { domainProtocols } from '../src/shared/protocols.ts'

const nameOf = ({ name, major }: ProtocolContract) => `${name}/v${String(major)}`
const FOR_A_PERSON = [
  'assets/v1/clear-setting',
  'assets/v1/set-setting',
  'drbs/v2/adjust',
  'drbs/v2/attach',
  'drbs/v2/detach',
  'drbs/v2/do',
  'drbs/v2/leave',
  'drbs/v2/make-main',
  'drbs/v2/replace',
  'drbs/v2/set-read-only',
  'drbs/v2/use',
  'human-intervention/v3/submit-form',
  'human-intervention/v3/submit-reply',
  'identity/v1/begin-account-binding',
  'identity/v1/delegate-login',
  'identity/v1/remove-account-binding',
  'im/v1/remove-brief',
  'im/v1/write-brief',
  'session/v3/select-resource',
]
const LIMITS = {
  maxBytes: 65_536,
  maxDepth: 16,
  maxItems: 1_024,
  maxMembers: 64,
  maxStringLength: 1_024,
  maxNumberLength: 32,
}

/** A connection to a server that serves every released protocol, and counts what it is sent. */
function serving(sent: string[]): Transport {
  const protocols = domainProtocols.map(({ name, major }) => ({ name, major }))
  const all = accessProtocol.observations.availability.frame.write(
    { kind: 'snapshot', revision: 1, protocols, conflicts: [] },
    LIMITS,
  )
  if (!all.ok) throw new Error('a frame outside access/v1')
  return {
    async call(request) {
      sent.push(request.operation)
      return { kind: 'answered', outcome: 'unavailable', body: undefined } as never
    },
    async *observe(request) {
      yield all.value
      await new Promise(resolve => request.signal.addEventListener('abort', resolve))
      return { kind: 'aborted' }
    },
  }
}

type Port = Readonly<Record<string, (body: unknown) => Promise<unknown>>>

it('只有人能亲手做的操作是这几个，借给 Plugin 代码的客户端一个也不发，别的都不拦', async () => {
  const sent: string[] = []
  const refused: string[] = []
  const send = definePart<{ label: string }>({
    name: 'notes.send',
    label: 'send',
    summary: 'send',
    depths: ['render'],
  })
  const { root } = await startShellOf(ReferenceShell)
  await root.plugin(
    connectionPlugin({
      transport: serving(sent),
      login: { state: () => 'signed-out', subscribe: () => () => undefined },
    }),
  )
  for (const protocol of domainProtocols) await root.plugin(defineProtocolClient(protocol))
  for (let turn = 0; turn < 50; turn += 1) await new Promise(resolve => setImmediate(resolve))

  await root.plugin({
    name: 'notes-ui',
    inject: ['shell'],
    apply: (ctx: Context) => void send.declare(ctx.shell),
  })
  let ports: Readonly<Record<string, Port>> = {}
  let installed: unknown
  await root.plugin({
    name: 'loader',
    inject: ['shell'],
    async apply(ctx: Context) {
      installed = await installOn(
        ctx.shell,
        {
          name: 'clicker',
          version: 'v1',
          needs: domainProtocols.map(nameOf),
          members: [{ point: RENDER_POINT, key: send.name, module: 'send.js', export: 'send' }],
        },
        [],
        {
          given: {},
          load: async () => ({
            send(given: { ports: typeof ports }) {
              ports = given.ports
              return () => null
            },
          }),
        },
        target => refused.push(target),
      )
    },
  })
  expect(installed).toMatchObject({ kind: 'installed' })

  const denied: string[] = []
  let others = 0
  for (const protocol of domainProtocols)
    for (const operation of Object.keys(protocol.operations)) {
      const before = sent.length
      const answer = await ports[nameOf(protocol)]![operation]!({}).catch(() => 'not written')
      if (JSON.stringify(answer) !== '{"outcome":"denied"}') others += 1
      else {
        denied.push(`${nameOf(protocol)}/${operation}`)
        expect(sent).toHaveLength(before)
      }
    }
  expect(denied.sort()).toEqual(FOR_A_PERSON)
  expect(refused.filter(target => FOR_A_PERSON.includes(target)).sort()).toEqual(FOR_A_PERSON)
  expect(others).toBeGreaterThan(100)
  await root.fiber.dispose()
})

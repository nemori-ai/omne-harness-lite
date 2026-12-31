import { Context } from '@deepseek-ai/cordis'
import type { AccessContribution } from '@omne-harness/access-cordis-contract'
import { AccessRegistryService } from '@omne-harness/access-cordis-contract/cordis'
import { createAgentAccessPlugin } from '@omne-harness/agent-access/cordis'
import { agentProtocol, type AgentProtocol } from '@omne-harness/agent-protocol'
import { expect, it } from 'vitest'
import { loopWorld, openOf } from './fixtures/loops.ts'
import { TENANT, bodyOf, world } from './fixtures/world.ts'

const cordisEntry = await import('@omne-harness/agent-access/cordis')

class RecordingRegistry extends AccessRegistryService {
  readonly mounted: AccessContribution<AgentProtocol>[] = []
  mount(contribution: never): void {
    this.ctx.effect(() => {
      this.mounted.push(contribution)
      return () => undefined
    }, 'test.mount')
  }
}

const call = { principal: {}, messageId: 'm-1', signal: new AbortController().signal } as never

it('the cordis entry gives the plugin factory and nothing else at run time', () => {
  const cordis = cordisEntry as Record<string, unknown>
  expect(Object.keys(cordis)).toEqual(['createAgentAccessPlugin'])
})

it('mounts agent/v1 and takes the definitions and the loops at each call, so the protocol stays while they are away', async () => {
  const w = world()
  const l = loopWorld()
  const root = new Context()
  await root.plugin(RecordingRegistry)
  const asked: Context[] = []
  await root.plugin(
    createAgentAccessPlugin({
      principals: () => w.principals,
      definitions: ctx => {
        asked.push(ctx)
        return w.definitions()
      },
      loops: ctx => {
        asked.push(ctx)
        return l.loops()
      },
    }),
  )
  const registry = root.get('accessRegistry') as unknown as RecordingRegistry
  expect(registry.mounted).toHaveLength(1)
  const contribution = registry.mounted[0]!
  expect(contribution.protocol).toBe(agentProtocol)
  expect(Object.keys(contribution.operations)).toEqual([
    'read-agent-definition',
    'list-agent-definitions',
    'read-session-loop',
  ])
  expect(Object.keys(contribution.observations)).toEqual(['observe-session-loop'])
  expect(asked).toHaveLength(0)
  const body = bodyOf({ tenant: TENANT, name: 'coding' })
  w.state.present = false
  expect(await contribution.operations['read-agent-definition'](call, body)).toEqual({
    outcome: 'basis-unavailable',
  })
  w.state.present = true
  expect(await contribution.operations['read-agent-definition'](call, body)).toMatchObject({
    outcome: 'succeeded',
  })
  expect(asked).toHaveLength(2)
  l.state.present = false
  expect(await contribution.operations['read-session-loop'](call, openOf())).toEqual({
    outcome: 'basis-unavailable',
  })
  l.state.present = true
  expect(await contribution.operations['read-session-loop'](call, openOf())).toMatchObject({
    outcome: 'succeeded',
  })
  const watching = { ...(call as object), revision: 2 } as never
  expect(await contribution.observations['observe-session-loop'](watching, openOf())).toMatchObject(
    { outcome: 'succeeded' },
  )
  expect(asked).toHaveLength(5)
})

it('is named agent-access and waits for the access registry before it mounts anything', async () => {
  const w = world()
  const root = new Context()
  const plugin = createAgentAccessPlugin({
    principals: () => w.principals,
    definitions: () => w.definitions(),
    loops: () => undefined,
  })
  expect(plugin.name).toBe('agent-access')
  expect(plugin.inject).toEqual(['accessRegistry'])
  root.plugin(plugin)
  await root.plugin(RecordingRegistry)
  const registry = root.get('accessRegistry') as unknown as RecordingRegistry
  await new Promise(resolve => setImmediate(resolve))
  expect(registry.mounted).toHaveLength(1)
})

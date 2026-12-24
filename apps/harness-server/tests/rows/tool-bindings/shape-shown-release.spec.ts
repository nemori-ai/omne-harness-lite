// @module-tag slow
// What the owner declared is what the asker reads: the shape as a type declaration, how to try one, and
// a deeper place by path (C101, C109). A data point whose own example fits is open, not "closed".
//
// It asks the tool the way the binding does, without a Run: on this tree a Run that calls a tool never
// reaches its terminal (the plan's out-of-circle findings), and that defect is not this one.
import { callFailureText } from '@omne-harness/tool-contract/provider'
import { CATALOG, deployment, list, type Contract } from '@omne-harness/dynamis'
import { dynamisKey, type DynamisService } from '@omne-harness/dynamis-cordis/cordis'
import { answerExtensionPoints, attachExtensionSight } from '@omne-harness/plugin-tools'
import { describe, type Shape } from '@omne-harness/shape'
import { createExtensionSights } from '../../../src/rows/tool-bindings/extension-points.ts'
import { expect, it } from 'vitest'
import { savedTenant } from '../../r9/support.ts'
import { onReleaseTree, toolCallsByRequest } from '../../support/release-tree.ts'

const contractsOf = (registry: ReturnType<DynamisService['registry']>): readonly Contract[] => {
  const listing = list(registry, CATALOG, null, deployment)
  return listing.kind === 'read' ? listing.items.map(({ entry }) => entry.item as Contract) : []
}

it(
  'every point that declares a shape shows it, with how to try one',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const service = tree.scope.get(dynamisKey) as DynamisService
      const contracts = contractsOf(service.registry())
      expect(contracts.length, 'the catalog is read').toBeGreaterThan(40)
      const withShape = contracts.filter(contract => contract.item.shape !== undefined)
      expect(withShape.length, 'the points declare shapes').toBeGreaterThan(40)

      const sights = createExtensionSights({
        registry: () => service.registry(),
        reportsOf: async () => undefined,
        onChanged: () => () => undefined,
        process: 'test',
      })
      const sight = sights.of(savedTenant(tree.home))
      const controller = new AbortController()
      attachExtensionSight({ context: { signal: controller.signal } } as never, sight)

      const hidden: string[] = []
      const noTrial: string[] = []
      const rawObject: string[] = []
      for (const contract of withShape) {
        const answer = await answerExtensionPoints(
          { command: 'show', params: { name: contract.name } } as never,
          { signal: controller.signal },
        )
        const text =
          'ok' in answer ? answer.ok : callFailureText('OmneExtensionPoints', answer.failure)
        if (text.includes('[object Object]')) rawObject.push(contract.name)
        const lines = describe(contract.item.shape as Shape, { depth: 2 })
        if (!lines.some(line => text.includes(line)))
          hidden.push(`${contract.name}: none of ${lines.slice(0, 2).join(' | ')}`)
        if (!text.includes('how to try one:')) noTrial.push(`${contract.name}: no trial`)
      }
      const portsAnswer = await answerExtensionPoints(
        { command: 'show', params: { name: 'plugin.ports.sessions.send' } } as never,
        { signal: controller.signal },
      )
      const sendText =
        'ok' in portsAnswer
          ? portsAnswer.ok
          : callFailureText('OmneExtensionPoints', portsAnswer.failure)
      expect(sendText, 'a lent port method is shown by path').toContain('sessions.send')
      expect(sendText).not.toContain('[object Object]')
      sights.close()
      expect(rawObject, 'no answer prints [object Object]').toEqual([])
      expect(hidden, 'a shape the asker cannot read is not a declaration').toEqual([])
      expect(noTrial, 'how to try one is declared and not shown').toEqual([])
    })
    expect(exitCode).toBe(0)
  },
)

it(
  'a deeper place is asked for by path, and an open data point is not called closed',
  { tags: ['slow'], timeout: 300_000 },
  async () => {
    const exitCode = await onReleaseTree({ script: toolCallsByRequest(() => []) }, async tree => {
      const service = tree.scope.get(dynamisKey) as DynamisService
      const sights = createExtensionSights({
        registry: () => service.registry(),
        reportsOf: async () => undefined,
        onChanged: () => () => undefined,
        process: 'test',
      })
      const sight = sights.of(savedTenant(tree.home))
      const controller = new AbortController()
      attachExtensionSight({ context: { signal: controller.signal } } as never, sight)
      const ask = async (params: object): Promise<string> => {
        const answer = await answerExtensionPoints({ command: 'show', params } as never, {
          signal: controller.signal,
        })
        return 'ok' in answer ? answer.ok : callFailureText('OmneExtensionPoints', answer.failure)
      }

      const whole = await ask({ name: 'session.input-sources' })
      expect(whole, 'the point is open to plugins: it takes data members').not.toContain(
        'plugins: closed',
      )
      const place = await ask({ name: 'session.input-sources/accepts' })
      expect(place, 'one place, by path').toContain('accepts')
      expect(place, 'the two ways to send, written out').toContain('"member"')
      expect(await ask({ name: 'session.input-sources.accepts' }), 'dots walk the same path').toBe(
        place,
      )
      const missing = await ask({ name: 'session.input-sources/no-such-field' })
      expect(missing, 'a path that is not there says so').toContain('no place of this name')
      expect(missing, 'and names the places there are').toContain('accepts')
      sights.close()
    })
    expect(exitCode).toBe(0)
  },
)

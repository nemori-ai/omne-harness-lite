// @module-tag slow
// Starts the release tree: what holds an agent holds the work it sends out.
import { expect, it } from 'vitest'
import type { LoopExtensionDeclaration } from '@omne-harness/agent-contract'
import type { BuiltinExtensions } from '@omne-harness/loop-extension-contract'
import { agents, plan } from '../../support/planned-model.ts'
import { pollUntil } from '../../support/release-tree.ts'
import { registryAs, settled } from '../dispatch/release-support.ts'
import { READ, askingTree, readsA } from './release-support.ts'

const check = (name: string, power: 'veto' | 'observe'): LoopExtensionDeclaration => ({
  name,
  position: 'before_action',
  power,
  implementation: { kind: 'builtin', builtinName: name },
  onlyWhereNamed: true,
})
const isRead = (subject: object): boolean =>
  'original' in subject && JSON.stringify(subject.original).includes('"name":"Files"')
const BOUND = `permissionBounds: [{ capabilityId: ${READ.capabilityId}, enforcementKey: ${READ.enforcementKey}, allowedSet: [deny] }]`

it(
  'the bounds and the vetoing checks of a sender hold in the session it sends out and in the one that sends out, and its watching ones do not',
  { timeout: 420_000 },
  async () => {
    await askingTree(async ({ tree, tenant, agent, session, send }) => {
      const builtins = tree.scope.get('loopExtensionBuiltins') as BuiltinExtensions
      const watched: string[] = []
      builtins.register('gate', async input => ({
        kind: 'output',
        value: isRead(input.subject)
          ? { kind: 'veto', reason: 'the gate above says no' }
          : { kind: 'observed' },
      }))
      builtins.register('watch', async input => {
        watched.push(isRead(input.subject) ? 'Files' : 'other')
        return { kind: 'output', value: { kind: 'observed' } }
      })
      await tenant.publish(check('gate', 'veto'))
      await tenant.publish(check('watch', 'observe'))
      const names = (name: string) => `  - { category: loop-extension, name: ${name} }`
      await agent('plain')
      await agent('bounded', [BOUND])
      await tenant.hold('AgentDefinition', 'checked', {
        'AGENT.md': `---
name: checked
type: master
summary: Sends work out under its checks.
references:
  - { category: tool, name: Agents, resident: true }
${names('gate')}
${names('watch')}
---
You send work out.
`,
      })
      const sends = (name: string, instruction: string) => [
        agents('dispatch', { mode: 'delegate', agent: name, instruction }),
      ]
      const sentFrom = async (from: string) => {
        const registry = await registryAs(tree, from)
        const [sent] = await pollUntil('the dispatch', registry.made, all => all.length === 1)
        return { session: sent!.session, ...(await settled(tree, sent!.session)) }
      }

      const bounded = await session('bounded')
      await send(bounded, sends('plain', plan(readsA)))
      expect((await sentFrom(bounded)).results).toMatch(
        /a rule or a prohibition does not allow it/u,
      )

      const checked = await session('checked')
      await send(checked, sends('plain', plan(readsA, sends('plain', 'read it again'))))
      const first = await sentFrom(checked)
      expect(first.results).toContain('the gate above says no')
      expect(watched).not.toContain('Files')

      // Two levels down, the one in between names nothing of its own.
      const middle = await session('checked')
      await send(middle, sends('plain', plan(sends('plain', plan(readsA)))))
      const between = await sentFrom(middle)
      expect((await sentFrom(between.session)).results).toContain('the gate above says no')

      // The check is gone: work already sent out stops as its sender does, and says which.
      await tenant.setEnabled('gate', false)
      const again = await tree.cli(['create-session', '--definition', 'checked'])
      expect(again.stdout).toMatch(/gate.*disabled/u)

      const free = await session('plain')
      await send(free, sends('plain', plan(readsA)))
      expect((await sentFrom(free)).results).not.toContain('the gate above says no')
    })
  },
)

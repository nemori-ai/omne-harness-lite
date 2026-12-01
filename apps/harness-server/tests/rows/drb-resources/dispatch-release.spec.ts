// @module-tag slow
// Starts the release tree and holds an agent definition in a DRB.
import { describe, expect, it } from 'vitest'
import type { DrbServices } from '@omne-harness/drb-contract'
import { drbKey } from '@omne-harness/drb-cordis-contract/cordis'
import { drbTenantOf } from '../../../src/rows/drb-session/targets.ts'
import { onReleaseTree, toolCallsThenText } from '../../support/release-tree.ts'

describe('an agent definition as a member of a DRB, on the release tree', () => {
  it(
    'is ready when the tenant sees the definition, offers the three operations of Agents, follows the reports about it, and names no definition it cannot see',
    { tags: ['slow'], timeout: 300_000 },
    async () => {
      const exitCode = await onReleaseTree({ script: toolCallsThenText(() => []) }, async tree => {
        const services = tree.scope.get(drbKey) as DrbServices
        const { tenant, principal } = tree.registrar()
        const asker = { tenant: drbTenantOf(tenant)!, principal }
        const made = await services.manage.create(
          asker,
          { kind: 'person', principal: 'erin' },
          {
            title: 'poster',
            purpose: 'a test',
            scope: '',
            members: [
              {
                ref: { kind: 'dispatch.agent', identity: 'coding' },
                role: { name: 'coder', purpose: 'who writes the code' },
              },
            ],
            request: 'agent-member',
          },
        )
        if (made.kind !== 'done') throw new Error(JSON.stringify(made))
        const shown = await services.manage.show(asker, made.value.drb.id)
        if (shown.kind !== 'done') throw new Error(JSON.stringify(shown))
        const [member] = shown.value.members ?? []
        expect({
          availability: member?.availability,
          operations:
            member === undefined || 'unsupported' in member.operations
              ? member?.operations
              : member.operations.map(each => [each.name, each.effect]),
          changes: member?.changes,
        }).toEqual({
          availability: { state: 'ready' },
          operations: [
            ['dispatch', 'external'],
            ['show', 'internal'],
            ['withdraw', 'internal'],
          ],
          changes: {
            state: 'observable',
            source: 'dispatch.reports',
            filter: { scope: { kind: 'subject', equals: 'coding' } },
          },
        })

        const unseen = await services.manage.create(
          asker,
          { kind: 'person', principal: 'erin' },
          {
            title: 'nobody',
            purpose: 'a test',
            scope: '',
            members: [
              {
                ref: { kind: 'dispatch.agent', identity: 'no-such-definition' },
                role: { name: 'nobody', purpose: 'nobody' },
              },
            ],
            request: 'unseen-member',
          },
        )
        expect(unseen.kind === 'refused' ? unseen.refusal.code : unseen.kind).toBe(
          'member-not-found',
        )
      })
      expect(exitCode).toBe(0)
    },
  )
})

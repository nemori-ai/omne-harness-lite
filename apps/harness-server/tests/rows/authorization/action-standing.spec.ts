import { inProcessPrincipalAuthority } from '@omne-harness/identity'
import { describe, expect, it } from 'vitest'
import { TOOL_RELEASE_TENANT } from '../../../src/entry/tool-release.ts'
import type { ToolCallTargets } from '../../../src/entry/tool-action-resolution.ts'
import { actionStandingOf } from '../../../src/rows/authorization/action-standing.ts'
import type { ActionStandingPorts } from '../../../src/rows/authorization/standing-judgement.ts'
import type { ToolPermissionAction } from '../../../src/rows/authorization/current-tool-permission.ts'
import { okOf } from '../../entry/support.ts'

type ReleaseTargetReading = Awaited<ReturnType<ToolCallTargets['target']>>

const { issuer } = inProcessPrincipalAuthority()
const actor = okOf(issuer.issueSystem({ component: 'sessionWorkPrincipals' }), 'actor')
const work = { owner: 'session', work: 'one' }
const principal = okOf(
  issuer.issueActingForTenant({ actor, tenant: TOOL_RELEASE_TENANT, work }),
  'work',
)
const adoption = { owner: 'computer', name: 'Computer', revision: '1', digest: 'd' }
const evidence = { source: { owner: 'x', record: 'x', revision: '1', digest: 'd' } }

/** A tool one gate of which guards the call, and which says of the call what it lands on. */
function world(reading: ReleaseTargetReading, targeted: boolean) {
  const asked: ToolPermissionAction[] = []
  const gate = { key: 'use', title: 'Use', default: 'ask', ...(targeted && { targeted }) }
  const ports = {
    release: () => ({ kind: 'trusted', manifest: { consumer: {} } }),
    catalog: () => ({
      inspect: async () => ({ ok: { kind: 'available', definition: { adoption } } }),
    }),
    resolution: {
      resolve: async () => ({ ok: { kind: 'own', gate: { kind: 'gated', gate }, target: true } }),
    },
    targets: { target: async () => reading },
    rules: {
      revision: '1',
      rules: [{ id: 'use', tool: 'Computer', effect: 'allow' }],
    },
    admission: { check: async () => ({ kind: 'allowed', evidence }) },
    permission: {
      check: async (input: ToolPermissionAction) => {
        asked.push(input)
        return { kind: 'ask', evidence }
      },
    },
    declarations: () => [],
  } as unknown as ActionStandingPorts
  const who = { principal, tenant: TOOL_RELEASE_TENANT, execution: null }
  const call = { tool: 'Computer', command: 'open', params: { app: 'Notes' } }
  return { asked, standing: () => actionStandingOf(ports)(who, call) }
}
const NOTES = { kind: 'target', key: 'key.notes', rows: [] } as unknown as ReleaseTargetReading

describe('what a call would come to, where a gate tells one target from another', () => {
  it.each([
    ['its gate is judged at the target', NOTES, true, 'key.notes'],
    ['a gate that tells none apart is judged whole', NOTES, false, undefined],
  ] as const)('%s', async (_name, reading, targeted, target) => {
    const { asked, standing } = world(reading, targeted)
    expect(await standing()).toMatchObject({ stands: 'asks' })
    expect(asked.map(each => each.target)).toEqual([target])
  })

  it('is not known where the target cannot be read now, and nothing is judged without it', async () => {
    const { asked, standing } = world({ kind: 'unavailable', reason: 'timeout' }, true)
    expect(await standing()).toEqual({ stands: 'unavailable', gate: null })
    expect(asked).toEqual([])
  })
})

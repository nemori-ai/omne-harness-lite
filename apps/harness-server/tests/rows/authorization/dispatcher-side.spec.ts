import { inProcessPrincipalAuthority } from '@omne-harness/identity'
import type { GrantRef } from '@omne-harness/authorization'
import type { PermissionBasisRequest } from '@omne-harness/permissions'
import type { CarriedPermission, SessionId } from '@omne-harness/session-contract'
import { describe, expect, it } from 'vitest'
import type {
  ToolPermissionAction,
  ToolPermissionDecision,
} from '../../../src/rows/authorization/current-tool-permission.ts'
import {
  createDispatcherGrant,
  type DispatcherSidePorts,
} from '../../../src/rows/authorization/dispatcher-side.ts'
import { TOOL_RELEASE_TENANT } from '../../../src/entry/tool-release.ts'
import { sessionWorkOf } from '../../../src/rows/tool-runtime/session-work.ts'
import { okOf } from '../../entry/support.ts'

const { issuer } = inProcessPrincipalAuthority()
const actor = okOf(issuer.issueSystem({ component: 'sessionWorkPrincipals' }), 'actor')
const workOf = (work: string) =>
  okOf(
    issuer.issueActingForTenant({
      actor,
      tenant: TOOL_RELEASE_TENANT,
      work: { owner: 'session', work },
    }),
    'work',
  )

const WHOLE = { capabilityId: 'tool.Computer', enforcementKey: 'tool.use' }
const NOTES = { ...WHOLE, target: 'com.apple.Notes' }
const grant = {
  via: 'session-grant',
  holder: 'parent',
  gate: { capability: 'tool.Computer', key: 'tool.use' },
  source: { owner: 'session', record: 'card', revision: '1', digest: 'd' },
} as const satisfies GrantRef
const evidence = {} as never
const allowed = (by: 'verdict' | 'once' | 'session' | 'carried' | 'skip-ask') =>
  ({ kind: 'allow', evidence, release: { by, grant } }) as const

function world(
  permissions: readonly CarriedPermission[] | null,
  theirs: ToolPermissionDecision = allowed('session'),
  more: Partial<DispatcherSidePorts> = {},
) {
  const asked: ToolPermissionAction[] = []
  const grantOf = createDispatcherGrant({
    carried: async () =>
      permissions === null ? null : { parent: 'parent' as SessionId, permissions },
    stands: async () => true,
    principal: async (_tenant, session) => workOf(session),
    ...more,
  })
  const action = {
    principal: workOf('child'),
    tenant: TOOL_RELEASE_TENANT,
    operation: { owner: 'agent', operationId: 'action' },
    carrier: true,
    origin: { kind: 'agent-action', pass: 'pass' },
  } as unknown as ToolPermissionAction
  const of = (request: Partial<PermissionBasisRequest>) =>
    grantOf(action, request as PermissionBasisRequest, async input => {
      asked.push(input)
      return theirs
    })
  return { asked, of }
}

describe('what a session was let carry', () => {
  it.each([
    ['the same target', [NOTES], NOTES, true],
    ['the whole gate, whatever the target', [WHOLE], NOTES, true],
    ['the whole gate, where no target can be read', [WHOLE], WHOLE, true],
    ['another target', [{ ...NOTES, target: 'com.apple.Maps' }], NOTES, false],
    ['one target, where none can be read', [NOTES], WHOLE, false],
    ['another gate', [{ ...NOTES, enforcementKey: 'tool.web' }], NOTES, false],
    ['another capability', [{ ...NOTES, capabilityId: 'tool.Browser' }], NOTES, false],
    ['nothing', null, NOTES, false],
  ] as const)('counts by what it names: %s', async (_name, carried, request, counts) => {
    const { asked, of } = world(carried)
    expect(await of(request)).toEqual(counts ? grant : null)
    expect(asked).toHaveLength(counts ? 1 : 0)
  })

  it('is asked of the dispatcher as itself, for the same gate and target, and only for reading', async () => {
    const { asked, of } = world([NOTES])
    await of(NOTES)
    const [{ principal, tenant, operation, origin, carrier }] = asked as [ToolPermissionAction]
    expect(sessionWorkOf(principal, tenant)?.session).toBe('parent')
    expect(operation.owner).toBe('session-reading')
    expect(origin).toEqual({ kind: 'session-reading', execution: null })
    expect(carrier).toBeUndefined()
  })

  it.each([
    ['is asked itself', { kind: 'ask', evidence }],
    ['may not', { kind: 'deny', category: 'rule', reason: 'permission-policy', evidence }],
    ['cannot be read', { kind: 'unavailable', diagnostic: '' }],
    ['was let do it once', allowed('once')],
  ] as const)('does not count where the dispatcher %s', async (_name, theirs) => {
    expect(await world([NOTES], theirs).of(NOTES)).toBeNull()
  })

  it('does not count once the dispatch was withdrawn, or nobody can act as the dispatcher', async () => {
    const withdrawn = world([NOTES], undefined, { stands: async () => false })
    expect(await withdrawn.of(NOTES)).toBeNull()
    expect(withdrawn.asked).toEqual([])
    const gone = world([NOTES], undefined, { principal: async () => null })
    expect(await gone.of(NOTES)).toBeNull()
  })

  it.each([
    ['may', allowed('session'), [NOTES], grant],
    ['is asked itself again', { kind: 'ask', evidence }, [NOTES], null],
    ['may, but the one between was let carry something else', allowed('session'), [], null],
  ] as const)(
    'goes up to the one at the top, which %s, where the dispatcher was dispatched itself',
    async (_name, theirs, between, counts) => {
      const parentOf: Readonly<Record<string, string>> = { child: 'between', between: 'top' }
      const grantOf = createDispatcherGrant({
        carried: async ({ session }) => ({
          parent: parentOf[session] as SessionId,
          permissions: session === 'between' ? between : [NOTES],
        }),
        stands: async () => true,
        principal: async (_tenant, session) => workOf(session),
      })
      const request = NOTES as unknown as PermissionBasisRequest
      const check = async (input: ToolPermissionAction): Promise<ToolPermissionDecision> => {
        if (sessionWorkOf(input.principal, input.tenant)?.session === 'top') return theirs
        const carried = await grantOf(input, request, check)
        const release = carried === null ? null : { by: 'carried' as const, grant: carried }
        return release === null ? { kind: 'ask', evidence } : { kind: 'allow', evidence, release }
      }
      const action = { principal: workOf('child'), tenant: TOOL_RELEASE_TENANT }
      expect(await grantOf(action as ToolPermissionAction, request, check)).toEqual(counts)
    },
  )
})

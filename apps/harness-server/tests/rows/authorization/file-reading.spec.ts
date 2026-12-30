import { decisionEvidence, referenceAdmissionCheck } from '@omne-harness/authorization'
import { inProcessPrincipalAuthority } from '@omne-harness/identity'
import { expect, it } from 'vitest'
import { TOOL_RELEASE_TENANT, loadProductionRelease } from '../../../src/entry/tool-release.ts'
import type { ToolPermissionDecision } from '../../../src/rows/authorization/current-tool-permission.ts'
import { actionStandingOf } from '../../../src/rows/authorization/action-standing.ts'
import type { ActionStandingPorts } from '../../../src/rows/authorization/standing-judgement.ts'
import { fileReadingOf } from '../../../src/rows/authorization/file-reading.ts'
import { releasedDeclaration } from '../../../src/entry/permission-declarations.ts'
import { okOf } from '../../entry/support.ts'
import { VERDICT_RELEASE } from '../../support/permission-release.ts'

const release = await loadProductionRelease()
if (release.kind !== 'trusted') throw new Error('Production release unavailable')
const files = release.manifest.entries.find(({ asset }) => asset.name === 'Files')
if (files === undefined) throw new Error('Files release missing')
const definition = files.asset.adoption
const tenant = TOOL_RELEASE_TENANT
const authority = inProcessPrincipalAuthority()
const actor = okOf(authority.issuer.issueSystem({ component: 'sessionWorkPrincipals' }), 'actor')
const work = { owner: 'session', work: 'ses_own' }
const principal = okOf(authority.issuer.issueActingForTenant({ actor, tenant, work }), 'principal')
const evidence = decisionEvidence('fixture', '1', {})
const gate = { id: 'read', title: '读', default: 'auto' } as const
const rule = { id: 'files', effect: 'allow', tool: 'Files' } as const

const asked: unknown[] = []
type Over = Partial<Readonly<Record<keyof ActionStandingPorts, unknown>>>
const standing = (decision: ToolPermissionDecision, over: Over = {}) =>
  actionStandingOf({
    release: () => release,
    catalog: () => ({
      inspect: async () => ({
        ok: { kind: 'available', definition: { adoption: definition } },
      }),
    }),
    resolution: { resolve: async () => ({ ok: { kind: 'own', gate: { kind: 'gate', gate } } }) },
    rules: { revision: '1', rules: [rule] },
    admission: referenceAdmissionCheck({
      verifier: authority.verifier,
      standing: {
        read: async () => ({
          kind: 'member',
          role: { role: 'member', model: { model: 'm', revision: '1' } },
          qualifications: [],
          evidence: { record: 'standing/test', revision: '1' },
        }),
      },
      permits: null,
    }),
    permission: { check: async (input: unknown) => (asked.push(input), decision) },
    declarations: () => [],
    ...over,
  } as unknown as ActionStandingPorts)
const who = { principal, tenant, execution: 'exec_1' as never }
const mayRead = (...given: Parameters<typeof standing>) => fileReadingOf(standing(...given))(who)

const allow = { kind: 'allow', evidence, release: VERDICT_RELEASE } as const

it('reads as the file tool of the session would, and tells what would first be asked about from what it may not', async () => {
  expect(await mayRead(allow)).toBe(true)
  expect(asked).toMatchObject([
    {
      principal,
      definition,
      gate: { id: 'read' },
      capability: { category: 'tool', name: 'Files' },
      origin: { kind: 'session-reading', execution: 'exec_1' },
    },
  ])
  expect(await mayRead({ kind: 'ask', evidence })).toBe('asks-first')
  const denied = { kind: 'deny', category: 'rule', reason: 'permission-policy', evidence } as const
  expect(await mayRead(denied)).toBe(false)
  expect(await mayRead({ kind: 'undecidable', diagnostic: 'no declaration' })).toBe(false)
})

it('goes by the action rules of the deployment before any permission', async () => {
  expect(await mayRead(allow, { rules: undefined })).toBe(false)
  expect(await mayRead(allow, { rules: { revision: '1', rules: [] } })).toBe(false)
  const against = { revision: '1', rules: [rule, { ...rule, id: 'not', effect: 'deny' }] }
  expect(await mayRead(allow, { rules: against })).toBe(false)
})

it('does not read where the session has no such tool, or its name is that of another', async () => {
  const seen: unknown[] = []
  const catalog = (answer: unknown) => ({
    catalog: () => ({ inspect: async (input: unknown) => (seen.push(input), answer) }),
  })
  expect(await mayRead(allow, catalog({ ok: { kind: 'absent' } }))).toBe(false)
  expect(seen).toMatchObject([{ principal, tenant, name: 'Files', command: 'read' }])
  expect(await mayRead(allow, catalog({ failure: { kind: 'unavailable' } }))).toBe('unavailable')
  const replaced = { resolve: async () => ({ ok: { kind: 'forwarded' } }) }
  expect(await mayRead(allow, { resolution: replaced })).toBe(false)
})

it('cannot tell while what it goes by is away, and does not take that for a no', async () => {
  expect(await mayRead({ kind: 'unavailable', diagnostic: 'now' })).toBe('unavailable')
  const passing = { kind: 'undecidable', diagnostic: 'now', passing: true } as const
  expect(await mayRead(passing)).toBe('unavailable')
  expect(await mayRead(allow, { catalog: () => undefined })).toBe('unavailable')
  const failing = { resolve: async () => ({ failure: { kind: 'unavailable' } }) }
  expect(await mayRead(allow, { resolution: failing })).toBe('unavailable')
})

it('tells how any call of a tool would stand, and by which declared gate', async () => {
  const declarations = () => release.manifest.entries.map(releasedDeclaration)
  const write = { tool: 'Files', command: 'write', params: { path: 'a.md' } }
  const of = (decision: ToolPermissionDecision) => standing(decision, { declarations })(who, write)
  const named = { capability: expect.stringContaining('Files'), key: 'tool.read' }
  expect(await of(allow)).toEqual({ stands: 'allowed', gate: named })
  expect(await of({ kind: 'ask', evidence })).toEqual({ stands: 'asks', gate: named })
  expect(asked.at(-1)).toMatchObject({
    effectiveArguments: JSON.stringify({ command: 'write', params: { path: 'a.md' } }),
  })
  expect(await standing(allow)(who, write)).toEqual({ stands: 'allowed', gate: null })
})

import {
  releasedDeclaration,
  type DeclarationState,
} from '../../../src/entry/permission-declarations.ts'
import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import {
  principalVerifierKey,
  tenantStandingKey,
  identityClockKey,
  identityGovernanceKey,
} from '@omne-harness/identity/cordis'
import { tenantIndependentSettingsKey } from '../../../src/rows/governance/independent-settings-service.ts'
import { authorization } from '../../../src/rows/authorization/row.ts'
import { agentPermissionOperation } from '../../../src/rows/authorization/current-tool-permission.ts'
import { CurrentPermissionService } from '../../../src/rows/governance/current-permission-service.ts'
import { ReleaseToolContributionAuthority } from '../../../src/entry/tool-release.ts'
import type { SessionInquiryView } from '@omne-harness/session-adapters'
import { judgeBlockIdentity } from '@omne-harness/content-block'
import { toolCatalogKey } from '@omne-harness/tool-cordis-contract/cordis'
import { releaseCatalog } from './release-catalog.ts'
import { decisionEvidence, digestOf, effectiveArgumentsOf } from '@omne-harness/authorization'
import {
  decodeAgentExecutionId,
  decodeAgentInstanceId,
  decodeExecutionAttachmentId,
  decodeActionId,
  decodePassageId,
} from '@omne-harness/agent-contract'
import { inProcessPrincipalAuthority } from '@omne-harness/identity'
import { organizationCodec, tenantCodec } from '@omne-harness/legal-identity'
import type { PermissionBasisReading, PermissionBasisRequest } from '@omne-harness/permissions'
import { loadProductionRelease, TOOL_RELEASE_TENANT } from '../../../src/entry/tool-release.ts'
import {
  createCurrentToolPermission,
  declaredPermission,
  type ToolPermissionAction,
  type ToolPermissionPorts,
} from '../../../src/rows/authorization/current-tool-permission.ts'
import { fixtureTenant, okOf } from '../../entry/support.ts'
import type { SessionAuthorizations } from '@omne-harness/session-storage-sql/participants'
import { onceTarget } from '../../../src/rows/authorization/authorization-facts.ts'
import { toolPermissionRelease } from '../../../src/entry/tool-permission-release.ts'

const release = await loadProductionRelease()
if (release.kind !== 'trusted') throw new Error('Production release unavailable')
const entry = release.manifest.entries.find(item => item.asset.name === 'Shell')
if (entry === undefined) throw new Error('Shell release missing')
const interpretation = entry.governance.interpretations.find(
  value => value.binding.enforcementKey === 'tool.run',
)!
const definition = interpretation.definition
const binding = interpretation.binding
const blockIdentity = judgeBlockIdentity({
  id: 'block-shell',
  visibility: { toHuman: true, toModel: true },
})
if ('rejected' in blockIdentity) throw new Error(blockIdentity.rejected)
const originalBlock = blockIdentity.ok

// A gate declared targeted carries the mark in its released definition, as the release writes it.
function releasedEntries(declared: typeof definition) {
  if (release.kind !== 'trusted') return []
  return release.manifest.entries.map(item =>
    item !== entry
      ? item
      : {
          ...item,
          governance: {
            ...item.governance,
            interpretations: item.governance.interpretations.map(value =>
              value === interpretation ? { ...value, definition: declared } : value,
            ),
          },
        },
  )
}

function world(target?: string) {
  const declared = target === undefined ? definition : { ...definition, targeted: true as const }
  const authority = inProcessPrincipalAuthority()
  const actor = authority.issuer.issueSystem({ component: 'sessionWorkPrincipals' })
  if ('failure' in actor) throw new Error('Actor issue failed')
  const issued = authority.issuer.issueActingForTenant({
    actor: actor.ok,
    tenant: TOOL_RELEASE_TENANT,
    work: { owner: 'session', work: 'session-1' },
  })
  if ('failure' in issued) throw new Error('Principal issue failed')
  const tenant = tenantCodec.encode(TOOL_RELEASE_TENANT)
  const organization = organizationCodec.encode(TOOL_RELEASE_TENANT.organization)
  if (!tenant.ok || !organization.ok) throw new Error('Identity encoding failed')
  const input: ToolPermissionAction = {
    principal: issued.ok,
    tenant: TOOL_RELEASE_TENANT,
    operation: { owner: 'agent', operationId: 'fixture-action' },
    capability: { category: 'tool', name: 'Shell' },
    definition: entry!.asset.adoption,
    effectiveArguments:
      '{"command":"execute","intent":"test call","params":{"script":"echo hello"}}',
    gate: {
      id: 'run',
      title: '执行',
      default: 'ask',
      ...(target === undefined ? {} : { targeted: true }),
    },
    ...(target === undefined ? {} : { target }),
    origin: {
      kind: 'agent-action',
      original: {
        ...originalBlock,
        kind: 'tool_call',
        callId: 'shell-1',
        name: 'Shell',
        arguments: { kind: 'object', entries: [] },
      },
      execution: okOf(decodeAgentExecutionId('execution'), 'execution'),
      passage: okOf(decodePassageId('passage'), 'passage'),
      action: okOf(decodeActionId('action'), 'action'),
      advance: {
        execution: okOf(decodeAgentExecutionId('execution'), 'execution'),
        executionAttachment: okOf(decodeExecutionAttachmentId('attachment'), 'attachment'),
        instance: okOf(decodeAgentInstanceId('instance'), 'instance'),
        generation: '1',
        source: decisionEvidence('fixture-advance', '1', {}),
      },
    },
  }
  const request: PermissionBasisRequest = {
    scope: {
      tenantId: tenant.value,
      organizationId: organization.value,
      sessionId: 'session-1',
      targetId: 'fixture-target',
      deploymentId: 'test',
      logicalServiceId: 'tools',
    },
    operation: input.operation,
    argumentsDigest: effectiveArgumentsOf(input.effectiveArguments).digest,
    definition: definition.reference,
    implementationRef: binding.implementationRef,
    capabilityId: binding.capabilityId,
    enforcementKey: binding.enforcementKey,
    ...(target === undefined ? {} : { target }),
  }
  const current = {
    kind: 'current',
    request,
    evaluation: {
      scope: request.scope,
      definition: request.definition,
      capabilityId: request.capabilityId,
      enforcementKey: request.enforcementKey,
      declaration: { kind: 'available', definition: declared },
      sources: {
        organization: { kind: 'absent', revision: '1' },
        session: { kind: 'absent', revision: '1' },
        tenant: {
          kind: 'available',
          sourceRef: 'tenant',
          revision: '1',
          scope: request.scope,
          definition: request.definition,
          rule: { pick: 'auto', allowedSet: null },
        },
      },
      requiredConstraintIds: [],
      constraints: [],
      adoptionRevision: '1',
      targetRevision: '1',
      ...(target === undefined ? {} : { target }),
    },
  } satisfies PermissionBasisReading
  let reading: PermissionBasisReading = current
  let authorizations: SessionAuthorizations | null = null
  let reads = 0
  const inquiry: SessionInquiryView = {
    inquiry: {
      policy: { onAsk: 'ask-human' },
      source: { owner: 'session', record: 'mode', revision: '1', digest: 'mode-digest' },
      translation: { owner: 'session-adapters', name: 'fixture', revision: '1', digest: 'fixture' },
    },
    basis: {
      tenant: tenant.value,
      session: 'session-1',
      sessionRevision: '4',
      permissionRevision: '1',
      permissionSource: {
        owner: 'session',
        record: 'permissions',
        revision: '1',
        digest: 'permissions-digest',
      },
    },
  }
  const ports: ToolPermissionPorts = {
    dispatcherGrant: async () => null,
    letThrough: async () => null,
    declarations: () => releasedEntries(declared).map(releasedDeclaration),
    inquiry: async () => inquiry,
    hasReviewer: () => false,
    declarationState: async () => ({ kind: 'not-held' }),
    isUnsettled: async () => false,
    source: () => ({
      readCurrent: async () => {
        reads++
        return { request, reading, authorizations, consumer, acting }
      },
    }),
  }
  return {
    authority,
    input,
    request,
    current,
    inquiry,
    ports,
    reads: () => reads,
    set: (next: PermissionBasisReading) => {
      reading = next
    },
    authorize: (next: SessionAuthorizations | null) => {
      authorizations = next
    },
  }
}

type World = ReturnType<typeof world>
const acting = {
  adoption: { owner: 'assets', name: 'packer', revision: '1', digest: 'sha256:1' },
  definition: { name: 'packer' },
}
const consumer = { owner: '@omne-harness/agent', work: 'execution', position: 'action' }
function onceFor(w: World, overrides: Partial<NonNullable<SessionAuthorizations['once']>> = {}) {
  return {
    revision: '1',
    once: {
      consumer,
      target: onceTarget(w.input.definition),
      argumentsDigest: effectiveArgumentsOf(w.input.effectiveArguments).digest,
      source: decisionEvidence('card-answer', '1', {}),
      ...overrides,
    },
    session: [],
  } satisfies SessionAuthorizations
}

it('releases the action a once authorization names, on that authorization', async () => {
  const w = world()
  w.current.evaluation.sources.tenant.rule.pick = 'ask'
  const check = createCurrentToolPermission(w.ports)
  expect(await check.check(w.input)).toMatchObject({ kind: 'ask' })
  w.authorize(onceFor(w))
  expect(await check.check(w.input)).toMatchObject({
    kind: 'allow',
    release: { by: 'once', grant: { source: decisionEvidence('card-answer', '1', {}) } },
  })
})

it.each([
  ['target', { target: 'another tool' }],
  ['arguments', { argumentsDigest: '0'.repeat(64) }],
  ['place', { consumer: { ...consumer, position: 'another action' } }],
] as const)(
  'does not release an action whose %s differs from the once authorization',
  async (_, overrides) => {
    const w = world()
    w.current.evaluation.sources.tenant.rule.pick = 'ask'
    w.authorize(onceFor(w, overrides))
    expect(await createCurrentToolPermission(w.ports).check(w.input)).toMatchObject({ kind: 'ask' })
  },
)

describe('what the dispatcher of the session is released by', () => {
  const grant = {
    via: 'session-grant',
    holder: 'dispatcher',
    gate: { capability: binding.capabilityId, key: binding.enforcementKey },
    source: decisionEvidence('card-answer', '1', {}),
  } as const
  const asked = async (
    pick: 'auto' | 'ask' | 'deny',
    policy: SessionInquiryView['inquiry']['policy'],
    theirs: typeof grant | null = grant,
    ceiling?: 'ask',
  ) => {
    const w = world()
    w.current.evaluation.sources.tenant.rule.pick = pick
    let times = 0
    const decision = await createCurrentToolPermission({
      ...w.ports,
      inquiry: async () => ({ ...w.inquiry, inquiry: { ...w.inquiry.inquiry, policy } }),
      dispatcherGrant: async () => ((times += 1), theirs),
    }).check({ ...w.input, gate: { ...w.input.gate, ...(ceiling && { ceiling }) } })
    return { decision, times }
  }

  it.each([
    [{ onAsk: 'ask-human' }],
    [{ onAsk: 'deny' }],
    [{ onAsk: 'deny', denial: 'nobody-to-ask' }],
  ] as const)(
    'releases what would wait for a person or be refused for want of one: %o',
    async policy => {
      const { decision } = await asked('ask', policy)
      expect(decision).toMatchObject({ kind: 'allow', release: { by: 'carried', grant } })
      const { decision: without } = await asked('ask', policy, null)
      expect(without.kind).toBe(policy.onAsk === 'deny' ? 'deny' : 'ask')
    },
  )

  it('is not asked for what is released or prohibited anyway, nor where the gate takes none', async () => {
    const deny = { onAsk: 'deny' } as const
    expect(await asked('auto', deny)).toMatchObject({ decision: { kind: 'allow' }, times: 0 })
    expect(await asked('deny', deny)).toMatchObject({ decision: { kind: 'deny' }, times: 0 })
    expect(await asked('ask', deny, grant, 'ask')).toMatchObject({
      decision: { kind: 'deny' },
      times: 0,
    })
  })
})

it('a card says whose rule asks, where what the person set alone would not', async () => {
  const askedUnder = async (pick: 'auto' | 'ask', bounds: Readonly<Record<string, string[]>>) => {
    const w = world()
    w.current.evaluation.sources.tenant.rule.pick = pick
    const { scope, capabilityId, enforcementKey } = w.current.evaluation
    const constraints = Object.entries(bounds).map(([id, allowedSet]) => ({
      id,
      kind: 'available' as const,
      sourceRef: id,
      revision: '1',
      scope,
      capabilityId,
      enforcementKey,
      effect: { kind: 'bound' as const, allowedSet },
    }))
    w.set({
      ...w.current,
      evaluation: {
        ...w.current.evaluation,
        constraints,
        requiredConstraintIds: constraints.map(({ id }) => id),
      },
    })
    const decision = await createCurrentToolPermission(w.ports).check(w.input)
    return decision.kind === 'ask' ? (decision.because ?? null) : decision.kind
  }
  const [own, above] = ['agent-definition', 'agent-definition/above/1']
  const free = ['deny', 'ask', 'auto']
  expect(await askedUnder('auto', { [own]: free, [above]: free })).toBe('allow')
  expect(await askedUnder('auto', { [own]: ['ask'], [above]: free })).toMatch(/^这个 agent/u)
  expect(await askedUnder('auto', { [own]: free, [above]: ['ask'] })).toMatch(/^派它干活/u)
  expect(await askedUnder('ask', { [own]: ['ask'], [above]: free })).toBe(null)
})

describe('what a person let the agent that acts do unasked', () => {
  const through = { sourceRef: 'packer/let.1', revision: 'definition-1' }
  const asked = async (
    pick: 'auto' | 'ask' | 'deny',
    given: typeof through | null | 'unavailable' = through,
    ceiling?: 'ask',
  ) => {
    const w = world()
    w.current.evaluation.sources.tenant.rule.pick = pick
    const times = { through: 0, above: 0 }
    const decision = await createCurrentToolPermission({
      ...w.ports,
      letThrough: async () => ((times.through += 1), given),
      dispatcherGrant: async () => ((times.above += 1), null),
    }).check({ ...w.input, gate: { ...w.input.gate, ...(ceiling && { ceiling }) } })
    return { decision, times }
  }

  it('is released without a card, and the release says by which switch', async () => {
    const { decision, times } = await asked('ask')
    expect(decision).toMatchObject({
      kind: 'allow',
      release: {
        by: 'verdict',
        grant: { via: 'verdict', layer: 'tenant', through: 'packer/let.1' },
      },
    })
    expect(times).toEqual({ through: 1, above: 0 })
  })

  it('asks as before where nothing was let through', async () => {
    const { decision, times } = await asked('ask', null)
    expect(decision.kind).toBe('ask')
    expect(times).toEqual({ through: 1, above: 1 })
  })

  it('is not read for what is released or prohibited anyway, nor where the gate always asks', async () => {
    const none = { through: 0, above: 0 }
    const free = await asked('auto')
    expect(free).toMatchObject({ decision: { kind: 'allow' }, times: none })
    expect(JSON.stringify(free.decision)).not.toContain('packer/let.1')
    expect(await asked('deny')).toMatchObject({ decision: { kind: 'deny' }, times: none })
    expect(await asked('ask', through, 'ask')).toMatchObject({
      decision: { kind: 'ask' },
      times: none,
    })
  })

  it('is unavailable, and neither asked nor released, while it cannot be read', async () => {
    expect((await asked('ask', 'unavailable')).decision.kind).toBe('unavailable')
  })
})

it('releases an action of a gate released for the session while the basis of that release is current', async () => {
  const w = world()
  w.current.evaluation.sources.tenant.rule.pick = 'ask'
  const check = createCurrentToolPermission(w.ports)
  const asked = await check.check(w.input)
  if (asked.kind !== 'ask' || asked.gate === undefined) throw new Error(JSON.stringify(asked))
  const { capabilityId, enforcementKey, basis } = asked.gate
  const source = decisionEvidence('card-answer', '1', {})
  const forSession = (given: Partial<typeof asked.gate>) => ({
    revision: '1',
    once: null,
    session: [{ capabilityId, enforcementKey, basis, source, ...given }],
  })
  w.authorize(forSession({}))
  expect(await check.check(w.input)).toMatchObject({ kind: 'allow', release: { by: 'session' } })
  w.authorize(forSession({ basis: 'the basis before the setting changed' }))
  expect(await check.check(w.input)).toMatchObject({ kind: 'ask' })
  w.authorize(forSession({ capabilityId: 'another capability' }))
  expect(await check.check(w.input)).toMatchObject({ kind: 'ask' })
})

const revisionOf = (evaluation: Readonly<Record<string, unknown>>) => {
  const {
    target: _target,
    adoptionRevision: _adopted,
    targetRevision: _counted,
    ...rest
  } = evaluation
  return digestOf(rest)
}

describe('at a gate declared targeted', () => {
  const A = 'https://a.test'
  const B = 'https://b.test'
  const source = decisionEvidence('card-answer', '1', {})
  const asking = (target: string) => {
    const w = world(target)
    w.current.evaluation.sources.tenant.rule.pick = 'ask'
    return w
  }
  const askedGate = async (w: World) => {
    const asked = await createCurrentToolPermission(w.ports).check(w.input)
    if (asked.kind !== 'ask' || asked.gate === undefined) throw new Error(JSON.stringify(asked))
    return asked.gate
  }
  const heldFor = (basis: string, target?: string) => ({
    revision: '1',
    once: null,
    session: [
      {
        capabilityId: binding.capabilityId,
        enforcementKey: binding.enforcementKey,
        basis,
        source,
        ...(target === undefined ? {} : { target }),
      },
    ],
  })

  it('keeps its revision over a start of the server, which counts the adoption and the declaration once more', async () => {
    const w = world()
    const check = createCurrentToolPermission(w.ports)
    const before = await check.check(w.input)
    Object.assign(w.current.evaluation, { adoptionRevision: '2', targetRevision: '2' })
    expect(await check.check(w.input)).toMatchObject({
      release: { grant: { revision: revisionOf(w.current.evaluation) } },
    })
    expect(before).toMatchObject({
      release: { grant: { revision: revisionOf(w.current.evaluation) } },
    })
  })

  it('rests the verdict on the settings, so it has the same revision at every target', async () => {
    expect((await askedGate(asking(A))).basis).toBe((await askedGate(asking(B))).basis)
  })

  it('releases every target on a release for the whole gate, and only its own on one for a target', async () => {
    const basis = (await askedGate(asking(A))).basis
    const at = async (target: string, held: SessionAuthorizations) => {
      const w = asking(target)
      w.authorize(held)
      return createCurrentToolPermission(w.ports).check(w.input)
    }
    const whole = { capability: binding.capabilityId, key: binding.enforcementKey }
    for (const target of [A, B])
      expect(await at(target, heldFor(basis))).toMatchObject({
        kind: 'allow',
        release: { by: 'session', grant: { via: 'session-grant', gate: whole } },
      })
    expect(await at(A, heldFor(basis, A))).toMatchObject({
      kind: 'allow',
      release: { by: 'session', grant: { gate: { ...whole, target: A } } },
    })
    expect(await at(B, heldFor(basis, A))).toMatchObject({ kind: 'ask' })
  })

  it('takes a pick the session layer gives for this target as the session layer releasing it', async () => {
    const w = asking(A)
    w.current.evaluation.sources.session = {
      kind: 'available',
      sourceRef: 'session',
      revision: '2',
      scope: w.request.scope,
      definition: w.request.definition,
      rule: { pick: null, allowedSet: null, targets: [{ target: A, pick: 'auto' }] },
    } as never
    expect(await createCurrentToolPermission(w.ports).check(w.input)).toMatchObject({
      kind: 'allow',
      release: { by: 'verdict', grant: { via: 'verdict', layer: 'session' } },
    })
  })
})

describe('the grant a release names', () => {
  const gateOf = (w: World) => ({
    capability: w.request.capabilityId,
    key: w.request.enforcementKey,
  })
  const withSession = (w: World, rule: { pick: string | null; allowedSet: string[] | null }) => {
    const evaluation = {
      ...w.current.evaluation,
      sources: {
        ...w.current.evaluation.sources,
        session: {
          kind: 'available',
          sourceRef: 'session',
          revision: '2',
          scope: w.request.scope,
          definition: w.request.definition,
          rule,
        },
      },
    } as const
    w.set({ ...w.current, evaluation })
    return evaluation
  }

  it('names the tenant layer when the session layer takes no part in an allowed verdict', async () => {
    const w = world()
    const released = await createCurrentToolPermission(w.ports).check(w.input)
    expect(released).toMatchObject({
      kind: 'allow',
      release: {
        by: 'verdict',
        grant: {
          via: 'verdict',
          layer: 'tenant',
          holder: w.request.scope.tenantId,
          gate: gateOf(w),
          revision: revisionOf(w.current.evaluation),
        },
      },
    })
  })

  it('names the tenant layer when the session layer is there but sets nothing', async () => {
    const w = world()
    const evaluation = withSession(w, { pick: null, allowedSet: null })
    expect(await createCurrentToolPermission(w.ports).check(w.input)).toMatchObject({
      kind: 'allow',
      release: { by: 'verdict', grant: { layer: 'tenant', revision: revisionOf(evaluation) } },
    })
  })

  it.each([
    ['picks the value', { pick: 'auto', allowedSet: null }],
    ['only bounds the values', { pick: null, allowedSet: ['auto', 'ask'] }],
  ])('names the session layer when the session layer %s', async (_label, rule) => {
    const w = world()
    const evaluation = withSession(w, rule)
    expect(await createCurrentToolPermission(w.ports).check(w.input)).toMatchObject({
      kind: 'allow',
      release: {
        by: 'verdict',
        grant: { layer: 'session', holder: 'session-1', revision: revisionOf(evaluation) },
      },
    })
  })

  it('names the once authorization, the session grant and the run mode by their own sources', async () => {
    const w = world()
    w.current.evaluation.sources.tenant.rule.pick = 'ask'
    const check = createCurrentToolPermission(w.ports)
    w.authorize(onceFor(w))
    expect(await check.check(w.input)).toMatchObject({
      release: {
        by: 'once',
        grant: {
          via: 'once',
          holder: 'session-1',
          source: decisionEvidence('card-answer', '1', {}),
        },
      },
    })
    const given = decisionEvidence('card-answer', '2', {})
    const basis = revisionOf(w.current.evaluation)
    const { capabilityId, enforcementKey } = w.request
    w.authorize({
      revision: '2',
      once: null,
      session: [{ capabilityId, enforcementKey, basis, source: given }],
    })
    expect(await check.check(w.input)).toMatchObject({
      release: {
        by: 'session',
        grant: { via: 'session-grant', holder: 'session-1', gate: gateOf(w), source: given },
      },
    })
    w.authorize(null)
    const skipping = {
      ...w.inquiry,
      inquiry: { ...w.inquiry.inquiry, policy: { onAsk: 'skip-ask' } },
    } as const
    const ports = { ...w.ports, inquiry: async () => skipping }
    const skipped = await createCurrentToolPermission(ports).check(w.input)
    expect(skipped).toMatchObject({
      release: {
        by: 'skip-ask',
        grant: { via: 'skip-ask', holder: 'session-1', source: w.inquiry.inquiry.source },
      },
    })
  })

  it('names no grant for a carrier', async () => {
    const w = world()
    w.current.evaluation.sources.tenant.rule.pick = 'ask'
    const carried = await createCurrentToolPermission(w.ports).check({ ...w.input, carrier: true })
    expect(carried).toMatchObject({ kind: 'allow', release: { by: 'carrier', grant: null } })
  })
})

it('consumes no once authorization when the gate became automatic, and refuses when it became prohibited', async () => {
  const w = world()
  w.authorize(onceFor(w))
  const check = createCurrentToolPermission(w.ports)
  expect(await check.check(w.input)).toMatchObject({ kind: 'allow', release: { by: 'verdict' } })
  w.current.evaluation.sources.tenant.rule.pick = 'deny'
  expect(await check.check(w.input)).toMatchObject({ kind: 'deny', category: 'rule' })
})

it('gives an allow only its evidence and what it was released on', async () => {
  const w = world()
  w.current.evaluation.sources.tenant.rule.pick = 'ask'
  w.authorize(onceFor(w))
  const released = await createCurrentToolPermission(w.ports).check(w.input)
  expect(Object.keys(released).sort()).toEqual(['evidence', 'kind', 'release'])
})

it('reads again and refuses a newly configured prohibition', async () => {
  const w = world(),
    check = createCurrentToolPermission(w.ports)
  expect(await check.check(w.input)).toMatchObject({ kind: 'allow' })
  w.current.evaluation.sources.tenant.rule.pick = 'deny'
  expect(await check.check(w.input)).toMatchObject({ kind: 'deny' })
  expect(w.reads()).toBe(2)
})

it.each(['arguments', 'operation', 'tenant', 'session', 'implementation'])(
  'refuses a mapped request with different %s',
  async field => {
    const w = world()
    if (field === 'arguments') w.request.argumentsDigest = '0'.repeat(64)
    if (field === 'operation') w.request.operation = { owner: 'tool', operationId: 'other' }
    if (field === 'tenant') w.request.scope.tenantId = 'other'
    if (field === 'session') w.request.scope.sessionId = 'other'
    if (field === 'implementation') w.request.implementationRef = 'other'
    expect(await createCurrentToolPermission(w.ports).check(w.input)).toMatchObject({
      kind: 'undecidable',
    })
    expect(w.reads()).toBe(1)
  },
)

it('refuses a previous response for changed arguments', async () => {
  const w = world()
  const source = w.ports.source()
  const ports: ToolPermissionPorts = {
    ...w.ports,
    source: () => ({
      readCurrent: async context => ({
        ...(await source!.readCurrent(context)),
        request: {
          ...w.request,
          argumentsDigest: effectiveArgumentsOf(context.effectiveArguments).digest,
        },
      }),
    }),
  }
  expect(
    await createCurrentToolPermission(ports).check({ ...w.input, effectiveArguments: '{}' }),
  ).toMatchObject({ kind: 'undecidable' })
  expect(w.reads()).toBe(1)
})

it('requires a current source and never turns ask or missing constraints into allow', async () => {
  const w = world(),
    check = createCurrentToolPermission(w.ports)
  w.current.evaluation.sources.tenant.rule.pick = 'ask'
  expect(await check.check(w.input)).toMatchObject({ kind: 'ask' })
  w.current.evaluation.sources.tenant.rule.pick = 'auto'
  w.set({
    ...w.current,
    evaluation: { ...w.current.evaluation, requiredConstraintIds: ['agent.definition'] },
  })
  expect(await check.check(w.input)).toMatchObject({ kind: 'undecidable' })
  w.set({ kind: 'unavailable', sourceRef: 'settings' })
  expect(await check.check(w.input)).toMatchObject({ kind: 'unavailable' })
  expect(
    await createCurrentToolPermission({ ...w.ports, source: () => undefined }).check(w.input),
  ).toMatchObject({ kind: 'unavailable' })
})

it('answers unavailable when the source could not read the basis and gives no request back', async () => {
  const w = world()
  const check = createCurrentToolPermission({
    ...w.ports,
    source: () => ({
      readCurrent: async () => ({
        request: null,
        reading: { kind: 'unavailable', sourceRef: 'harness.current-permission' },
      }),
    }),
  })
  expect(await check.check(w.input)).toEqual({
    kind: 'unavailable',
    diagnostic: 'The permission basis could not be read now.',
  })
})

it.each(['tenant', 'organization', 'session'] as const)(
  'answers unavailable, not undecidable, while the %s layer cannot be read, and judges once it can',
  async layer => {
    const w = world()
    const check = createCurrentToolPermission(w.ports)
    const readable = w.current.evaluation.sources
    w.current.evaluation.sources = {
      ...readable,
      [layer]: { kind: 'unavailable', sourceRef: `settings.${layer}` },
    }
    expect(await check.check(w.input)).toEqual({
      kind: 'unavailable',
      diagnostic: 'A source of the permission could not be read now.',
    })
    w.current.evaluation.sources = readable
    expect(await check.check(w.input)).toMatchObject({ kind: 'allow' })
  },
)

it('retains a known denial when another required owner is unavailable', async () => {
  const w = world()
  w.current.evaluation.sources.tenant.rule.pick = 'deny'
  w.set({
    ...w.current,
    evaluation: { ...w.current.evaluation, requiredConstraintIds: ['agent.definition'] },
  })
  expect(await createCurrentToolPermission(w.ports).check(w.input)).toMatchObject({ kind: 'deny' })
})

it('rejects a substituted declaration even when its identity is unchanged', async () => {
  const w = world()
  w.set({
    ...w.current,
    evaluation: {
      ...w.current.evaluation,
      declaration: {
        kind: 'available',
        definition: { ...definition, defaultRule: { pick: 'deny', allowedSet: null } },
      },
    },
  })
  expect(await createCurrentToolPermission(w.ports).check(w.input)).toMatchObject({
    kind: 'undecidable',
  })
})

// The three are facts of the deployment and what it installed: asked again, the answer is the same.
describe('a gate no declaration releases is undecidable, says which of three it is, and reads nothing', () => {
  const NO_CAPABILITY =
    'No single permission declaration names capability tool/Shell, so gate run has none.'
  const NOT_HELD =
    'No permission declaration names capability tool/Shell, and the tenant holds no enabled capability of that name under a gated category, so gate run has none.'
  const NO_BINDING =
    'The permission declaration of capability tool/Shell has no single invoke binding for gate run.'
  const NO_INTERPRETATION =
    'The invoke binding of gate run in the permission declaration of capability tool/Shell has no single supported interpretation.'
  const shell = (w: World) => {
    const declarations = w.ports.declarations(w.input.tenant)
    const own = declarations.find(item => item.asset.name === 'Shell')
    if (own === undefined) throw new Error('fixture declaration missing')
    return { own, others: declarations.filter(item => item !== own) }
  }
  const judged = (w: World, ports: Partial<ToolPermissionPorts>, input = w.input) =>
    createCurrentToolPermission({ ...w.ports, ...ports }).check(input)

  it('no declaration names the capability: none at all, none for this definition, or more than one', async () => {
    const w = world()
    const { own, others } = shell(w)
    const undecidable = { kind: 'undecidable', diagnostic: NO_CAPABILITY }
    expect(await judged(w, { declarations: () => [] })).toEqual({
      kind: 'undecidable',
      diagnostic: NOT_HELD,
    })
    const other = { ...w.input, definition: { ...w.input.definition, digest: 'other' } }
    expect(await judged(w, {}, other)).toEqual(undecidable)
    expect(await judged(w, { declarations: () => [...others, own, own] })).toEqual(undecidable)
    expect(w.reads()).toBe(0)
  })

  it('the declaration has no invoke binding of this gate, or more than one', async () => {
    const w = world()
    const { own, others } = shell(w)
    const { declaration } = own.governance
    const bound = (enforcementBindings: typeof declaration.enforcementBindings) => () => [
      ...others,
      {
        ...own,
        governance: { ...own.governance, declaration: { ...declaration, enforcementBindings } },
      },
    ]
    const run = declaration.enforcementBindings.filter(item => item.enforcementKey === 'tool.run')
    expect(run).toHaveLength(1)
    const without = declaration.enforcementBindings.filter(item => !run.includes(item))
    const undecidable = { kind: 'undecidable', diagnostic: NO_BINDING }
    expect(await judged(w, { declarations: bound(without) })).toEqual(undecidable)
    const twice = [...declaration.enforcementBindings, ...run]
    expect(await judged(w, { declarations: bound(twice) })).toEqual(undecidable)
    const stray = { ...w.input, gate: { ...w.input.gate, id: 'stray' } }
    expect(await judged(w, {}, stray)).toEqual({
      kind: 'undecidable',
      diagnostic: NO_BINDING.replace('gate run', 'gate stray'),
    })
    expect(w.reads()).toBe(0)
  })

  it('the binding of the gate has no interpretation, more than one, or one not supported', async () => {
    const w = world()
    const { own, others } = shell(w)
    const { interpretations } = own.governance
    const interpreted = (next: typeof interpretations) => () => [
      ...others,
      { ...own, governance: { ...own.governance, interpretations: next } },
    ]
    const run = interpretations.filter(item => item.binding.enforcementKey === 'tool.run')
    expect(run).toHaveLength(1)
    const without = interpretations.filter(item => !run.includes(item))
    const unsupported = run.map(item => ({ ...item, effects: [] }))
    for (const next of [without, [...interpretations, ...run], [...without, ...unsupported]])
      expect(await judged(w, { declarations: interpreted(next) })).toEqual({
        kind: 'undecidable',
        diagnostic: NO_INTERPRETATION,
      })
    expect(w.reads()).toBe(0)
  })
})

// Whether a declaration is on its way is governance's to say, from what the tenant holds at that moment.
describe('a capability no declaration names yet is judged by the state governance gives for it', () => {
  const capability = { category: 'tool', name: 'TestCapability' }
  const named = 'capability tool/TestCapability'
  function outside(w: World) {
    const released = w.ports.declarations(w.input.tenant)
    const own = released.find(item => item.asset.name === 'Shell')
    if (own === undefined) throw new Error('fixture declaration missing')
    const definition = { ...w.input.definition, name: 'TestCapability', digest: 'test-capability' }
    return {
      input: { ...w.input, capability, definition },
      registered: [...released, { ...own, asset: capability, definition }],
    }
  }

  it('pending: unavailable, so the Agent asks again; once registered the same call is judged by the declaration', async () => {
    const w = world()
    const { input, registered } = outside(w)
    let listed = w.ports.declarations(w.input.tenant)
    const asked: unknown[] = []
    let state: 'pending' | 'registered' = 'pending'
    const check = createCurrentToolPermission({
      ...w.ports,
      declarations: () => listed,
      declarationState: async action => {
        asked.push(action.capability)
        return { kind: state }
      },
    })
    expect(await check.check(input)).toEqual({
      kind: 'unavailable',
      diagnostic: `The permission declaration of ${named} is being registered.`,
    })
    expect(asked).toEqual([capability])
    expect(w.reads()).toBe(0)
    listed = registered
    state = 'registered'
    expect(await check.check(input)).not.toMatchObject({ kind: 'unavailable' })
    expect(await check.check(input)).not.toMatchObject({ kind: 'undecidable' })
    expect(asked).toEqual([capability])
    expect(w.reads()).toBe(2)
  })

  it('pending with a wake: the unavailable answer carries it, so the Agent need not wait for its next check (#2419)', async () => {
    const w = world()
    const { input } = outside(w)
    const settled = Promise.resolve()
    const check = createCurrentToolPermission({
      ...w.ports,
      declarationState: async () => ({ kind: 'pending', settled }),
    })
    const decided = await check.check(input)
    expect(decided).toMatchObject({ kind: 'unavailable' })
    expect('wake' in decided && decided.wake).toBe(settled)
  })

  it('registered between the listing and the asking: the listing is read again and the call is judged', async () => {
    const w = world()
    const { input, registered } = outside(w)
    let listed = w.ports.declarations(w.input.tenant)
    const check = createCurrentToolPermission({
      ...w.ports,
      declarations: () => listed,
      declarationState: async () => {
        listed = registered
        return { kind: 'registered' }
      },
    })
    const decided = await check.check(input)
    expect(decided).not.toMatchObject({ kind: 'unavailable' })
    expect(decided).not.toMatchObject({ kind: 'undecidable' })
    expect(w.reads()).toBe(1)
  })

  it.each([
    [
      { kind: 'refused', reason: 'lease-budget', room: { taken: 94, by: ['MCP', 'Plugin'] } },
      `The permission declaration of ${named} is not in force, so gate run has none. The tenant has call permissions for 94 capabilities already, and that is the most. When a person disables or removes one (MCP, Plugin), this one is registered by itself.`,
    ],
    [
      { kind: 'refused', reason: 'item-budget', room: { taken: 76, by: ['MCP'] } },
      `The permission declaration of ${named} is not in force, so gate run has none. The 76 capabilities with call permissions leave no room for what this one declares. When a person disables or removes one (MCP), this one is registered by itself.`,
    ],
    [
      { kind: 'refused', reason: 'registration' },
      `The permission declaration of ${named} is not in force, so gate run has none. Its registration was refused.`,
    ],
    [
      { kind: 'refused', reason: 'unadopted' },
      `The permission declaration of ${named} is not in force, so gate run has none. The call permissions of the tenant could not be brought into force several times in a row. It is tried again by itself, and works as soon as that succeeds.`,
    ],
    [
      { kind: 'not-held' },
      `No permission declaration names ${named}, and the tenant holds no enabled capability of that name under a gated category, so gate run has none.`,
    ],
    [
      { kind: 'unsupported' },
      `No permission declaration names ${named}, and this deployment registers none for what a tenant holds, so gate run has none.`,
    ],
    [
      { kind: 'registered' },
      `The permission declaration of ${named} is registered, yet this process lists none, so gate run has none.`,
    ],
  ] as const)('%o: undecidable, and the diagnostic says which', async (state, diagnostic) => {
    const w = world()
    const { input } = outside(w)
    const check = createCurrentToolPermission({ ...w.ports, declarationState: async () => state })
    expect(await check.check(input)).toEqual({ kind: 'undecidable', diagnostic })
    expect(w.reads()).toBe(0)
  })

  it('unreadable: unavailable, for what the tenant holds may be read at the next asking', async () => {
    const w = world()
    const { input } = outside(w)
    const check = createCurrentToolPermission({
      ...w.ports,
      declarationState: async () => ({ kind: 'unreadable' }),
    })
    expect(await check.check(input)).toEqual({
      kind: 'unavailable',
      diagnostic: `Whether a permission declaration of ${named} is being registered could not be read now.`,
    })
  })

  it('a declaration that names the capability for another definition is not asked about: it is there, and it is not this one', async () => {
    const w = world()
    let asked = 0
    const check = createCurrentToolPermission({
      ...w.ports,
      declarationState: async () => {
        asked++
        return { kind: 'pending' }
      },
    })
    const other = { ...w.input, definition: { ...w.input.definition, digest: 'other' } }
    expect(await check.check(other)).toMatchObject({ kind: 'undecidable' })
    expect(asked).toBe(0)
  })
})

describe('a basis that cannot be read', () => {
  const STATES = [
    { kind: 'registered' },
    { kind: 'pending' },
    { kind: 'refused', reason: 'lease-budget' },
    { kind: 'refused', reason: 'item-budget' },
    { kind: 'refused', reason: 'registration' },
    { kind: 'refused', reason: 'unadopted' },
    { kind: 'not-held' },
    { kind: 'unreadable' },
    { kind: 'unsupported' },
  ] as const satisfies readonly DeclarationState[]
  const ENTRIES = {
    'of the release': {},
    'of a tool nothing is stored for': { tenantRef: 'tenant', unpublished: true },
    'of a gated category': { tenantRef: 'tenant' },
  } as const
  const expected = (of: string, state: DeclarationState, unsettled: boolean) => {
    const own = of === 'of a gated category' ? state.kind : 'not asked'
    if (own === 'pending') return 'unavailable'
    return own === 'refused' || unsettled ? 'undecidable' : 'unavailable'
  }
  const grid = Object.entries(ENTRIES).flatMap(([of, over]) =>
    STATES.flatMap(state => [false, true].map(unsettled => ({ of, over, state, unsettled }))),
  )
  // Before, every one of these waited: each answer is that wait still, or a refusal; none asks and none lets through.
  it.each(grid)('$of, $state, unsettled $unsettled', async ({ of, over, state, unsettled }) => {
    const w = world()
    w.set({ kind: 'unavailable', sourceRef: 'fixture' })
    const through = vi.fn(async () => null)
    const check = createCurrentToolPermission({
      ...w.ports,
      letThrough: through,
      declarations: tenant => w.ports.declarations(tenant).map(entry => ({ ...entry, ...over })),
      declarationState: async () => state,
      isUnsettled: async () => unsettled,
    })
    expect(await check.check(w.input)).toMatchObject({ kind: expected(of, state, unsettled) })
    expect(through).not.toHaveBeenCalled()
  })

  it('wakes with the registration under way', async () => {
    const w = world()
    w.set({ kind: 'unavailable', sourceRef: 'fixture' })
    const settled = Promise.resolve()
    const check = createCurrentToolPermission({
      ...w.ports,
      declarations: tenant =>
        w.ports.declarations(tenant).map(entry => ({ ...entry, tenantRef: 'tenant' })),
      declarationState: async () => ({ kind: 'pending', settled }),
    })
    const decided = await check.check(w.input)
    expect('wake' in decided && decided.wake).toBe(settled)
  })

  it('asks the person to clear what belongs to an earlier declaration, for it may be a prohibition', async () => {
    const w = world()
    w.set({ kind: 'unavailable', sourceRef: 'fixture' })
    const check = createCurrentToolPermission({ ...w.ports, isUnsettled: async () => true })
    expect(await check.check(w.input)).toEqual({
      kind: 'undecidable',
      diagnostic: expect.stringContaining('Ask the person to clear it in the settings of Shell.'),
    })
  })
})

it('judges a capability outside the release once its category owner registers its declaration', async () => {
  const w = world()
  const released = w.ports.declarations(w.input.tenant)
  const own = released.find(entry => entry.asset.name === w.input.capability.name)
  if (own === undefined) throw new Error('fixture declaration missing')
  const capability = { ...w.input.capability, name: 'TestCapability' }
  const definition = { ...w.input.definition, name: 'TestCapability', digest: 'test-capability' }
  const registered = { ...own, asset: capability, definition }
  const outside = { ...w.input, capability, definition }
  expect(await createCurrentToolPermission(w.ports).check(outside)).toEqual({
    kind: 'undecidable',
    diagnostic:
      'No permission declaration names capability tool/TestCapability, and the tenant holds no enabled capability of that name under a gated category, so gate run has none.',
  })
  expect(w.reads()).toBe(0)
  const check = createCurrentToolPermission({
    ...w.ports,
    declarations: () => [...released, registered],
  })
  expect(declaredPermission([...released, registered], outside)?.entry.asset.name).toBe(
    'TestCapability',
  )
  expect(await check.check(outside)).not.toMatchObject({ kind: 'unavailable' })
  expect(w.reads()).toBe(1)
})

it('does not expose dependency exception details', async () => {
  const w = world()
  const decision = await createCurrentToolPermission({
    ...w.ports,
    source: () => {
      throw new Error('SECRET')
    },
  }).check(w.input)
  expect(decision).toMatchObject({ kind: 'undecidable' })
  expect(JSON.stringify(decision)).not.toContain('SECRET')
})

it('carries the original owner context and the unchanged issued principal to the current source', async () => {
  const w = world()
  const check = createCurrentToolPermission({
    ...w.ports,
    source: () => ({
      readCurrent: async context => {
        expect(context.principal).toBe(w.input.principal)
        expect(context.origin).toEqual(w.input.origin)
        expect(context.origin).not.toBe(w.input.origin)
        return { request: w.request, reading: w.current }
      },
    }),
  })
  expect(await check.check(w.input)).toMatchObject({ kind: 'allow' })
})

it.each([
  ['deny', 'deny'],
  ['ask-human', 'ask'],
  ['skip-ask', 'allow'],
] as const)(
  'consumes published %s only for a structurally permitted inquiry',
  async (onAsk, kind) => {
    const w = world()
    w.current.evaluation.sources.tenant.rule.pick = 'ask'
    const check = createCurrentToolPermission({
      ...w.ports,
      inquiry: async () => ({ ...w.inquiry, inquiry: { ...w.inquiry.inquiry, policy: { onAsk } } }),
    })
    expect(await check.check(w.input)).toMatchObject({ kind })
    w.current.evaluation.sources.tenant.rule.pick = 'deny'
    expect(await check.check(w.input)).toMatchObject({ kind: 'deny' })
  },
)

it.each(['missing', 'exception'] as const)(
  'retains prohibition, and does not refuse for good, when inquiry publication is %s',
  async failure => {
    const w = world()
    const check = createCurrentToolPermission({
      ...w.ports,
      inquiry: async () => {
        if (failure === 'exception') throw new Error('private producer error')
        return null
      },
    })
    w.current.evaluation.sources.tenant.rule.pick = 'ask'
    expect(await check.check(w.input)).toMatchObject({ kind: 'unavailable' })
    w.current.evaluation.sources.tenant.rule.pick = 'deny'
    expect(await check.check(w.input)).toMatchObject({ kind: 'deny' })
  },
)

it('uses the same immutable published inquiry for capture and interpretation', async () => {
  const w = world()
  w.current.evaluation.sources.tenant.rule.pick = 'ask'
  const policy: { onAsk: 'deny' | 'skip-ask' } = { onAsk: 'deny' }
  const publication = { ...w.inquiry, inquiry: { ...w.inquiry.inquiry, policy } }
  let captured: unknown
  const check = createCurrentToolPermission({
    ...w.ports,
    inquiry: async () => publication,
    source: () => ({
      readCurrent: async context => {
        captured = context.inquiry
        policy.onAsk = 'skip-ask'
        return { request: w.request, reading: w.current }
      },
    }),
  })
  expect(await check.check(w.input)).toMatchObject({ kind: 'deny', reason: 'inquiry-policy' })
  expect(captured).toMatchObject({ inquiry: { policy: { onAsk: 'deny' } } })
  expect(await check.check(w.input)).toMatchObject({ kind: 'allow' })
})

it('the permission service asks the governance of the tenant of the action where the declaration of its capability stands', async () => {
  const w = world()
  const ctx = new Context()
  const standing = {
    read: async () => ({
      kind: 'member' as const,
      role: { model: { model: 'default-team', revision: '1' }, role: 'member' },
      qualifications: [],
      evidence: { record: 'standing-fixture', revision: '1' },
    }),
  }
  type Opened = Awaited<
    ReturnType<ConstructorParameters<typeof CurrentPermissionService>[1]['runtime']>
  >
  let opened: Opened
  const tenants: string[] = []
  const asked: unknown[] = []
  const mounted = await ctx.plugin(scope => {
    new CurrentPermissionService(scope, {
      identity: { verifier: w.authority.verifier, standing },
      runtime: async tenant => {
        tenants.push(tenant)
        return opened
      },
    })
  })
  const service = ctx.currentToolPermission
  try {
    // The governance of the tenant is not open here now: asked again, it may be.
    expect(await service.declarationState(w.input)).toEqual({ kind: 'unreadable' })
    opened = { permissionBasis: undefined }
    expect(await service.declarationState(w.input)).toEqual({ kind: 'unsupported' })
    opened = {
      permissionBasis: undefined,
      declarationState: async capability => {
        asked.push(capability)
        return { kind: 'refused', reason: 'lease-budget' }
      },
    }
    expect(await service.declarationState(w.input)).toEqual({
      kind: 'refused',
      reason: 'lease-budget',
    })
    expect(asked).toEqual([{ category: 'tool', name: 'Shell' }])
    const tenant = tenantCodec.encode(w.input.tenant)
    expect(new Set(tenants)).toEqual(new Set([tenant.ok ? tenant.value : '']))
    opened = {
      permissionBasis: undefined,
      declarationState: async () => {
        throw new Error('fixture: governance threw')
      },
    }
    expect(await service.declarationState(w.input)).toEqual({ kind: 'unreadable' })
    const stranger = { ...w.input, tenant: {} as never }
    tenants.length = 0
    expect(await service.declarationState(stranger)).toEqual({ kind: 'unreadable' })
    expect(tenants).toEqual([])
  } finally {
    await mounted.dispose()
    await ctx.fiber.dispose()
  }
  expect(await service.declarationState(w.input)).toEqual({ kind: 'unreadable' })
})

/** The same source, asked at the gate of the host too: here a command comes to that one, over the gate it stands on. */
function answeringForHost(
  own: NonNullable<ReturnType<ToolPermissionPorts['source']>>,
): NonNullable<ReturnType<ToolPermissionPorts['source']>> {
  const host = entry!.governance.interpretations.find(
    value => value.binding.enforcementKey === 'tool.host',
  )!
  return {
    async readCurrent(context) {
      const read = structuredClone(await own.readCurrent(context)) as {
        request: PermissionBasisRequest
        reading: Extract<PermissionBasisReading, { kind: 'current' }>
      }
      if (context.gate.id === 'run') return read as never
      const { capabilityId, enforcementKey, implementationRef } = host.binding
      const { reference } = host.definition
      const asked = { definition: reference, capabilityId, enforcementKey }
      const { evaluation } = read.reading
      const { tenant } = evaluation.sources
      const request = { ...read.request, ...asked, implementationRef }
      const reading = {
        ...read.reading,
        request,
        evaluation: {
          ...evaluation,
          ...asked,
          declaration: { kind: 'available', definition: host.definition },
          sources: { ...evaluation.sources, tenant: { ...tenant, definition: reference } },
        },
      }
      return { ...read, request, reading } as never
    },
  }
}

it('the default authorization row adopts the current source on each call without a startup dependency', async () => {
  const w = world()
  const ctx = new Context()
  const standing = {
    read: async () => ({
      kind: 'member' as const,
      role: { model: { model: 'default-team', revision: '1' }, role: 'member' },
      qualifications: [],
      evidence: { record: 'standing-fixture', revision: '1' },
    }),
  }
  if (w.input.origin.kind !== 'agent-action') throw new Error('Agent fixture expected')
  w.request.operation = agentPermissionOperation(w.input.origin)
  const identity = await ctx.plugin(scope => {
    scope.provide(principalVerifierKey, w.authority.verifier)
    scope.provide(tenantStandingKey, standing)
    scope.provide(identityClockKey, {
      now: async () => {
        throw new Error('no expiring grant in this fixture')
      },
    })
    scope.provide(identityGovernanceKey, { queryCurrentTenant: async () => ({ kind: 'denied' }) })
    // The action resolution reads the judged definition from the catalog.
    scope.provide(toolCatalogKey, releaseCatalog(release))
    scope.provide(tenantIndependentSettingsKey, { valuesOf: async () => ({}) })
    new ReleaseToolContributionAuthority(scope, release, () => null)
  })
  const row = await ctx.plugin(authorization, {
    actionRules: {
      revision: 'live',
      rules: [{ id: 'shell', tool: 'Shell', definition: w.input.definition, effect: 'allow' }],
    },
  })
  const { origin, ...action } = w.input
  if (origin.kind !== 'agent-action') throw new Error('Agent fixture expected')
  const input = { ...action, ...origin, permissions: [], decision: null }
  try {
    expect(await ctx.agentActionAdmission.admit(input)).toMatchObject({
      ok: { kind: 'unavailable' },
    })
    const permissionBasis = w.ports.source()
    if (permissionBasis === undefined) throw new Error('Permission fixture absent')
    const source = await ctx.plugin(scope => {
      new CurrentPermissionService(scope, {
        identity: { verifier: w.authority.verifier, standing },
        runtime: async () => ({ permissionBasis: answeringForHost(permissionBasis) }),
      })
    })
    try {
      expect(await ctx.agentActionAdmission.admit(input)).toMatchObject({ ok: { kind: 'allow' } })
      const deny = structuredClone(w.current)
      deny.evaluation.sources.tenant.rule.pick = 'deny'
      w.set(deny)
      expect(await ctx.agentActionAdmission.admit(input)).toMatchObject({ ok: { kind: 'deny' } })
    } finally {
      await source.dispose()
    }
    expect(await ctx.agentActionAdmission.admit(input)).toMatchObject({
      ok: { kind: 'unavailable' },
    })
  } finally {
    await row.dispose()
    await identity.dispose()
    await ctx.fiber.dispose()
  }
})

it('does not let a carrier ask: the call it carries is judged for its own gate, and only a prohibition of its own refuses', async () => {
  const w = world()
  const check = createCurrentToolPermission(w.ports)
  const carrier = { ...w.input, carrier: true as const }
  w.current.evaluation.sources.tenant.rule.pick = 'ask'
  expect(await check.check(w.input)).toMatchObject({ kind: 'ask' })
  expect(await check.check(carrier)).toMatchObject({
    kind: 'allow',
    release: { by: 'carrier', grant: null },
  })
  w.authorize(onceFor(w))
  expect(await check.check(carrier)).toMatchObject({ release: { by: 'carrier' } })
  w.authorize(null)
  w.current.evaluation.sources.tenant.rule.pick = 'deny'
  expect(await check.check(carrier)).toMatchObject({
    kind: 'deny',
    category: 'rule',
    reason: 'permission-policy',
  })
})

it('needs the session inquiry of an action that asks, and of that one only', async () => {
  const w = world()
  const unread = createCurrentToolPermission({ ...w.ports, inquiry: async () => null })
  w.current.evaluation.sources.tenant.rule.pick = 'ask'
  expect(await unread.check(w.input)).toEqual({
    kind: 'unavailable',
    diagnostic: 'The session inquiry policy could not be read now.',
  })
  expect(await unread.check({ ...w.input, carrier: true })).toMatchObject({ kind: 'allow' })
  w.current.evaluation.sources.tenant.rule.pick = 'auto'
  expect(await unread.check(w.input)).toMatchObject({ kind: 'allow' })
})

it.each([
  ['a tenant that is not a minted one', (w: World) => ({ ...w.input, tenant: {} as never })],
  [
    'the work of a session that does not act for the tenant of the action',
    (w: World) => ({
      ...w.input,
      principal: okOf(
        w.authority.issuer.issueActingForTenant({
          actor: okOf(
            w.authority.issuer.issueSystem({ component: 'sessionWorkPrincipals' }),
            'actor',
          ),
          tenant: fixtureTenant('b'),
          work: { owner: 'session', work: 'session-1' },
        }),
        'principal',
      ),
    }),
  ],
])('answers undecidable, with its reason, to an action of %s', async (_what, given) => {
  const w = world()
  const check = createCurrentToolPermission(w.ports)
  expect(await check.check(given(w))).toEqual({
    kind: 'undecidable',
    diagnostic: 'The permission source answered for another request.',
  })
  expect(w.reads()).toBe(1)
})

it('denies an asking gate and says why when the session has nobody to ask', async () => {
  const w = world()
  w.current.evaluation.sources.tenant.rule.pick = 'ask'
  const policy = { onAsk: 'deny', denial: 'nobody-to-ask' } as const
  const check = createCurrentToolPermission({
    ...w.ports,
    inquiry: async () => ({ ...w.inquiry, inquiry: { ...w.inquiry.inquiry, policy } }),
  })
  expect(await check.check(w.input)).toMatchObject({
    kind: 'deny',
    category: 'rule',
    reason: 'nobody-to-ask',
    notice:
      'This action needs the approval of a person, and no person can be asked here. Continue without it, or stop and report what you need. If another agent dispatched this session, nothing it let you use covers this now: it can name this under `allow` when it dispatches again.',
  })
  const refuse = { onAsk: 'deny' } as const
  const never = { ...w.inquiry, inquiry: { ...w.inquiry.inquiry, policy: refuse } }
  const plain = createCurrentToolPermission({ ...w.ports, inquiry: async () => never })
  expect(await plain.check(w.input)).not.toHaveProperty('notice')
})

describe('a gate whose ceiling is ask, in a session that skips asking (关口的上界, E)', () => {
  const gates = entry.gates.map(gate =>
    gate.id === 'run' ? { ...gate, default: 'ask' as const, ceiling: 'ask' as const } : gate,
  )
  const governance = toolPermissionRelease({
    name: 'Shell',
    adoption: entry.asset.adoption,
    module: entry.module,
    definition: entry.definition,
    gates,
  })
  const run = governance.interpretations.find(v => v.binding.enforcementKey === 'tool.run')!

  function bounded(pick: string, gate: ToolPermissionAction['gate']) {
    const w = world()
    w.request.definition = run.definition.reference
    w.request.implementationRef = run.binding.implementationRef
    w.current.evaluation.definition = run.definition.reference
    w.current.evaluation.declaration = { kind: 'available', definition: run.definition }
    w.current.evaluation.sources.tenant.definition = run.definition.reference
    w.current.evaluation.sources.tenant.rule.pick = pick
    const policy = { onAsk: 'skip-ask' } as const
    const check = createCurrentToolPermission({
      ...w.ports,
      declarations: () => [{ ...releasedDeclaration(entry!), governance }],
      inquiry: async () => ({ ...w.inquiry, inquiry: { ...w.inquiry.inquiry, policy } }),
    })
    return check.check({ ...w.input, gate })
  }
  const ceilinged = { id: 'run', title: '执行', default: 'ask', ceiling: 'ask' } as const
  const plainGate = { id: 'run', title: '执行', default: 'ask' } as const

  it('asks a person when the tenant picked ask, refuses what it picked deny, and decides no auto it cannot pick', async () => {
    expect(await bounded('ask', ceilinged)).toMatchObject({ kind: 'ask' })
    expect(await bounded('deny', ceilinged)).toMatchObject({ kind: 'deny' })
    expect(await bounded('auto', ceilinged)).toMatchObject({ kind: 'undecidable' })
  })

  it('skips the ask as before when the gate the action belongs to carries no ceiling', async () => {
    expect(await bounded('ask', plainGate)).toMatchObject({
      kind: 'allow',
      release: { by: 'skip-ask' },
    })
  })
})

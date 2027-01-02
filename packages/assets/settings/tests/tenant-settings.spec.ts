import canonicalize from 'canonicalize'
import { describe, expect, it } from 'vitest'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import {
  createTenantSettings,
  decideSettingsChange,
  defineSettings,
  sameTarget,
  type PermissionItemView,
  type SettingDefinitions,
  type SettingsBasis,
  type SettingsChange,
  type SettingsFailure,
  type SettingsGrant,
  type SettingsSourceDescriptor,
  type SettingsState,
  type SettingsTarget,
  type SettingsTargetView,
  type SettingsUnsettledReason,
  type SettingView,
  type TenantSettingsPermissions,
  type TenantSettingsWriteResult,
  type WriteOutcome,
} from '../src/index.ts'

function tenantOf(account: string): TenantId {
  const parsed = tenantCodec.parse(
    JSON.stringify({ organization: `org_${'0'.repeat(26)}`, account: `acc_${account.repeat(26)}` }),
  )
  if (!parsed.ok) throw new Error('tenant fixture')
  return parsed.value
}
const tenantA = tenantOf('a')
const tenantB = tenantOf('b')
const LOGIN_A = 'login:a'
const WORK_A = 'work:a'
const presentation = {
  title: 'Item',
  description: 'What the item does',
  impact: 'Used on the next read',
  clear: 'The outer value applies again',
  adoption: 'next-read' as const,
}
function definitionOf(withNote = false): SettingDefinitions {
  const defined = defineSettings({
    providerId: 'harness',
    definitionId: 'tool.Shell',
    version: '1',
    groups: [
      { id: 'g', parentId: null, title: 'G', description: 'Group', order: 0 },
      ...(withNote
        ? [{ id: 'h', parentId: null, title: 'H', description: 'Other group', order: 1 }]
        : []),
    ],
    items: [
      {
        id: 'invoke',
        groupId: 'g',
        category: 'governance',
        presentation,
        valueSchema: {
          type: 'object',
          required: ['pick', 'allowedSet'],
          additionalProperties: false,
          properties: {
            pick: { enum: [null, 'deny', 'ask', 'auto'] },
            allowedSet: {
              anyOf: [
                { type: 'null' },
                { type: 'array', items: { enum: ['deny', 'ask', 'auto'] }, uniqueItems: true },
              ],
            },
            targets: {
              type: 'array',
              maxItems: 256,
              items: {
                type: 'object',
                additionalProperties: false,
                required: ['target', 'pick'],
                properties: {
                  target: { type: 'string', minLength: 1, maxLength: 2048 },
                  pick: { enum: ['deny', 'ask', 'auto'] },
                },
              },
            },
          },
        },
        default: { kind: 'value', value: { pick: 'ask', allowedSet: null } },
        merge: 'override',
        sensitivity: 'ordinary',
      },
      {
        id: 'verbose',
        groupId: 'g',
        category: 'preference',
        presentation,
        valueSchema: { type: 'boolean' },
        default: { kind: 'value', value: false },
        merge: 'override',
        sensitivity: 'ordinary',
      },
      {
        id: 'apiKey',
        groupId: 'g',
        category: 'binding',
        presentation,
        valueSchema: { type: 'string', minLength: 1 },
        default: { kind: 'absent' },
        merge: 'override',
        sensitivity: 'secret',
      },
      ...(withNote
        ? [
            {
              id: 'note',
              groupId: 'g',
              category: 'preference' as const,
              presentation,
              valueSchema: { type: 'string' },
              default: { kind: 'absent' as const },
              merge: 'override' as const,
              sensitivity: 'ordinary' as const,
            },
            {
              id: 'level',
              groupId: 'g',
              category: 'preference' as const,
              presentation: {
                ...presentation,
                enumLabels: [
                  { value: 'low', title: '低', description: '少做一点。' },
                  { value: 'high', title: '高', description: '多做一点。' },
                ],
              },
              valueSchema: { type: 'string', enum: ['low', 'high'] },
              default: { kind: 'value' as const, value: 'low' },
              merge: 'override' as const,
              sensitivity: 'ordinary' as const,
            },
            {
              id: 'wait',
              groupId: 'g',
              category: 'preference' as const,
              presentation: { ...presentation, unit: '分钟', byPerson: true as const },
              valueSchema: { type: 'integer', minimum: 1 },
              default: { kind: 'value' as const, value: 5 },
              merge: 'override' as const,
              sensitivity: 'ordinary' as const,
            },
            {
              id: 'free',
              groupId: 'h',
              category: 'preference' as const,
              presentation,
              valueSchema: {},
              default: { kind: 'absent' as const },
              merge: 'override' as const,
              sensitivity: 'ordinary' as const,
            },
          ]
        : []),
    ],
  })
  if (defined.kind !== 'defined') throw new Error(JSON.stringify(defined))
  return defined.definition
}
type Assigned = SettingsState['sources'][number]['values']
const PERMITS: Readonly<Record<string, boolean>> = { deny: false, ask: true, auto: true }

type Value = Readonly<{ pick: string | null; allowedSet: readonly string[] | null }>

const ORGANIZATION_SOURCE: SettingsSourceDescriptor = {
  sourceId: 'organization',
  ownerRef: 'governance',
  scope: { kind: 'organization', subjectRef: 'org' },
  authorityRevision: '1',
}
const TENANT_SOURCE: SettingsSourceDescriptor = {
  sourceId: 'tenant',
  ownerRef: 'governance',
  scope: { kind: 'tenant', subjectRef: 'tenant-a' },
  authorityRevision: '1',
}
const SESSION_SOURCE: SettingsSourceDescriptor = {
  sourceId: 'session',
  ownerRef: 'governance',
  scope: { kind: 'session', subjectRef: 'session-a' },
  authorityRevision: '1',
}

const ASSET_TARGET = { kind: 'asset', holdingRef: 'tool.Shell', scopeRef: 'tenant-a' } as const
const INDEPENDENT_TARGET = {
  kind: 'independent',
  providerId: 'harness',
  definitionId: 'tool.Shell',
  scopeRef: 'tenant-a',
} as const

function world(
  options: Readonly<{
    withNote?: boolean
    withSession?: boolean
    kind?: 'asset' | 'independent'
    mixed?: boolean
    secondIndependent?: boolean
    retired?: Readonly<{ reason: string; now: string }>
    experiment?: Readonly<{ consequence: string; owner: string; review: string }>
  }> = {},
) {
  const declared = definitionOf(options.withNote === true)
  const { retired, experiment } = options
  const standing = { ...(retired && { retired }), ...(experiment && { experiment }) }
  const definition: SettingDefinitions = {
    ...declared,
    items: declared.items.map(each =>
      each.id === 'verbose'
        ? { ...each, presentation: { ...each.presentation, ...standing } }
        : each,
    ),
  }
  const target: SettingsTarget = options.kind === 'independent' ? INDEPENDENT_TARGET : ASSET_TARGET
  const definitionRef = {
    providerId: 'harness',
    definitionId: 'tool.Shell',
    version: '1',
    digest: 'a'.repeat(64),
  }
  let state: SettingsState = {
    revision: 0,
    sources: [
      { id: 'organization', values: [] },
      { id: 'tenant', values: [] },
      ...(options.withSession === true ? [{ id: 'session', values: [] }] : []),
    ],
  }
  const calls: string[] = []
  const admitted: string[] = []
  const assetTenants = new Set<string>()
  const holdingReads = { total: 0 }
  const named: (readonly SettingsTarget[])[] = []
  const flags = {
    sources: null as readonly SettingsSourceDescriptor[] | null,
    grants: null as SettingsTargetView['grants'] | null,
    reply: null as TenantSettingsWriteResult | null,
    readThrows: false,
    assetThrows: false,
    catalog: 'ok' as 'ok' | 'unavailable' | 'partial' | 'duplicate' | 'not-held',
    organizationBound: null as readonly string[] | null,
    organizationPick: null as string | null,
    organizationReadable: true,
    declared: true,
    lose: false,
    tenantActions: ['set', 'clear'] as SettingsGrant['actions'],
    reject: null as SettingsFailure['reason'] | null,
    copyAsset: { category: 'tool', name: 'Shell' } as
      | { category: string; name: string }
      | undefined,
    shellAsset: { category: 'tool', name: 'Shell' } as
      | { category: string; name: string }
      | undefined,
    copies: 0,
    between: null as (() => void) | null,
    unsettled: null as SettingsUnsettledReason | null,
    /** What settling the Shell target does: it may drop values, and it may not come to its end. */
    settles: (() => true) as () => boolean,
  }
  const roots = new Map<string, { digest: string; result: TenantSettingsWriteResult }>()
  const writes: SettingsChange[] = []
  const view = (): SettingsTargetView => ({
    target,
    enabled: true,
    sources: flags.sources ?? [
      ORGANIZATION_SOURCE,
      TENANT_SOURCE,
      ...(options.withSession === true ? [SESSION_SOURCE] : []),
    ],
    definitionRef,
    definition,
    state,
    grants: flags.grants ?? [
      { sourceId: 'organization', actions: ['set', 'clear', 'lock', 'unlock'] },
      { sourceId: 'tenant', actions: flags.tenantActions },
    ],
  })
  const own = (itemId: string): Value | null => {
    const value = state.sources[1]!.values.find(entry => entry.itemId === itemId)?.value
    return value?.kind === 'value' ? (value.value as Value) : null
  }
  function assign(sourceId: string, itemId: string, value: unknown, locked = false) {
    state = {
      revision: state.revision + 1,
      sources: state.sources.map(source =>
        source.id !== sourceId
          ? source
          : {
              id: source.id,
              values: [
                ...source.values.filter(entry => entry.itemId !== itemId),
                { itemId, value: { kind: 'value', value: value as never }, locked },
              ],
            },
      ),
    }
  }
  function edit(change: (values: Assigned) => Assigned) {
    state = {
      ...state,
      sources: state.sources.map(source =>
        source.id === 'tenant' ? { ...source, values: change(source.values) } : source,
      ),
    }
  }
  const held = (): SettingsTargetView[] => captured().map(withAsset)
  const withGivenUp = (stored: SettingsState): SettingsState => ({
    ...stored,
    sources: stored.sources.map(source => ({
      ...source,
      values:
        source.id === 'tenant'
          ? [
              ...source.values,
              { itemId: 'given-up', value: { kind: 'value', value: 1 }, locked: false },
            ]
          : source.values,
    })),
  })
  const handedOut = (each: SettingsTargetView): SettingsBasis['views'][number] => {
    const { state: stored, ...rest } = each
    return flags.unsettled === null || !sameTarget(each.target, target)
      ? each
      : { ...rest, unsettled: { reason: flags.unsettled, stored: withGivenUp(stored) } }
  }
  const captured = (): SettingsTargetView[] =>
    flags.catalog === 'not-held'
      ? []
      : flags.catalog === 'duplicate'
        ? [view(), { ...view(), target: { ...ASSET_TARGET, holdingRef: 'tool.Shell.copy' } }]
        : [
            view(),
            ...Array.from({ length: flags.copies }, (_, index) => ({
              ...view(),
              target: { ...ASSET_TARGET, holdingRef: `tool.Shell.copy${index}` },
            })),
            ...(options.mixed === true ? [{ ...view(), target: INDEPENDENT_TARGET }] : []),
            ...(options.secondIndependent === true
              ? [{ ...view(), target: { ...INDEPENDENT_TARGET, providerId: 'aaa' } }]
              : []),
          ]
  const withAsset = (each: SettingsTargetView): SettingsTargetView => {
    const asset = each.target.kind === 'asset' ? assetOf(each.target.holdingRef) : undefined
    return asset === undefined ? each : { ...each, asset }
  }
  const assetOf = (holdingRef: string) =>
    /^tool\.Shell\.copy\d+$/.test(holdingRef)
      ? { category: 'tool', name: holdingRef }
      : holdingRef === 'tool.Shell.copy'
        ? flags.copyAsset
        : flags.shellAsset
  const permissions: TenantSettingsPermissions = {
    declared: () => flags.declared,
    async view({ itemId }): Promise<PermissionItemView | 'unavailable'> {
      calls.push('permissions.view')
      if (!flags.organizationReadable) return 'unavailable'
      const pick = own(itemId)?.pick ?? null
      const prohibitedAbove = flags.organizationPick === 'deny'
      return {
        title: 'Call the tools of this plugin',
        purpose: 'Whether its tools run, ask first or are refused',
        appliesAt: 'For each later call',
        choices: ['deny', 'ask', 'auto'].map(value => ({
          value,
          label: value,
          description: value,
          permitsOperation: PERMITS[value]!,
        })),
        default: 'ask',
        own: pick,
        targets: [],
        effective:
          prohibitedAbove || pick === 'deny'
            ? { kind: 'prohibited', by: prohibitedAbove ? 'organization' : 'tenant' }
            : { kind: 'value', value: pick ?? 'ask', source: pick === null ? 'default' : 'tenant' },
        bound: flags.organizationBound,
        editable: prohibitedAbove ? { kind: 'no', reason: 'prohibited-above' } : { kind: 'yes' },
      }
    },
    compose: ({ itemId, pick, target }) => {
      const allowedSet = own(itemId)?.allowedSet ?? null
      const kept = allowedSet === null ? null : [...allowedSet]
      if (!(pick in PERMITS)) return { kind: 'invalid' }
      return target === undefined
        ? { kind: 'value', value: { pick, allowedSet: kept } }
        : {
            kind: 'value',
            value: {
              pick: own(itemId)?.pick ?? null,
              allowedSet: kept,
              targets: [{ target, pick }],
            },
          }
    },
    cleared: ({ itemId, target }) => {
      const allowedSet = own(itemId)?.allowedSet ?? null
      if (target !== undefined) return { kind: 'clear' }
      return allowedSet === null
        ? { kind: 'clear' }
        : { kind: 'value', value: { pick: null, allowedSet: [...allowedSet] } }
    },
    unsettled: ({ itemId }) => ({
      title: 'Call the tools of this plugin',
      purpose: 'Whether its tools run, ask first or are refused',
      appliesAt: 'For each later call',
      choices: [],
      default: 'ask',
      own: own(itemId)?.pick ?? null,
      targets: [],
      effective: { kind: 'undeclared' },
      bound: null,
      editable: { kind: 'no', reason: 'not-a-source' },
    }),
    async judge({ pick }) {
      calls.push('permissions.judge')
      if (!PERMITS[pick]) return 'within'
      if (!flags.organizationReadable) return 'unavailable'
      if (flags.organizationPick === 'deny') return 'out-of-bound'
      return flags.organizationBound === null || flags.organizationBound.includes(pick)
        ? 'within'
        : 'out-of-bound'
    },
  }
  const face = createTenantSettings<string>({
    deploymentRef: 'deployment',
    principals: {
      async admit({ principal, tenant, action }) {
        calls.push('principals.admit')
        admitted.push(action)
        return principal === LOGIN_A && tenant === tenantA ? 'allowed' : 'denied'
      },
    },
    catalog: {
      async read(tenant, request): Promise<SettingsBasis | SettingsFailure> {
        calls.push('catalog.read')
        named.push(request.targets)
        if (flags.readThrows) throw new Error('the catalog is gone')
        if (tenant !== tenantA) return { kind: 'rejected', reason: 'forbidden' }
        if (flags.catalog === 'unavailable') return { kind: 'rejected', reason: 'unavailable' }
        const views = held().filter(
          ({ target: candidate }) =>
            request.targets.length === 0 ||
            request.targets.some(named => sameTarget(named, candidate)),
        )
        return {
          scopeKey: 'tenant-a',
          revision: String(state.revision),
          views: views.map(handedOut),
          completeness: flags.catalog === 'partial' ? 'partial' : 'complete',
          unavailableProviders: [],
        }
      },
      heldTarget: async (tenant, asset) => {
        assetTenants.add(String(tenant))
        holdingReads.total += 1
        calls.push('catalog.heldTarget')
        if (flags.assetThrows) throw new Error('the holding cannot be read')
        const found = held().find(({ target: candidate }) => {
          if (candidate.kind !== 'asset') return false
          const owner = assetOf(candidate.holdingRef)
          return owner?.category === asset.category && owner.name === asset.name
        })
        return found?.target.kind === 'asset' ? found.target : undefined
      },
    },
    permissions,
    async settle() {
      calls.push('settle')
      if (!flags.settles()) return
      if (flags.unsettled === 'definition_changed') flags.unsettled = null
      state = { ...state, revision: state.revision + 1 }
    },
    writer: {
      async write({ command, beforeWrite }) {
        calls.push('writer.write')
        if (flags.reply !== null) return flags.reply
        if (flags.reject !== null) return { kind: 'rejected', reason: flags.reject }
        const { requestId: _requestId, ...stable } = command
        const digest = canonicalize(stable)!
        const known = roots.get(command.operationId)
        if (known !== undefined)
          return known.digest === digest
            ? known.result
            : { kind: 'rejected', reason: 'operation_conflict' }
        const refused = await beforeWrite()
        if (refused !== null) return { kind: 'refused', outcome: refused }
        flags.between?.()
        flags.between = null
        const operation = { target: command.target, operationId: command.operationId }
        const decision =
          state.revision !== command.expectedRevision
            ? ({ kind: 'rejected', reason: 'revision_conflict' } as const)
            : decideSettingsChange({
                command,
                state,
                definition,
                definitionRef,
                grants: view().grants,
              })
        let result: TenantSettingsWriteResult
        if (decision.kind === 'rejected')
          result =
            decision.reason === 'revision_conflict' || decision.reason === 'locked'
              ? { kind: 'aborted', operation, reason: decision.reason }
              : decision
        else {
          if (decision.kind === 'changed') {
            state = decision.state
            writes.push(command)
          }
          result = {
            kind: 'committed',
            operation,
            revision: decision.state.revision,
            changed: decision.kind === 'changed',
          }
        }
        roots.set(command.operationId, { digest, result })
        if (flags.lose) throw new Error('the answer was lost')
        return result
      },
    },
  })
  return {
    face,
    calls,
    admitted,
    assetTenants,
    holdingReads,
    named,
    flags,
    writes,
    assign,
    edit,
    own,
    state: () => state,
  }
}

const SHELL = { kind: 'asset', category: 'tool', name: 'Shell' } as const
const ASSETS = { kind: 'asset' } as const
const GROUP = { id: 'g', title: 'G', description: 'Group' }
const ownerText = (view: SettingView) =>
  view.owner.kind === 'asset'
    ? `${view.owner.category}/${view.owner.name}`
    : `${view.owner.providerId}/${view.owner.definitionId}`
const item = (principal = LOGIN_A, tenant = tenantA, itemId = 'invoke') => ({
  principal,
  tenant,
  owner: SHELL,
  item: itemId,
})
const pick = (value: string, operation = `op-${value}`, expectedRevision = '0') => ({
  ...item(),
  operation,
  expectedRevision,
  value: { kind: 'permission' as const, pick: value },
})

describe('set', () => {
  it('S1 a login principal of the tenant writes a valid pick of a held, declared item under the current revision: written with the new revision', async () => {
    const w = world()
    expect(await w.face.set(pick('auto'))).toEqual({ kind: 'written', revision: '1' })
    expect(w.own('invoke')).toEqual({ pick: 'auto', allowedSet: null })
  })

  it('S2 the value equals the current value of the layer: no-change, nothing written', async () => {
    const w = world()
    w.assign('tenant', 'invoke', { pick: 'auto', allowedSet: null })
    expect(await w.face.set(pick('auto', 'again', '1'))).toEqual({ kind: 'no-change' })
    expect(w.state().revision).toBe(1)
  })

  it('S3 a principal without the right, or a target that is not its tenant: denied, and nothing is read', async () => {
    const w = world()
    expect(await w.face.set({ ...pick('deny'), principal: 'login:b' })).toEqual({
      kind: 'denied',
    })
    expect(await w.face.set({ ...pick('deny'), tenant: tenantB })).toEqual({ kind: 'denied' })
    expect(w.calls).toEqual(['principals.admit', 'principals.admit'])
  })

  it('S4 a principal that is not a login principal (a session work principal): denied, and nothing is read', async () => {
    const w = world()
    expect(await w.face.set({ ...pick('auto'), principal: WORK_A })).toEqual({ kind: 'denied' })
    expect(await w.face.clear({ ...pick('auto'), principal: WORK_A })).toEqual({ kind: 'denied' })
    expect(await w.face.describe(item(WORK_A))).toEqual({ kind: 'denied' })
    expect(
      await w.face.list({
        principal: WORK_A,
        tenant: tenantA,
        scope: ASSETS,
        after: null,
        limit: 10,
      }),
    ).toEqual({ kind: 'denied' })
    expect(w.calls.every(call => call === 'principals.admit')).toBe(true)
    expect(w.writes).toEqual([])
  })

  it('S5 the asset is not held, or the item is not declared: not-visible, nothing written', async () => {
    const w = world()
    expect(await w.face.set({ ...pick('deny'), item: 'missing' })).toEqual({ kind: 'not-visible' })
    w.flags.catalog = 'not-held'
    expect(await w.face.set(pick('deny'))).toEqual({ kind: 'not-visible' })
    expect(w.writes).toEqual([])
  })

  it('S6 the value does not match the declared type and values: invalid, nothing written', async () => {
    const w = world()
    expect(await w.face.set(pick('sometimes'))).toEqual({ kind: 'invalid' })
    expect(
      await w.face.set({
        ...item(undefined, undefined, 'verbose'),
        operation: 'verbose',
        expectedRevision: '0',
        value: { kind: 'ordinary', value: 'yes' },
      }),
    ).toEqual({ kind: 'invalid' })
    expect(w.calls).not.toContain('writer.write')
  })

  it('S7 a permission value that carries an allowed set: invalid, the layer takes a pick only', async () => {
    const w = world()
    const withSet = { kind: 'permission', pick: 'auto', allowedSet: ['ask'] }
    expect(await w.face.set({ ...pick('auto'), value: withSet as never })).toEqual({
      kind: 'invalid',
    })
    expect(
      await w.face.set({
        ...pick('auto'),
        value: { kind: 'ordinary', value: { pick: 'auto', allowedSet: ['ask'] } },
      }),
    ).toEqual({ kind: 'invalid' })
    expect(w.calls).not.toContain('writer.write')
  })

  it('S7b no governance declaration interprets the permission item now: not a source, whatever is written, and the writer is not asked', async () => {
    const w = world()
    w.flags.declared = false
    const refused = { kind: 'not-writable', reason: 'not-a-source' }
    const raw = { kind: 'ordinary' as const, value: { pick: 'auto', allowedSet: null } }
    expect(await w.face.set(pick('auto'))).toEqual(refused)
    expect(await w.face.set({ ...pick('auto'), value: raw })).toEqual(refused)
    const { value: _value, ...clear } = pick('auto')
    expect(await w.face.clear(clear)).toEqual(refused)
    expect(w.calls).not.toContain('writer.write')
  })

  it('S7 an allowed set the layer already holds stays after a successful set', async () => {
    const w = world()
    w.assign('tenant', 'invoke', { pick: null, allowedSet: ['deny', 'ask'] })
    expect(await w.face.set(pick('ask', 'keep', '1'))).toEqual({ kind: 'written', revision: '2' })
    expect(w.own('invoke')).toEqual({ pick: 'ask', allowedSet: ['deny', 'ask'] })
  })

  it('S8 a stale revision: conflict, nothing written', async () => {
    const w = world()
    w.assign('tenant', 'verbose', true)
    expect(await w.face.set(pick('deny', 'stale', '0'))).toEqual({ kind: 'conflict' })
    expect(w.own('invoke')).toBeNull()
  })

  it('S8 the target changes after the preparation and before the commit: conflict, this write does not happen', async () => {
    const w = world()
    w.flags.between = () => w.assign('tenant', 'invoke', { pick: 'ask', allowedSet: null })
    expect(await w.face.set(pick('deny'))).toEqual({ kind: 'conflict' })
    expect(w.own('invoke')).toEqual({ pick: 'ask', allowedSet: null })
  })

  it('S9 locked by an outer layer: not-writable locked, nothing written', async () => {
    const w = world()
    w.assign('organization', 'verbose', true, true)
    expect(
      await w.face.set({
        ...item(undefined, undefined, 'verbose'),
        operation: 'locked',
        expectedRevision: '1',
        value: { kind: 'ordinary', value: false },
      }),
    ).toEqual({ kind: 'not-writable', reason: 'locked' })
    expect(w.calls).not.toContain('writer.write')
  })

  it('S10 a pick that permits the operation outside the common allowed set: not-writable out-of-bound, nothing written', async () => {
    const w = world()
    w.flags.organizationBound = ['deny', 'ask']
    expect(await w.face.set(pick('auto'))).toEqual({
      kind: 'not-writable',
      reason: 'out-of-bound',
    })
    expect(w.writes).toEqual([])
    expect(await w.face.set(pick('deny', 'deny-under-bound'))).toEqual({
      kind: 'written',
      revision: '1',
    })
  })

  it('S10 a pick that permits the operation under an active prohibition above: not-writable out-of-bound', async () => {
    const w = world()
    w.flags.organizationPick = 'deny'
    expect(await w.face.set(pick('ask'))).toEqual({
      kind: 'not-writable',
      reason: 'out-of-bound',
    })
    expect(w.writes).toEqual([])
  })

  it('S11 a deny pick while an outer source is unreadable: written, a restriction does not depend on outer sources', async () => {
    const w = world()
    w.flags.organizationReadable = false
    expect(await w.face.set(pick('deny'))).toEqual({ kind: 'written', revision: '1' })
  })

  it('S12 another pick while an applicable source is unreadable: unavailable, nothing written', async () => {
    const w = world()
    w.flags.organizationReadable = false
    expect(await w.face.set(pick('auto'))).toEqual({ kind: 'unavailable' })
    expect(w.writes).toEqual([])
  })

  it('S13 the write was handed over and its answer lost: unknown; the same operation with the same input recalls the original result and writes once', async () => {
    const w = world()
    w.flags.lose = true
    expect(await w.face.set(pick('deny'))).toEqual({ kind: 'unknown' })
    w.flags.lose = false
    expect(await w.face.set(pick('deny'))).toEqual({ kind: 'written', revision: '1' })
    expect(w.writes).toHaveLength(1)
  })

  it('S13 the same operation with another input: conflict', async () => {
    const w = world()
    expect(await w.face.set(pick('deny', 'one'))).toEqual({ kind: 'written', revision: '1' })
    expect(await w.face.set(pick('ask', 'one'))).toEqual({ kind: 'conflict' })
    expect(w.writes).toHaveLength(1)
  })

  it('S-secret a secret item is not a source of this face: not-writable not-a-source', async () => {
    const w = world()
    expect(
      await w.face.set({
        ...item(undefined, undefined, 'apiKey'),
        operation: 'secret',
        expectedRevision: '0',
        value: { kind: 'secret', secret: 'k' },
      }),
    ).toEqual({ kind: 'not-writable', reason: 'not-a-source' })
  })
})

describe('clear', () => {
  const clear = (operation: string, expectedRevision: string, itemId = 'invoke') => ({
    ...item(undefined, undefined, itemId),
    operation,
    expectedRevision,
  })

  it('the layer has a value, the right and the revision are current: written, the layer no longer supplies the value', async () => {
    const w = world()
    w.assign('tenant', 'invoke', { pick: 'deny', allowedSet: null })
    expect(await w.face.clear(clear('clear', '1'))).toEqual({ kind: 'written', revision: '2' })
    expect(w.own('invoke')).toBeNull()
  })

  it('a clear of a permission item withdraws the pick and keeps an allowed set of the layer', async () => {
    const w = world()
    w.assign('tenant', 'invoke', { pick: 'deny', allowedSet: ['deny', 'ask'] })
    expect(await w.face.clear(clear('clear', '1'))).toEqual({ kind: 'written', revision: '2' })
    expect(w.own('invoke')).toEqual({ pick: null, allowedSet: ['deny', 'ask'] })
  })

  it('a pick for one target, and the clear of that target, reach the permission port with the target', async () => {
    const w = world()
    const site = 'https://example.com'
    const set = {
      ...pick('auto'),
      value: { kind: 'permission' as const, pick: 'auto', target: site },
    }
    expect(await w.face.set(set)).toEqual({ kind: 'written', revision: '1' })
    expect(w.own('invoke')).toEqual({
      pick: null,
      allowedSet: null,
      targets: [{ target: site, pick: 'auto' }],
    })
    expect(await w.face.clear({ ...clear('clear-site', '1'), target: site })).toEqual({
      kind: 'written',
      revision: '2',
    })
    expect(w.own('invoke')).toBeNull()
  })

  it('refuses a target on an ordinary item', async () => {
    const w = world()
    expect(
      await w.face.clear({ ...clear('c', '0', 'verbose'), target: 'https://example.com' }),
    ).toEqual({ kind: 'invalid' })
  })

  it('the layer has no value: no-change, nothing written', async () => {
    const w = world()
    expect(await w.face.clear(clear('clear', '0'))).toEqual({ kind: 'no-change' })
    expect(w.state().revision).toBe(0)
  })

  it('the other rows answer as set does: denied, not-visible, conflict, locked', async () => {
    const w = world()
    expect(await w.face.clear({ ...clear('c', '0'), principal: WORK_A })).toEqual({
      kind: 'denied',
    })
    expect(await w.face.clear(clear('c', '0', 'missing'))).toEqual({ kind: 'not-visible' })
    w.assign('tenant', 'invoke', { pick: 'deny', allowedSet: null })
    expect(await w.face.clear(clear('c', '0'))).toEqual({ kind: 'conflict' })
    w.assign('organization', 'verbose', true, true)
    expect(await w.face.clear(clear('v', '2', 'verbose'))).toEqual({
      kind: 'not-writable',
      reason: 'locked',
    })
  })
})

describe('an experiment', () => {
  it('is told of with what it may lead to, and is written like any other by the person', async () => {
    const experiment = { consequence: '话更多', owner: '示例', review: '0.2.0' }
    const at = item(LOGIN_A, tenantA, 'verbose')
    const plain = await world().face.describe(at)
    const w = world({ experiment })
    const faced = await w.face.describe(at)
    if (plain.kind !== 'described' || faced.kind !== 'described') throw new Error('not described')
    expect(faced.item).toEqual({
      ...plain.item,
      experiment: { ...experiment, impact: expect.any(String) },
    })
    expect(plain.item).not.toHaveProperty('experiment')
    expect(plain.item).not.toHaveProperty('retired')
    const value = { kind: 'ordinary', value: true } as const
    expect(
      await w.face.set({ ...at, operation: 'opt-in', expectedRevision: '0', value }),
    ).toMatchObject({ kind: 'written' })
  })
})

describe('an item that was given up', () => {
  const GONE = { reason: '贵而没人用', now: '照简短的说' }
  const listed = async (w: ReturnType<typeof world>) => {
    const page = { principal: LOGIN_A, tenant: tenantA, scope: ASSETS, after: null, limit: 10 }
    const got = await w.face.list(page)
    if (got.kind !== 'listed') throw new Error(got.kind)
    return got.items.find(({ item: id }) => id === 'verbose')
  }

  it('is not there for a tenant that never set it', async () => {
    const w = world({ retired: GONE })
    expect(await listed(w)).toBeUndefined()
    expect(await w.face.describe(item(LOGIN_A, tenantA, 'verbose'))).toEqual({
      kind: 'not-visible',
    })
  })

  it('tells a tenant that had set it why it went and what holds now, until it is cleared', async () => {
    const w = world({ retired: GONE })
    w.assign('tenant', 'verbose', true)
    expect(await listed(w)).toMatchObject({
      own: { kind: 'set', value: true },
      effective: { value: { kind: 'set', value: false }, source: 'default' },
      retired: GONE,
      editable: { kind: 'no', reason: 'not-a-source' },
    })
    const at = {
      ...item(LOGIN_A, tenantA, 'verbose'),
      expectedRevision: String(w.state().revision),
    }
    expect(
      await w.face.set({ ...at, operation: 'back', value: { kind: 'ordinary', value: true } }),
    ).toEqual({ kind: 'not-writable', reason: 'not-a-source' })
    expect(await w.face.clear({ ...at, operation: 'seen' })).toMatchObject({ kind: 'written' })
    expect(await listed(w)).toBeUndefined()
  })

  it('leaves the other items as they are, and says nothing where the settings cannot be read', async () => {
    const w = world({ retired: GONE })
    const other = await w.face.describe(item(LOGIN_A, tenantA, 'invoke'))
    expect(other).toEqual(await world().face.describe(item(LOGIN_A, tenantA, 'invoke')))
    w.flags.catalog = 'unavailable'
    expect(await w.face.describe(item(LOGIN_A, tenantA, 'verbose'))).toEqual({
      kind: 'unavailable',
    })
  })
})

describe('list and describe', () => {
  it('the login principal lists the items of its assets, each with declaration, revision, own, effective, bound and editability', async () => {
    const w = world()
    w.assign('tenant', 'invoke', { pick: 'deny', allowedSet: null })
    w.flags.organizationBound = ['deny', 'ask']
    const listed = await w.face.list({
      principal: LOGIN_A,
      tenant: tenantA,
      scope: ASSETS,
      after: null,
      limit: 10,
    })
    expect(listed).toMatchObject({ kind: 'listed', completeness: 'complete', next: null })
    if (listed.kind !== 'listed') throw new Error(JSON.stringify(listed))
    expect(listed.items.map(value => value.item)).toEqual(['apiKey', 'invoke', 'verbose'])
    expect(listed.items.find(value => value.item === 'invoke')).toMatchObject({
      kind: 'permission',
      revision: '1',
      own: 'deny',
      bound: ['deny', 'ask'],
      effective: { kind: 'prohibited', by: 'tenant' },
      editable: { kind: 'yes' },
      declaration: {
        title: 'Call the tools of this plugin',
        purpose: 'Whether its tools run, ask first or are refused',
        appliesAt: 'For each later call',
        clearEffect: presentation.clear,
      },
    })
    expect(listed.items.find(value => value.item === 'verbose')).toEqual({
      owner: SHELL,
      item: 'verbose',
      revision: '1',
      declaration: {
        title: presentation.title,
        purpose: presentation.description,
        appliesAt: '下一次读到这一项时起生效。',
        clearEffect: presentation.clear,
        group: GROUP,
      },
      kind: 'ordinary',
      valueSchema: { type: 'boolean' },
      default: { kind: 'set', value: false },
      own: { kind: 'unset' },
      effective: { value: { kind: 'set', value: false }, source: 'default' },
      lockedBy: null,
      editable: { kind: 'yes' },
    })
    expect(listed.items.find(value => value.item === 'apiKey')).toEqual({
      owner: SHELL,
      item: 'apiKey',
      revision: '1',
      declaration: {
        title: presentation.title,
        purpose: presentation.description,
        appliesAt: '下一次读到这一项时起生效。',
        clearEffect: presentation.clear,
        group: GROUP,
      },
      kind: 'secret',
      own: 'unreadable',
      official: 'unreadable',
      editable: { kind: 'no', reason: 'not-a-source' },
    })
  })

  it('pages come from one read and continue with next', async () => {
    const w = world()
    const first = await w.face.list({
      principal: LOGIN_A,
      tenant: tenantA,
      scope: ASSETS,
      after: null,
      limit: 2,
    })
    if (first.kind !== 'listed') throw new Error(JSON.stringify(first))
    expect(first.items.map(value => value.item)).toEqual(['apiKey', 'invoke'])
    expect(first.next).toBe('2')
    const second = await w.face.list({
      principal: LOGIN_A,
      tenant: tenantA,
      scope: ASSETS,
      after: first.next,
      limit: 2,
    })
    expect(second).toMatchObject({ kind: 'listed', next: null, items: [{ item: 'verbose' }] })
  })

  it('no right, or a target that is not its tenant: denied, the same as an absent target, and nothing is read', async () => {
    const w = world()
    expect(await w.face.describe(item(LOGIN_A, tenantB))).toEqual({ kind: 'denied' })
    expect(await w.face.describe(item('login:b'))).toEqual({ kind: 'denied' })
    expect(w.calls).toEqual(['principals.admit', 'principals.admit'])
  })

  it('describe of an asset that is not held or an undeclared item: not-visible', async () => {
    const w = world()
    expect(await w.face.describe(item(undefined, undefined, 'missing'))).toEqual({
      kind: 'not-visible',
    })
    w.flags.catalog = 'not-held'
    expect(await w.face.describe(item())).toEqual({ kind: 'not-visible' })
  })

  it('an asset named without its category matches several holdings: conflict', async () => {
    const w = world()
    w.flags.catalog = 'duplicate'
    w.flags.copyAsset = { category: 'other', name: 'Shell' }
    expect(await w.face.describe({ ...item(), owner: { kind: 'asset', name: 'Shell' } })).toEqual({
      kind: 'conflict',
    })
    expect(await w.face.describe(item())).toMatchObject({ kind: 'described' })
  })

  it('a source, the right or the storage is unreadable: unavailable, never a partial answer as a complete one', async () => {
    const w = world()
    w.flags.catalog = 'unavailable'
    expect(await w.face.describe(item())).toEqual({ kind: 'unavailable' })
    expect(
      await w.face.list({
        principal: LOGIN_A,
        tenant: tenantA,
        scope: ASSETS,
        after: null,
        limit: 10,
      }),
    ).toEqual({ kind: 'unavailable' })
    w.flags.catalog = 'ok'
    w.flags.organizationReadable = false
    expect(await w.face.describe(item())).toEqual({ kind: 'unavailable' })
    expect(
      await w.face.list({
        principal: LOGIN_A,
        tenant: tenantA,
        scope: ASSETS,
        after: null,
        limit: 10,
      }),
    ).toEqual({ kind: 'unavailable' })
    w.flags.organizationReadable = true
    w.flags.catalog = 'partial'
    expect(await w.face.describe(item(undefined, undefined, 'missing'))).toEqual({
      kind: 'unavailable',
    })
    expect(
      await w.face.list({
        principal: LOGIN_A,
        tenant: tenantA,
        scope: ASSETS,
        after: null,
        limit: 10,
      }),
    ).toMatchObject({ kind: 'listed', completeness: 'partial' })
  })

  it('an unreadable admission is unavailable and reads nothing', async () => {
    const w = world()
    const face = createTenantSettings<string>({
      deploymentRef: 'deployment',
      principals: {
        admit: async () => {
          throw new Error('admission absent')
        },
      },
      catalog: {
        read: async () => {
          throw new Error('must not read')
        },
        heldTarget: async () => undefined,
      },
      permissions: {} as TenantSettingsPermissions,
      settle: async () => {
        throw new Error('must not settle')
      },
      writer: {
        write: async () => {
          throw new Error('must not write')
        },
      },
    })
    expect(await face.describe(item())).toEqual({ kind: 'unavailable' })
    expect(await face.set(pick('deny'))).toEqual({ kind: 'unavailable' } satisfies WriteOutcome)
    expect(w.calls).toEqual([])
  })
})

describe('AS-19 the revision of a write is the revision of the view it was judged on', () => {
  const verbose = (operation: string, expectedRevision: string, value = true) => ({
    ...item(undefined, undefined, 'verbose'),
    operation,
    expectedRevision,
    value: { kind: 'ordinary' as const, value },
  })

  it('a permission item whose revision is newer than the judged view: conflict even if storage would accept it, nothing written', async () => {
    const w = world()
    w.flags.between = () => w.assign('tenant', 'verbose', true)
    expect(await w.face.set(pick('auto', 'newer', '1'))).toEqual({ kind: 'conflict' })
    expect(w.writes).toEqual([])
    expect(w.own('invoke')).toBeNull()
  })

  it('an ordinary item is held to the same comparison', async () => {
    const w = world()
    w.flags.between = () => w.assign('tenant', 'invoke', { pick: 'ask', allowedSet: null })
    expect(await w.face.set(verbose('newer', '1'))).toEqual({ kind: 'conflict' })
    expect(w.writes).toEqual([])
    expect(w.state().revision).toBe(0)
  })

  it('a revision older than the judged view: conflict, nothing written', async () => {
    const w = world()
    w.assign('tenant', 'invoke', { pick: 'ask', allowedSet: null })
    w.assign('tenant', 'invoke', { pick: 'ask', allowedSet: null })
    expect(await w.face.set(verbose('older', '1'))).toEqual({ kind: 'conflict' })
    expect(w.writes).toEqual([])
  })

  it('the comparison comes before the bound judgement: a stale pick that is out of bound answers conflict', async () => {
    const w = world()
    w.flags.organizationBound = ['deny']
    expect(await w.face.set(pick('auto', 'stale-out', '1'))).toEqual({ kind: 'conflict' })
    expect(w.calls).not.toContain('permissions.judge')
  })

  it('an operation the writer already knows is recalled with the revision it was sent with, not compared with the newer view', async () => {
    const w = world()
    expect(await w.face.set(pick('deny', 'known', '0'))).toEqual({ kind: 'written', revision: '1' })
    expect(await w.face.set(pick('deny', 'known', '0'))).toEqual({ kind: 'written', revision: '1' })
    expect(w.writes).toHaveLength(1)
  })
})

describe('the right to write the tenant source', () => {
  const setVerbose = (operation: string) => ({
    ...item(undefined, undefined, 'verbose'),
    operation,
    expectedRevision: '0',
    value: { kind: 'ordinary' as const, value: true },
  })

  it('a tenant source granted clear only: set is not-writable not-a-source and the writer is not reached', async () => {
    const w = world()
    w.flags.tenantActions = ['clear']
    expect(await w.face.set(setVerbose('s'))).toEqual({
      kind: 'not-writable',
      reason: 'not-a-source',
    })
    expect(w.calls).not.toContain('writer.write')
  })

  it('a tenant source granted set only: clear is not-writable not-a-source', async () => {
    const w = world()
    w.flags.tenantActions = ['set']
    expect(
      await w.face.clear({
        ...item(undefined, undefined, 'verbose'),
        operation: 'c',
        expectedRevision: '0',
      }),
    ).toEqual({ kind: 'not-writable', reason: 'not-a-source' })
  })

  it('a tenant source with no grant while another source holds one: not-writable not-a-source', async () => {
    const w = world()
    w.flags.tenantActions = []
    expect(await w.face.set(setVerbose('s'))).toEqual({
      kind: 'not-writable',
      reason: 'not-a-source',
    })
  })

  it('a tenant source granted set only: the item is editable in the view', async () => {
    const w = world()
    w.flags.tenantActions = ['set']
    expect(await w.face.describe(item(undefined, undefined, 'verbose'))).toMatchObject({
      item: { editable: { kind: 'yes' } },
    })
  })

  it('a tenant source granted clear only: the item is not editable in the view', async () => {
    const w = world()
    w.flags.tenantActions = ['clear']
    expect(await w.face.describe(item(undefined, undefined, 'verbose'))).toMatchObject({
      item: { editable: { kind: 'no', reason: 'not-a-source' } },
    })
  })
})

describe('the answer to a rejection of the writer', () => {
  const rejections: readonly (readonly [SettingsFailure['reason'], WriteOutcome])[] = [
    ['invalid_input', { kind: 'invalid' }],
    ['limit_exceeded', { kind: 'invalid' }],
    ['incompatible', { kind: 'invalid' }],
    ['forbidden', { kind: 'denied' }],
    ['revision_conflict', { kind: 'conflict' }],
    ['definition_changed', { kind: 'conflict' }],
    ['operation_conflict', { kind: 'conflict' }],
    ['locked', { kind: 'not-writable', reason: 'locked' }],
    ['unsupported', { kind: 'not-writable', reason: 'not-a-source' }],
    ['unavailable', { kind: 'unavailable' }],
    ['basis_changed', { kind: 'unavailable' }],
    ['closing', { kind: 'unavailable' }],
  ]
  it.each(rejections)('%s', async (reason, outcome) => {
    const w = world()
    w.flags.reject = reason
    expect(await w.face.set(pick('deny'))).toEqual(outcome)
  })
})

describe('an ordinary item in the view', () => {
  const view = async (w: ReturnType<typeof world>) => {
    const described = await w.face.describe(item(undefined, undefined, 'verbose'))
    if (described.kind !== 'described') throw new Error(JSON.stringify(described))
    return described.item
  }

  it('a value of the tenant layer: own is set, and the tenant supplies the effective value', async () => {
    const w = world()
    w.assign('tenant', 'verbose', true)
    expect(await view(w)).toMatchObject({
      own: { kind: 'set', value: true },
      effective: { value: { kind: 'set', value: true }, source: 'tenant' },
      lockedBy: null,
      editable: { kind: 'yes' },
    })
  })

  it('a value of the organization layer: own stays unset, the organization supplies the effective value, not locked', async () => {
    const w = world()
    w.assign('organization', 'verbose', true)
    expect(await view(w)).toMatchObject({
      own: { kind: 'unset' },
      effective: { value: { kind: 'set', value: true }, source: 'organization' },
      lockedBy: null,
      editable: { kind: 'yes' },
    })
  })

  it('no value in any layer: the default supplies the effective value', async () => {
    const w = world()
    expect(await view(w)).toMatchObject({ effective: { source: 'default' } })
  })

  it('locked by the organization: lockedBy organization and the item is not editable, locked', async () => {
    const w = world()
    w.assign('organization', 'verbose', true, true)
    expect(await view(w)).toMatchObject({
      lockedBy: 'organization',
      effective: { source: 'organization' },
      editable: { kind: 'no', reason: 'locked' },
    })
  })

  it('locked by the tenant layer itself: not reported as locked by the organization, still editable', async () => {
    const w = world()
    w.assign('tenant', 'verbose', true, true)
    expect(await view(w)).toMatchObject({ lockedBy: null, editable: { kind: 'yes' } })
  })

  it('locked above but the tenant has no right to set: not-a-source takes precedence over locked', async () => {
    const w = world()
    w.flags.tenantActions = []
    w.assign('organization', 'verbose', true, true)
    expect(await view(w)).toMatchObject({ editable: { kind: 'no', reason: 'not-a-source' } })
  })
})

describe('the numbers the face accepts are whole strings', () => {
  const stale = ['x0', '0x', ' 0', '0 ', '0\n', '00', '-1', '1000000000000000']
  it.each(stale)('expected revision %j: invalid, nothing read for the write', async revision => {
    const w = world()
    expect(await w.face.set(pick('deny', 'bad', revision))).toEqual({ kind: 'invalid' })
    expect(w.calls).not.toContain('writer.write')
  })

  it('the largest revision of fifteen digits is a revision', async () => {
    const w = world()
    expect(await w.face.set(pick('deny', 'big', '999999999999999'))).toEqual({ kind: 'conflict' })
  })

  const cursors = ['x1', '1x', ' 1', '1\n', '01', '1000000000']
  it.each(cursors)('page cursor %j: unavailable', async after => {
    const w = world()
    expect(
      await w.face.list({ principal: LOGIN_A, tenant: tenantA, scope: ASSETS, after, limit: 1 }),
    ).toEqual({
      kind: 'unavailable',
    })
  })

  it('a cursor of nine digits is a cursor', async () => {
    const w = world()
    expect(
      await w.face.list({
        principal: LOGIN_A,
        tenant: tenantA,
        scope: ASSETS,
        after: '999999999',
        limit: 1,
      }),
    ).toMatchObject({ kind: 'listed', items: [], next: null })
  })
})

describe('which asset a query names', () => {
  const named = (category: string | undefined, name: string) => ({
    ...item(),
    owner:
      category === undefined
        ? { kind: 'asset' as const, name }
        : { kind: 'asset' as const, category, name },
  })

  it('a name with another category: not-visible', async () => {
    const w = world()
    expect(await w.face.describe(named('other', 'Shell'))).toEqual({ kind: 'not-visible' })
  })

  it('a category with another name: not-visible', async () => {
    const w = world()
    expect(await w.face.describe(named('tool', 'Other'))).toEqual({ kind: 'not-visible' })
  })

  it('a name without a category names the asset of any category', async () => {
    const w = world()
    expect(await w.face.describe(named(undefined, 'Shell'))).toMatchObject({ kind: 'described' })
  })

  it('two holdings that differ in the category only: the query with the category finds one, the query without it conflicts', async () => {
    const w = world()
    w.flags.catalog = 'duplicate'
    w.flags.copyAsset = { category: 'other', name: 'Shell' }
    expect(await w.face.describe(named('tool', 'Shell'))).toMatchObject({
      item: { owner: { category: 'tool', name: 'Shell' } },
    })
    expect(await w.face.describe(named('other', 'Shell'))).toMatchObject({
      item: { owner: { category: 'other', name: 'Shell' } },
    })
    expect(await w.face.describe(named(undefined, 'Shell'))).toEqual({ kind: 'conflict' })
  })

  it('two holdings that differ in the name only: each query finds its own', async () => {
    const w = world()
    w.flags.catalog = 'duplicate'
    w.flags.copyAsset = { category: 'tool', name: 'Other' }
    expect(await w.face.describe(named('tool', 'Shell'))).toMatchObject({
      item: { owner: { name: 'Shell' } },
    })
    expect(await w.face.describe(named(undefined, 'Other'))).toMatchObject({
      item: { owner: { name: 'Other' } },
    })
  })

  it('a list with an asset query keeps only the matching asset', async () => {
    const w = world()
    w.flags.catalog = 'duplicate'
    w.flags.copyAsset = { category: 'other', name: 'Shell' }
    const listed = await w.face.list({
      principal: LOGIN_A,
      tenant: tenantA,
      scope: { kind: 'asset', asset: { category: 'other', name: 'Shell' } },
      after: null,
      limit: 10,
    })
    if (listed.kind !== 'listed') throw new Error(JSON.stringify(listed))
    expect(listed.items.map(ownerText)).toEqual(['other/Shell', 'other/Shell', 'other/Shell'])
  })

  it('a list with a category keeps the assets of that category only, in one read', async () => {
    const w = world()
    w.flags.catalog = 'duplicate'
    w.flags.copyAsset = { category: 'other', name: 'Shell' }
    const listed = await w.face.list({
      principal: LOGIN_A,
      tenant: tenantA,
      scope: { kind: 'asset', category: 'other' },
      after: null,
      limit: 10,
    })
    if (listed.kind !== 'listed') throw new Error(JSON.stringify(listed))
    expect(listed.items.map(ownerText)).toEqual(['other/Shell', 'other/Shell', 'other/Shell'])
  })

  it('a list across assets orders by category, then name, then item', async () => {
    const w = world()
    w.flags.catalog = 'duplicate'
    w.flags.copyAsset = { category: 'tool', name: 'Alpha' }
    const listed = await w.face.list({
      principal: LOGIN_A,
      tenant: tenantA,
      scope: ASSETS,
      after: null,
      limit: 10,
    })
    if (listed.kind !== 'listed') throw new Error(JSON.stringify(listed))
    expect(listed.items.map(value => `${ownerText(value)}/${value.item}`)).toEqual([
      'tool/Alpha/apiKey',
      'tool/Alpha/invoke',
      'tool/Alpha/verbose',
      'tool/Shell/apiKey',
      'tool/Shell/invoke',
      'tool/Shell/verbose',
    ])
  })

  it('a list across assets orders by category before name', async () => {
    const w = world()
    w.flags.catalog = 'duplicate'
    w.flags.copyAsset = { category: 'alpha', name: 'Zed' }
    const listed = await w.face.list({
      principal: LOGIN_A,
      tenant: tenantA,
      scope: ASSETS,
      after: null,
      limit: 10,
    })
    if (listed.kind !== 'listed') throw new Error(JSON.stringify(listed))
    expect(listed.items.map(ownerText)).toEqual([
      'alpha/Zed',
      'alpha/Zed',
      'alpha/Zed',
      'tool/Shell',
      'tool/Shell',
      'tool/Shell',
    ])
  })

  it('a view that came without the name of its asset makes the list unavailable, not shorter', async () => {
    const w = world({ mixed: true })
    const list = (scope: Parameters<typeof w.face.list>[0]['scope']) =>
      w.face.list({ principal: LOGIN_A, tenant: tenantA, scope, after: null, limit: 10 })
    expect(await list(ASSETS)).toMatchObject({ kind: 'listed' })
    w.flags.shellAsset = undefined
    expect(await list(ASSETS)).toEqual({ kind: 'unavailable' })
    expect(await list({ kind: 'independent' })).toMatchObject({ kind: 'listed' })
  })
})

describe('the tenant source and its grant decide whether the face may write', () => {
  const setVerbose = (operation: string, expectedRevision = '0') => ({
    ...item(undefined, undefined, 'verbose'),
    operation,
    expectedRevision,
    value: { kind: 'ordinary' as const, value: true },
  })
  const clearVerbose = (operation: string, expectedRevision = '0') => ({
    ...item(undefined, undefined, 'verbose'),
    operation,
    expectedRevision,
  })
  const NOT_A_SOURCE = { kind: 'not-writable', reason: 'not-a-source' } as const
  const ALL_GRANTS = ['set', 'clear', 'lock', 'unlock'] as const

  it('a view with no tenant source: set and clear are not-writable not-a-source, the item is not editable, and the writer is not reached', async () => {
    const w = world()
    w.flags.sources = [ORGANIZATION_SOURCE]
    expect(await w.face.set(setVerbose('s'))).toEqual(NOT_A_SOURCE)
    expect(await w.face.clear(clearVerbose('c'))).toEqual(NOT_A_SOURCE)
    expect(await w.face.describe(item(undefined, undefined, 'verbose'))).toMatchObject({
      item: { own: { kind: 'unset' }, editable: { kind: 'no', reason: 'not-a-source' } },
    })
    expect(w.calls).not.toContain('writer.write')
  })

  it('a view with two tenant sources has no single layer to write: not-writable not-a-source even when both are granted', async () => {
    const w = world()
    w.flags.sources = [
      ORGANIZATION_SOURCE,
      TENANT_SOURCE,
      { ...TENANT_SOURCE, sourceId: 'tenant-2' },
    ]
    w.flags.grants = [
      { sourceId: 'organization', actions: ALL_GRANTS },
      { sourceId: 'tenant', actions: ALL_GRANTS },
      { sourceId: 'tenant-2', actions: ALL_GRANTS },
    ]
    expect(await w.face.set(setVerbose('s'))).toEqual(NOT_A_SOURCE)
    expect(await w.face.clear(clearVerbose('c'))).toEqual(NOT_A_SOURCE)
    expect(await w.face.describe(item(undefined, undefined, 'verbose'))).toMatchObject({
      item: { editable: { kind: 'no', reason: 'not-a-source' } },
    })
    expect(w.calls).not.toContain('writer.write')
  })

  it('a tenant source that has no grant row at all: set and clear are not-writable not-a-source', async () => {
    const w = world()
    w.flags.grants = [{ sourceId: 'organization', actions: ALL_GRANTS }]
    expect(await w.face.set(setVerbose('s'))).toEqual(NOT_A_SOURCE)
    expect(await w.face.clear(clearVerbose('c'))).toEqual(NOT_A_SOURCE)
    expect(w.calls).not.toContain('writer.write')
  })

  it('a tenant source granted lock and unlock only: neither set nor clear is allowed', async () => {
    const w = world()
    w.flags.tenantActions = ['lock', 'unlock']
    expect(await w.face.set(setVerbose('s'))).toEqual(NOT_A_SOURCE)
    expect(await w.face.clear(clearVerbose('c'))).toEqual(NOT_A_SOURCE)
  })

  it('a grant of clear alone is enough to clear, a grant of set alone is enough to set', async () => {
    const w = world()
    w.assign('tenant', 'verbose', true)
    w.flags.tenantActions = ['clear']
    expect(await w.face.clear(clearVerbose('c', '1'))).toEqual({ kind: 'written', revision: '2' })
    w.flags.tenantActions = ['set']
    expect(await w.face.set(setVerbose('s', '2'))).toEqual({ kind: 'written', revision: '3' })
  })

  it('the item locked by the tenant layer itself is still written by the tenant', async () => {
    const w = world()
    w.assign('tenant', 'verbose', false, true)
    expect(await w.face.set(setVerbose('s', '1'))).toEqual({ kind: 'written', revision: '2' })
    expect(await w.face.describe(item(undefined, undefined, 'verbose'))).toMatchObject({
      item: { own: { kind: 'set', value: true } },
    })
  })
})

describe('the answer to an aborted, committed or unknown write', () => {
  const operation = {
    target: { kind: 'asset', holdingRef: 'tool.Shell', scopeRef: 'tenant-a' } as const,
    operationId: 'op-deny',
  }
  const aborted: readonly (readonly [string, WriteOutcome])[] = [
    ['forbidden', { kind: 'denied' }],
    ['revision_conflict', { kind: 'conflict' }],
    ['definition_changed', { kind: 'conflict' }],
    ['locked', { kind: 'not-writable', reason: 'locked' }],
    ['incompatible', { kind: 'invalid' }],
    ['cancelled', { kind: 'unavailable' }],
    ['sealed', { kind: 'unavailable' }],
  ]
  it.each(aborted)('aborted %s', async (reason, outcome) => {
    const w = world()
    w.flags.reply = { kind: 'aborted', operation, reason: reason as never }
    expect(await w.face.set(pick('deny'))).toEqual(outcome)
  })

  it('committed with a change: written with the revision of the commit as text', async () => {
    const w = world()
    w.flags.reply = { kind: 'committed', operation, revision: 7, changed: true }
    expect(await w.face.set(pick('deny'))).toEqual({ kind: 'written', revision: '7' })
  })

  it('committed without a change: no-change', async () => {
    const w = world()
    w.flags.reply = { kind: 'committed', operation, revision: 7, changed: false }
    expect(await w.face.set(pick('deny'))).toEqual({ kind: 'no-change' })
  })

  it('an unknown answer of the writer is unknown, not a success or a failure', async () => {
    const w = world()
    w.flags.reply = { kind: 'unknown', operation }
    expect(await w.face.set(pick('deny'))).toEqual({ kind: 'unknown' })
  })
})

describe('which layer an ordinary item reports', () => {
  const noteOf = async (w: ReturnType<typeof world>) => {
    const described = await w.face.describe(item(undefined, undefined, 'note'))
    if (described.kind !== 'described') throw new Error(JSON.stringify(described))
    return described.item
  }

  it('no default and no value in any layer: the default, own and effective are all unset, and no layer supplies it', async () => {
    const w = world({ withNote: true })
    expect(await noteOf(w)).toMatchObject({
      default: { kind: 'unset' },
      own: { kind: 'unset' },
      effective: { value: { kind: 'unset' }, source: null },
      lockedBy: null,
      editable: { kind: 'yes' },
    })
  })

  it('an ordinary item carries the names its declaration gives its enum values, its unit, and that it is a person who sets it; one without them carries none', async () => {
    const w = world({ withNote: true })
    const described = async (itemId: string) => {
      const read = await w.face.describe(item(undefined, undefined, itemId))
      if (read.kind !== 'described') throw new Error(JSON.stringify(read))
      return read.item
    }
    expect(await described('level')).toMatchObject({
      kind: 'ordinary',
      enumLabels: [
        { value: 'low', title: '低', description: '少做一点。' },
        { value: 'high', title: '高', description: '多做一点。' },
      ],
    })
    expect(await described('wait')).toMatchObject({
      kind: 'ordinary',
      unit: '分钟',
      byPerson: true,
    })
    const note = await described('note')
    expect('enumLabels' in note || 'unit' in note || 'byPerson' in note).toBe(false)
  })

  it('a value of the tenant layer for an item with no default: the tenant supplies it', async () => {
    const w = world({ withNote: true })
    w.assign('tenant', 'note', 'hello')
    expect(await noteOf(w)).toMatchObject({
      default: { kind: 'unset' },
      own: { kind: 'set', value: 'hello' },
      effective: { value: { kind: 'set', value: 'hello' }, source: 'tenant' },
    })
  })

  it('a value of a layer that is neither the tenant nor the organization: it is effective but no named layer supplies it, and it locks nothing', async () => {
    const w = world({ withSession: true })
    w.assign('session', 'verbose', true)
    expect(await w.face.describe(item(undefined, undefined, 'verbose'))).toMatchObject({
      item: {
        own: { kind: 'unset' },
        effective: { value: { kind: 'set', value: true }, source: null },
        lockedBy: null,
        editable: { kind: 'yes' },
      },
    })
  })
})

describe('what the face passes on to its ports', () => {
  it('each method asks admission for its own action', async () => {
    const w = world()
    await w.face.list({ principal: LOGIN_A, tenant: tenantA, scope: ASSETS, after: null, limit: 1 })
    await w.face.describe(item())
    await w.face.set(pick('deny'))
    await w.face.clear({ ...item(), operation: 'c', expectedRevision: '1' })
    expect(w.admitted).toEqual(['list', 'describe', 'set', 'clear'])
  })

  it('a set hands the writer one command that names the tenant source, the item, the revision as a number and the value', async () => {
    const w = world()
    await w.face.set({
      ...item(undefined, undefined, 'verbose'),
      operation: 'cmd',
      expectedRevision: '0',
      value: { kind: 'ordinary', value: true },
    })
    expect(w.writes).toEqual([
      {
        protocol: 'settings/1',
        requestId: 'cmd',
        operationId: 'cmd',
        target: { kind: 'asset', holdingRef: 'tool.Shell', scopeRef: 'tenant-a' },
        definitionRef: {
          providerId: 'harness',
          definitionId: 'tool.Shell',
          version: '1',
          digest: 'a'.repeat(64),
        },
        expectedRevision: 0,
        sourceId: 'tenant',
        itemId: 'verbose',
        action: { kind: 'set', value: true },
      },
    ])
  })

  it('a clear of an ordinary item hands the writer a clear of the tenant source under the given revision', async () => {
    const w = world()
    w.assign('tenant', 'verbose', true)
    await w.face.clear({
      ...item(undefined, undefined, 'verbose'),
      operation: 'cmd',
      expectedRevision: '1',
    })
    expect(w.writes).toMatchObject([
      {
        operationId: 'cmd',
        expectedRevision: 1,
        sourceId: 'tenant',
        itemId: 'verbose',
        action: { kind: 'clear' },
      },
    ])
  })

  it.each([
    ['an operation that is not an id', { operation: 'not an id' }],
    ['an empty operation', { operation: '' }],
    ['an item that is not an id', { item: 'not an id' }],
    ['an empty item', { item: '' }],
  ])('%s: invalid before anything is read', async (_name, change) => {
    const w = world()
    expect(await w.face.set({ ...pick('deny'), ...change })).toEqual({ kind: 'invalid' })
    expect(
      await w.face.clear({ ...item(), operation: 'c', expectedRevision: '0', ...change }),
    ).toEqual({
      kind: 'invalid',
    })
    expect(w.calls.filter(call => call !== 'principals.admit')).toEqual([])
  })

  it.each(['verbose', 'free'])(
    'a permission pick for the item %s, which is not a permission item: invalid, nothing written',
    async itemId => {
      const w = world({ withNote: true })
      expect(
        await w.face.set({
          ...item(undefined, undefined, itemId),
          operation: 'wrong-kind',
          expectedRevision: '0',
          value: { kind: 'permission', pick: 'auto' },
        }),
      ).toEqual({ kind: 'invalid' })
      expect(w.calls).not.toContain('writer.write')
    },
  )

  it('a clear of a secret item is not-writable not-a-source', async () => {
    const w = world()
    expect(
      await w.face.clear({
        ...item(undefined, undefined, 'apiKey'),
        operation: 'secret',
        expectedRevision: '0',
      }),
    ).toEqual({ kind: 'not-writable', reason: 'not-a-source' })
    expect(w.calls).not.toContain('writer.write')
  })

  it('a basis whose stored values do not fit its definition is unavailable, never a partial answer', async () => {
    const w = world()
    w.assign('tenant', 'ghost', true)
    expect(
      await w.face.list({
        principal: LOGIN_A,
        tenant: tenantA,
        scope: ASSETS,
        after: null,
        limit: 10,
      }),
    ).toEqual({ kind: 'unavailable' })
    expect(await w.face.describe(item())).toEqual({ kind: 'unavailable' })
    expect(await w.face.set(pick('deny', 'ghost', '1'))).toEqual({ kind: 'unavailable' })
    expect(w.calls).not.toContain('writer.write')
  })

  it('a catalog that throws is unavailable for list, describe, set and clear', async () => {
    const w = world()
    w.flags.readThrows = true
    expect(
      await w.face.list({
        principal: LOGIN_A,
        tenant: tenantA,
        scope: ASSETS,
        after: null,
        limit: 10,
      }),
    ).toEqual({ kind: 'unavailable' })
    expect(await w.face.describe(item())).toEqual({ kind: 'unavailable' })
    expect(await w.face.set(pick('deny'))).toEqual({ kind: 'unavailable' })
    expect(await w.face.clear({ ...item(), operation: 'c', expectedRevision: '0' })).toEqual({
      kind: 'unavailable',
    })
    expect(w.calls).not.toContain('writer.write')
  })

  it.each([1, 7, 100])(
    'every page of %i reads the catalog once and no holding, however many the tenant holds',
    async limit => {
      const w = world({ retired: { reason: 'r', now: 'n' } })
      w.flags.copies = 40
      const items: string[] = []
      let pages = 0
      let after: string | null = null
      do {
        const listed = await w.face.list({
          principal: LOGIN_A,
          tenant: tenantA,
          scope: ASSETS,
          after,
          limit,
        })
        if (listed.kind !== 'listed') throw new Error(JSON.stringify(listed))
        pages += 1
        expect({ captures: w.named.length, holdings: w.holdingReads.total }).toEqual({
          captures: pages,
          holdings: 0,
        })
        items.push(...listed.items.map(each => `${ownerText(each)}/${each.item}`))
        after = listed.next
      } while (after !== null)
      const held = [
        'tool/Shell',
        ...Array.from({ length: 40 }, (_, at) => `tool/tool.Shell.copy${at}`),
      ]
      expect(items).toEqual(held.sort().flatMap(each => [`${each}/apiKey`, `${each}/invoke`]))
    },
  )

  it('one item, or the settings of one asset, reads that holding alone, however many the tenant holds', async () => {
    const w = world()
    w.flags.copies = 40
    expect(await w.face.describe(item())).toMatchObject({ kind: 'described' })
    expect(await w.face.set(pick('auto'))).toMatchObject({ kind: 'written' })
    expect(
      await w.face.list({
        principal: LOGIN_A,
        tenant: tenantA,
        scope: { kind: 'asset', asset: { category: 'tool', name: 'Shell' } },
        after: null,
        limit: 100,
      }),
    ).toMatchObject({ kind: 'listed', next: null })
    expect(w.holdingReads.total).toBe(3)
    expect(w.named).toEqual([[ASSET_TARGET], [ASSET_TARGET], [ASSET_TARGET]])
  })

  it('an asset that is held without settings, or not held, lists empty and describes as not visible', async () => {
    const w = world()
    w.flags.catalog = 'not-held'
    expect(
      await w.face.list({
        principal: LOGIN_A,
        tenant: tenantA,
        scope: { kind: 'asset', asset: { category: 'tool', name: 'Shell' } },
        after: null,
        limit: 100,
      }),
    ).toEqual({ kind: 'listed', items: [], next: null, completeness: 'complete' })
    expect(await w.face.describe(item())).toEqual({ kind: 'not-visible' })
    expect(w.named).toEqual([])
  })

  it('an asset whose holding cannot be read is unavailable, not missing', async () => {
    const w = world()
    w.flags.assetThrows = true
    expect(
      await w.face.list({
        principal: LOGIN_A,
        tenant: tenantA,
        scope: { kind: 'asset', asset: { category: 'tool', name: 'Shell' } },
        after: null,
        limit: 10,
      }),
    ).toEqual({ kind: 'unavailable' })
    expect(await w.face.describe(item())).toEqual({ kind: 'unavailable' })
    expect(w.calls).not.toContain('writer.write')
  })
})

describe('the page size of a list', () => {
  const page = async (w: ReturnType<typeof world>, limit: number, after: string | null = null) => {
    const listed = await w.face.list({
      principal: LOGIN_A,
      tenant: tenantA,
      scope: ASSETS,
      after,
      limit,
    })
    if (listed.kind !== 'listed') throw new Error(JSON.stringify(listed))
    return listed
  }

  it.each([0, -3, Number.NaN])('a limit of %s answers one item', async limit => {
    const listed = await page(world(), limit)
    expect(listed.items.map(value => value.item)).toEqual(['apiKey'])
    expect(listed.next).toBe('1')
  })

  it('a limit with a fraction counts whole items', async () => {
    const listed = await page(world(), 2.9)
    expect(listed.items).toHaveLength(2)
    expect(listed.next).toBe('2')
  })

  it('a limit that reaches the end leaves no next', async () => {
    const listed = await page(world(), 3)
    expect(listed.items).toHaveLength(3)
    expect(listed.next).toBeNull()
  })

  it('a limit above one hundred answers one hundred items and a next that continues after them', async () => {
    const w = world()
    w.flags.copies = 40
    const first = await page(w, 100000)
    expect(first.items).toHaveLength(100)
    expect(first.next).toBe('100')
    const rest = await page(w, 100000, first.next)
    expect(rest.items).toHaveLength(23)
    expect(rest.next).toBeNull()
  })

  it('the cursor 0 is the first page', async () => {
    const w = world()
    expect((await page(w, 2, '0')).items.map(value => value.item)).toEqual(['apiKey', 'invoke'])
  })
})

describe('the numbers the face accepts are whole strings, more shapes', () => {
  it.each(['', '+1', '1.5', '1e3', '٣', '0\r', '\t1'])(
    'expected revision %j: invalid',
    async revision => {
      const w = world()
      expect(await w.face.set(pick('deny', 'bad', revision))).toEqual({ kind: 'invalid' })
      expect(
        await w.face.clear({ ...item(), operation: 'bad', expectedRevision: revision }),
      ).toEqual({
        kind: 'invalid',
      })
      expect(w.calls).not.toContain('writer.write')
    },
  )

  it.each(['', '+1', '1.5', '1e3', '٣', '\t1', '0\r'])(
    'page cursor %j: unavailable',
    async after => {
      const w = world()
      expect(
        await w.face.list({ principal: LOGIN_A, tenant: tenantA, scope: ASSETS, after, limit: 1 }),
      ).toEqual({
        kind: 'unavailable',
      })
    },
  )
})

const INDEPENDENT = {
  kind: 'independent',
  providerId: 'harness',
  definitionId: 'tool.Shell',
} as const

describe('who a setting belongs to and which half a list asks for (tables seven and eight)', () => {
  async function listed(
    w: ReturnType<typeof world>,
    scope: Parameters<typeof w.face.list>[0]['scope'],
  ) {
    const page = await w.face.list({
      principal: LOGIN_A,
      tenant: tenantA,
      scope,
      after: null,
      limit: 100,
    })
    if (page.kind !== 'listed') throw new Error(JSON.stringify(page))
    return page.items
  }

  it('the asset list has no independent item, the independent list no asset item, and together they are all', async () => {
    const w = world({ mixed: true })
    const assets = await listed(w, { kind: 'asset' })
    const independent = await listed(w, { kind: 'independent' })
    expect(assets.map(value => value.owner)).toEqual([SHELL, SHELL, SHELL])
    expect(independent.map(value => value.owner)).toEqual([INDEPENDENT, INDEPENDENT, INDEPENDENT])
    const all = [...assets, ...independent].map(value => `${value.owner.kind}/${value.item}`)
    expect(new Set(all).size).toBe(6)
  })

  it('an independent target answers for itself and the list reads no holding', async () => {
    const w = world({ mixed: true })
    await listed(w, { kind: 'independent' })
    expect([...w.assetTenants]).toEqual([])
  })

  it('an asset query never finds an independent target, and an independent query never an asset one', async () => {
    const independent = world({ kind: 'independent' })
    const at = (owner: Parameters<typeof independent.face.describe>[0]['owner']) => ({
      ...item(),
      owner,
      item: 'verbose',
    })
    expect(await independent.face.describe(at(SHELL))).toEqual({ kind: 'not-visible' })
    expect(await independent.face.describe(at(INDEPENDENT))).toMatchObject({
      kind: 'described',
      item: { owner: INDEPENDENT, item: 'verbose', declaration: { group: GROUP } },
    })
    expect(await independent.face.describe(at({ ...INDEPENDENT, definitionId: 'other' }))).toEqual({
      kind: 'not-visible',
    })
    const asset = world()
    expect(await asset.face.describe(at(INDEPENDENT))).toEqual({ kind: 'not-visible' })
  })

  it('two independent owners: each is found by its provider, and the list orders by owner, then item', async () => {
    const w = world({ kind: 'independent', secondIndependent: true })
    const at = (providerId: string) => ({
      ...item(),
      owner: { ...INDEPENDENT, providerId },
      item: 'verbose',
    })
    expect(await w.face.describe(at('aaa'))).toMatchObject({
      kind: 'described',
      item: { owner: { ...INDEPENDENT, providerId: 'aaa' } },
    })
    expect(await w.face.describe(at('harness'))).toMatchObject({
      kind: 'described',
      item: { owner: INDEPENDENT },
    })
    expect(await w.face.describe(at('zzz'))).toEqual({ kind: 'not-visible' })
    const items = await listed(w, { kind: 'independent' })
    expect(
      items.map(
        view => `${view.owner.kind === 'independent' ? view.owner.providerId : ''}/${view.item}`,
      ),
    ).toEqual([
      'aaa/apiKey',
      'aaa/invoke',
      'aaa/verbose',
      'harness/apiKey',
      'harness/invoke',
      'harness/verbose',
    ])
  })

  it('an item reports the group it is declared in', async () => {
    const w = world({ kind: 'independent', withNote: true })
    const at = (itemId: string) => ({ ...item(), owner: INDEPENDENT, item: itemId })
    expect(await w.face.describe(at('free'))).toMatchObject({
      item: { declaration: { group: { id: 'h', title: 'H', description: 'Other group' } } },
    })
    expect(await w.face.describe(at('note'))).toMatchObject({
      item: { declaration: { group: GROUP } },
    })
  })
})

describe('one set of value operations for both kinds of target (I-14)', () => {
  async function outcomes(kind: 'asset' | 'independent') {
    const w = world({ kind })
    const owner = kind === 'asset' ? SHELL : INDEPENDENT
    const at = (operation: string, expectedRevision: string) => ({
      principal: LOGIN_A,
      tenant: tenantA,
      owner,
      item: 'verbose',
      operation,
      expectedRevision,
    })
    const ordinary = (value: unknown) => ({ kind: 'ordinary' as const, value: value as never })
    return [
      await w.face.set({ ...at('write', '0'), value: ordinary(true) }),
      await w.face.set({ ...at('again', '1'), value: ordinary(true) }),
      await w.face.set({ ...at('stale', '0'), value: ordinary(false) }),
      await w.face.set({ ...at('wrong', '1'), value: ordinary('yes') }),
      await w.face.clear(at('clear', '1')),
    ]
  }

  it('write, no change, a stale revision, an invalid value and a clear end the same for both kinds', async () => {
    const asset = await outcomes('asset')
    expect(asset).toEqual([
      { kind: 'written', revision: '1' },
      { kind: 'no-change' },
      { kind: 'conflict' },
      { kind: 'invalid' },
      { kind: 'written', revision: '2' },
    ])
    expect(await outcomes('independent')).toEqual(asset)
  })
})

describe('a target whose stored values do not stand under its declaration of now', () => {
  const list = (w: ReturnType<typeof world>) =>
    w.face.list({ principal: LOGIN_A, tenant: tenantA, scope: ASSETS, after: null, limit: 100 })
  const verbose = (operation: string, expectedRevision: string) => ({
    ...item(undefined, undefined, 'verbose'),
    operation,
    expectedRevision,
  })
  function unsettled(reason: SettingsUnsettledReason = 'definition_changed') {
    const w = world()
    w.flags.copies = 1
    w.assign('tenant', 'verbose', true)
    w.assign('tenant', 'invoke', { pick: 'deny', allowedSet: ['deny', 'ask'] })
    w.flags.unsettled = reason
    return w
  }
  const drop = (w: ReturnType<typeof world>, itemId: string) => () => {
    w.edit(values => values.filter(value => value.itemId !== itemId))
    return true
  }

  it.each(['definition_changed', 'basis_changed', 'incompatible'] as const)(
    'U1 %s: every row of it says so, with what was set and nothing in force; the other asset is listed as before, and the list is complete',
    async reason => {
      const w = unsettled(reason)
      const listed = await list(w)
      if (listed.kind !== 'listed') throw new Error(JSON.stringify(listed))
      expect(listed.completeness).toBe('complete')
      const kinds = (name: string) =>
        listed.items.flatMap(row =>
          row.owner.kind === 'asset' && row.owner.name === name ? [[row.item, row.kind]] : [],
        )
      expect(kinds('Shell')).toEqual([
        ['apiKey', 'secret'],
        ['invoke', 'unsettled'],
        ['verbose', 'unsettled'],
      ])
      expect(kinds('tool.Shell.copy0')).toEqual([
        ['apiKey', 'secret'],
        ['invoke', 'permission'],
        ['verbose', 'ordinary'],
      ])
      const said = {
        kind: 'unsettled',
        revision: '2',
        // By the names people know them by; of one that is declared no more, its id is all there is.
        reason: expect.stringContaining(`（${presentation.title}、given-up）`),
        now: expect.any(String),
      }
      const none = { kind: 'no', reason: 'not-a-source' }
      expect(await w.face.describe(item(undefined, undefined, 'verbose'))).toMatchObject({
        item: {
          ...said,
          shown: {
            kind: 'ordinary',
            own: { kind: 'set', value: true },
            effective: { value: { kind: 'unset' }, source: null },
            editable: none,
          },
        },
      })
      expect(await w.face.describe(item())).toMatchObject({
        item: {
          ...said,
          shown: {
            kind: 'permission',
            own: 'deny',
            effective: { kind: 'undeclared' },
            editable: none,
          },
        },
      })
      expect(w.calls).not.toContain('settle')
    },
  )

  it('U2 nothing is set under it: conflict, and neither the writer nor a settling is asked', async () => {
    const w = unsettled()
    expect(await w.face.set(pick('auto', 'loosen', '2'))).toEqual({ kind: 'conflict' })
    expect(
      await w.face.set({ ...verbose('v', '2'), value: { kind: 'ordinary', value: false } }),
    ).toEqual({ kind: 'conflict' })
    expect(w.calls).not.toContain('settle')
    expect(w.calls).not.toContain('writer.write')
  })

  it('U3 a clear settles the target first, then takes back that item alone', async () => {
    const w = unsettled()
    expect(await w.face.clear(verbose('clear', '2'))).toEqual({ kind: 'written', revision: '4' })
    expect(w.own('verbose')).toBeNull()
    expect(w.own('invoke')).toEqual({ pick: 'deny', allowedSet: ['deny', 'ask'] })
  })

  it('U4 clearing a pick keeps the allowed set of the layer', async () => {
    const w = unsettled()
    expect(await w.face.clear({ ...item(), operation: 'clear', expectedRevision: '2' })).toEqual({
      kind: 'written',
      revision: '4',
    })
    expect(w.own('invoke')).toEqual({ pick: null, allowedSet: ['deny', 'ask'] })
  })

  it('U5 what the settling gave up is cleared already: written, and nothing else is', async () => {
    const w = unsettled()
    w.flags.settles = drop(w, 'verbose')
    expect(await w.face.clear(verbose('clear', '2'))).toEqual({ kind: 'written', revision: '3' })
    expect(w.calls).not.toContain('writer.write')
  })

  it('U6 a clear on a revision that moved on is a conflict before anything is settled', async () => {
    const w = unsettled()
    expect(await w.face.clear(verbose('clear', '1'))).toEqual({ kind: 'conflict' })
    expect(w.calls).not.toContain('settle')
  })

  it('U7 a settling that does not come to its end, throws, or leaves the target as it was: unavailable, and nothing is cleared', async () => {
    for (const settles of [
      () => false,
      () => {
        throw new Error('the store is away')
      },
    ]) {
      const w = unsettled()
      w.flags.settles = settles
      expect(await w.face.clear(verbose('clear', '2'))).toEqual({ kind: 'unavailable' })
      expect(w.own('verbose')).toBe(true)
    }
    const w = unsettled('incompatible')
    expect(await w.face.clear(verbose('clear', '2'))).toEqual({ kind: 'unavailable' })
    expect(w.writes).toEqual([])
  })
})

// @module-tag slow
import { afterEach, describe, expect, it } from 'vitest'
import { type AgentMeasureEvent } from '@omne-harness/agent'
import { testAdoption } from '@omne-harness/agent/testing'
import {
  decodeAgentExecutionId,
  decodeAgentOperationId,
  decodeInputId,
  type AcceptedInput,
  type AgentExecutionId,
  type RuntimeConditions,
  type SelectedModel,
} from '@omne-harness/agent-contract'
import {
  agentExecutionControlKey,
  agentNestedActionsKey,
  agentExecutionRecoveryKey,
  agentInstanceProvisionKey,
  agentInstancesKey,
  agentPublicationAuthorityKey,
  type AgentInstanceProvisionService,
  type AgentInstancesService,
} from '@omne-harness/agent-cordis-contract/cordis'
import { agentHostPlugin } from '@omne-harness/agent-host-local/cordis'
import type { Outcome } from '@omne-harness/operation-result'
import type { Plugin } from '@deepseek-ai/cordis'
import { rowDeclarationOf } from '../../../src/row.ts'
import { serveProfile } from '../../../src/profile.ts'
import { agentHostRow, createAgentHostRow } from '../../../src/rows/agent-host/index.ts'
import { agentInstancesRow } from '../../../src/rows/agent-instances/index.ts'
import type { RowId } from '../../../src/types.ts'
import { declared, loadTree, makeBase, type LoadedTree } from '../session-fixtures/tree.ts'
import { disabledTelemetryRow } from '../telemetry/support.ts'
import {
  INJECTS,
  caller,
  definition,
  hostConfig,
  hostDoubles,
  principalObject,
  scope,
  type HostDoubles,
  type Inject,
} from './doubles.ts'
import { READINESS_TIMEOUT_MS } from '../../support/readiness.ts'

const release: Array<() => Promise<void> | void> = []
afterEach(async () => {
  for (const close of release.splice(0).reverse()) await close()
})

type Started = Readonly<{ tree: LoadedTree; doubles: HostDoubles }>

async function start(options: {
  omit: Inject | null
  config?: unknown
  directory?: boolean
  row?: Plugin
}): Promise<Started> {
  const base = makeBase()
  release.push(() => base.release())
  const complete = options.omit === null
  const doubles = hostDoubles(options.omit)
  const tree = await loadTree({
    base,
    rows: [
      disabledTelemetryRow(),
      doubles.spec,
      declared(options.row ?? agentHostRow, options.config ?? hostConfig),
      ...(options.directory === true ? [declared(agentInstancesRow)] : []),
    ],
    entryObjects: options.omit === 'agentHostPrincipal' ? [] : [principalObject()],
    readinessTimeoutMs: complete && options.config === undefined ? READINESS_TIMEOUT_MS : 1500,
  })
  release.push(() => tree.dispose())
  return { tree, doubles }
}

type Schema = { '~standard': { validate(value: unknown): { issues?: unknown } } }
function acceptedBy(schema: unknown, value: unknown): boolean {
  expect(schema).toBeDefined()
  return (schema as Schema)['~standard'].validate(value).issues === undefined
}
const accepts = (value: unknown) => acceptedBy(agentHostRow.Config, value)

function ok<T>(outcome: Outcome<T, unknown>): T {
  if ('failure' in outcome) throw new Error(`expected success, got ${JSON.stringify(outcome)}`)
  return outcome.ok
}

async function turns(count = 20): Promise<void> {
  for (let turn = 0; turn < count; turn += 1) await new Promise(resolve => setTimeout(resolve, 0))
}

describe('the agent-host row: declaration and configuration', () => {
  it('is the real row and equals the table row of the assembly page, in the business phase', () => {
    // Each row has its own entries; what they are entries of is the same.
    const told = (row: Plugin) => {
      const declared = rowDeclarationOf(row)
      return {
        ...declared,
        entries: declared?.entries?.map(entry => entry.key),
        fixed: declared?.fixed?.map(plugin => plugin.name),
      }
    }
    const declaration = told(agentHostRow)
    expect(declaration).toEqual({
      row: 'agent-host',
      implementation: 'real',
      manifest: {
        provides: [
          'agentPublicationAuthority',
          'agentExecutionRecovery',
          'agentExecutionControl',
          'agentNestedActions',
          'agentInstanceProvision',
          'agentCacheWarmth',
          'toolProgramAdmission',
        ],
        injects: [...INJECTS, 'telemetry', 'tenantIndependentSettings'],
        phase: 'business',
        sameProviderGroup: null,
        asks: { services: ['agentExtensions', 'agentDecisionCards'], points: [] },
      },
      lifecycle: { kind: 'body', phase: 'business' },
      swap: 'implementation',
      contracts: {
        agentCacheWarmth: 'agentCacheWarmth/1',
        agentExecutionControl: 'agentExecutionControl/1',
        agentExecutionRecovery: 'agentExecutionRecovery/1',
        agentInstanceProvision: 'agentInstanceProvision/1',
        agentNestedActions: 'agentNestedActions/1',
        agentPublicationAuthority: 'agentPublicationAuthority/1',
        toolProgramAdmission: 'toolProgramAdmission/1',
      },
      fixed: ['agent-cache-warmth-settings', 'agent-cache-warmth', 'agent-program-admission'],
      entries: [
        'agentPublicationAuthority',
        'agentExecutionRecovery',
        'agentExecutionControl',
        'agentNestedActions',
        'agentInstanceHost',
        'agentInstanceProvision',
      ],
    })
    const table = serveProfile().stubManifests.get('agent-host' as RowId)
    expect(declaration.manifest).toEqual(table)
    const withInputs = createAgentHostRow({ measure: () => {} })
    expect(told(withInputs)).toEqual(declaration)
  })

  it('accepts the factory configuration with `instanceIdleMs` and `jointCommits` that list `message`', () => {
    expect(accepts(hostConfig)).toBe(true)
    expect(accepts({ ...hostConfig, jointCommits: ['message', 'custody'] })).toBe(true)
  })

  it('refuses a missing configuration, an unknown field, a zero idle time and a repeated kind', () => {
    expect(accepts(undefined)).toBe(false)
    expect(accepts({ ...hostConfig, tenant: 'org' })).toBe(false)
    expect(accepts({ ...hostConfig, instanceIdleMs: 0 })).toBe(false)
    expect(accepts({ ...hostConfig, jointCommits: ['message', 'message'] })).toBe(false)
  })

  it('accepts the optional call limit `maxLoopCalls` and refuses a zero one', () => {
    expect(accepts({ ...hostConfig, maxLoopCalls: 50 })).toBe(true)
    expect(accepts({ ...hostConfig, maxLoopCalls: 0 })).toBe(false)
  })

  it('accepts the optional waits after broken-off replies, none among them, and refuses a negative one', () => {
    expect(accepts({ ...hostConfig, brokenReplyDelaysMs: [1000, 5000] })).toBe(true)
    expect(accepts({ ...hostConfig, brokenReplyDelaysMs: [] })).toBe(true)
    expect(accepts({ ...hostConfig, brokenReplyDelaysMs: [-1] })).toBe(false)
    expect(accepts({ ...hostConfig, brokenReplyDelaysMs: 1000 })).toBe(false)
  })

  it('refuses `jointCommits` without `message`, which the member schema alone accepts', () => {
    for (const jointCommits of [[], ['custody', 'processed']]) {
      const value = { ...hostConfig, jointCommits }
      expect(acceptedBy(agentHostPlugin.Config, value), JSON.stringify(jointCommits)).toBe(true)
      expect(accepts(value), JSON.stringify(jointCommits)).toBe(false)
    }
  })
})

describe('the agent-host row: on test stand-ins of its injects', () => {
  it('is ACTIVE and provides the faces of the page', { timeout: 60_000 }, async () => {
    const { tree } = await start({ omit: null })
    expect(tree.allActive).toBe(true)
    expect(tree.state('agent-host')).toMatchObject({ state: 'ACTIVE', missing: [] })
    for (const key of [
      agentPublicationAuthorityKey,
      agentExecutionRecoveryKey,
      agentExecutionControlKey,
      agentNestedActionsKey,
      agentInstanceProvisionKey,
    ])
      expect(tree.service(key), key).toBeDefined()
  })

  it.each(INJECTS)(
    'without `%s` stays PENDING and names exactly that key',
    { timeout: 60_000 },
    async key => {
      const { tree } = await start({ omit: key })
      expect(tree.state('agent-host')).toMatchObject({ state: 'PENDING', missing: [key] })
      expect(tree.service(agentInstanceProvisionKey)).toBeUndefined()
      expect(tree.service(agentPublicationAuthorityKey)).toBeUndefined()
    },
  )

  it('acquires an instance through the provision face', { timeout: 60_000 }, async () => {
    const { tree } = await start({ omit: null, directory: true })
    const provision =
      tree.service<AgentInstanceProvisionService<string>>(agentInstanceProvisionKey)!
    const acquired = await provision.acquire({ ...caller, scope, definition })
    expect(acquired).toMatchObject({ ok: { instance: expect.any(String) } })
  })

  it('fails the row on a configuration the plugin refuses', { timeout: 60_000 }, async () => {
    const { tree } = await start({ omit: null, config: { ...hostConfig, instanceIdleMs: 0 } })
    expect(tree.state('agent-host').state).toBe('FAILED')
    expect(tree.service(agentInstanceProvisionKey)).toBeUndefined()
  })

  it('fails the row on `jointCommits` without `message`', { timeout: 60_000 }, async () => {
    const { tree } = await start({ omit: null, config: { ...hostConfig, jointCommits: [] } })
    expect(tree.state('agent-host').state).toBe('FAILED')
    expect(tree.service(agentInstanceProvisionKey)).toBeUndefined()
  })

  it(
    'registers a business-phase handle whose stop is settled with no instance',
    { timeout: 60_000 },
    async () => {
      const { tree } = await start({ omit: null })
      const report = await tree.shutdown()
      const outcome = report.outcomes.find(entry => entry.row === 'agent-host')
      expect(outcome?.phase).toBe('business')
      expect(outcome?.result).toEqual({ kind: 'settled' })
    },
  )
})

const evidence = (record: string) => ({
  owner: 'row-test',
  record,
  revision: '1',
  digest: `test:${record}`,
})
const adoption = (name: string) => ({
  owner: 'row-test',
  name,
  revision: '1',
  digest: `test:${name}`,
})

const conditions: RuntimeConditions = {
  source: evidence('conditions'),
  configuration: adoption('configuration'),
  progression: { kind: 'evaluate-completion', basis: evidence('progression') },
  model: adoption('model'),
  context: evidence('context'),
  bindings: [],
  segments: [],
}

const selected = {
  recipient: { route: 'route-1', profile: testAdoption('profile') },
  resolution: { kind: 'resolved', selectable: true },
  parameters: [],
  tools: evidence('tools'),
  evidence: evidence('selected'),
} as unknown as SelectedModel

function acceptedInput(): AcceptedInput {
  return {
    id: ok(decodeInputId('row-input')),
    content: {
      id: `msg_${'d'.repeat(24)}`,
      role: 'user',
      blocks: [
        { kind: 'text', id: 'blk_1', visibility: { toHuman: true, toModel: true }, text: 'go' },
      ],
    } as unknown as AcceptedInput['content'],
    source: evidence('input-source'),
    priority: 'ordinary',
  }
}

async function invoke(row: Plugin, execution: AgentExecutionId) {
  const started = await start({ omit: null, directory: true, row })
  const { tree, doubles } = started
  const { controls } = doubles
  controls.adoptions.define(definition, {
    definition: {
      category: 'AgentDefinition',
      type: 'master',
      summary: 'Works on what the person asks for.',
      name: 'tool',
      references: [],
      attributes: [],
    },
    extensions: [],
  })
  controls.conditions.define(execution, conditions)
  controls.selection.select.always(() => ({ ok: selected }))
  const provision = tree.service<AgentInstanceProvisionService<string>>(agentInstanceProvisionKey)!
  const directory = tree.service<AgentInstancesService<string>>(agentInstancesKey)!
  const { instance } = ok(await provision.acquire({ ...caller, scope, definition }))
  const runtime = ok(await directory.resolve({ ...caller, instance }))
  const answer = await runtime.invoke({
    ...caller,
    execution,
    operation: ok(decodeAgentOperationId(`${execution}-invoke`)),
    initial: [acceptedInput()],
    grant: evidence('grant'),
    attendance: 'attended',
  })
  return { ...started, answer }
}

describe('the agent-host row: construction inputs reach the runtimes it builds', () => {
  it(
    'hands `measure` to the runtime, so an invoke emits the acceptance segment',
    { timeout: 60_000 },
    async () => {
      const events: AgentMeasureEvent[] = []
      const execution = ok(decodeAgentExecutionId('row-measured-execution'))
      const { answer } = await invoke(
        createAgentHostRow({ measure: event => events.push(event) }),
        execution,
      )
      ok(answer)
      await turns()
      const accept = events.filter(event => event.pass === 'accept')
      expect(accept.map(event => event.phase)).toEqual(['start', 'end'])
      expect(accept.every(event => event.execution === execution)).toBe(true)
    },
  )
})

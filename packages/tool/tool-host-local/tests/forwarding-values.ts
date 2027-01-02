import { ordinaryReturnFixture } from '@omne-harness/tool-contract/testing'

import { fail, succeed } from '@omne-harness/operation-result'
import { createMemoryToolLedgerStore } from '@omne-harness/tool/testing'
import type { CallRecord, ToolLedgerStore } from '@omne-harness/tool'
import {
  encodeToolInvocationRef,
  type FixedToolRequest,
  type ToolDefinition,
  type ToolForwardIntent,
  type ToolInvokeRequest,
} from '@omne-harness/tool-contract'
import {
  decodeToolRevision,
  decodeToolResultVersion,
  toolInvokeRequestOf,
  type ToolForwardParent,
} from '@omne-harness/tool-contract/provider'
import {
  createLocalInvocationSource,
  createLocalStartCoordinator,
} from '@omne-harness/tool-host-local'
import {
  adoption,
  currentDefinitions,
  evidence,
  request,
  startOf,
  tenantA,
} from './coordinator-values.ts'

export function ok<T>(result: { ok: T } | { failure: unknown }): T {
  if ('failure' in result) throw new Error(JSON.stringify(result.failure))
  return result.ok
}
export const targetIntent: ToolForwardIntent = {
  name: 'read_file',
  command: null,
  arguments: {
    kind: 'object',
    entries: [{ key: 'path', value: { kind: 'string', value: 'a.txt' } }],
  },
}
export function toolsDefinition(): ToolDefinition {
  const definition = request().availability.definition
  return {
    name: 'Tools',
    adoption: adoption('Tools'),
    description: definition.description,
    requiredCapabilities: [],
    backgroundAllowed: false,
    declarations: definition.declarations,
    kind: 'commands',
    encoding: 'wrapped',
    commands: [
      {
        name: 'execute',
        summary: 'Execute one target',
        parameters: { kind: 'executor-owned' },
        returns: ordinaryReturnFixture(adoption('codec')),
      },
    ],
  }
}
/** The same file read by a command that may go to the background, so a call of it says why it is made. */
export function backgroundDefinition(): ToolDefinition {
  const { definition } = request().availability
  return {
    name: 'read_file',
    adoption: definition.adoption,
    description: definition.description,
    requiredCapabilities: [],
    backgroundAllowed: true,
    declarations: definition.declarations,
    kind: 'commands',
    encoding: 'wrapped',
    commands: [
      {
        name: 'run',
        summary: 'Read it, however long it takes',
        parameters: { kind: 'executor-owned' },
        returns: ordinaryReturnFixture(adoption('codec')),
        background: { unless: [] },
      },
    ],
  }
}
export const READ_A = { name: 'read_file', command: null, arguments: { path: 'a.txt' } }
export function parentRequest(
  call: Readonly<Record<string, unknown>> = { params: READ_A },
): ToolInvokeRequest {
  const base = request()
  const text = JSON.stringify({ command: 'execute', ...call })
  return toolInvokeRequestOf({
    ...base,
    command: 'execute',
    arguments: { original: text, effective: text, complete: true },
    availability: { ...base.availability, definition: toolsDefinition() },
  })
}
export async function forwardingFixture(
  options: {
    durableDeclaration?: boolean
    consumed?: boolean
    /** The parent also runs programs, and the target is open to them. */
    programs?: boolean
    /** What the parent says beside its command; absent, it reads a.txt and says nothing more. */
    call?: Readonly<Record<string, unknown>>
    /** The time limits of the parent; absent, it has none. */
    parentLimits?: Partial<ToolInvokeRequest['limits']>
    /** The target as it is made ready for the background command; absent, it is the function. */
    background?: Readonly<{ effective: string }>
  } = {},
) {
  const memory = createMemoryToolLedgerStore()
  let nextCommit: 'lost' | 'unwritten' | 'unavailable' | 'rejected' | null = null
  let allowed = true
  /** Whether the subject check can answer now; the next check then answers unavailable. */
  let subjectKnown = true
  /** A call whose records reads no longer find: its records were deleted. */
  let deleted: string | null = null
  /** The read that fails next: the n-th one of its kind from now, once. */
  let blind: { kind: 'read' | 'record'; left: number } | null = null
  const blinded = (kind: 'read' | 'record') => {
    if (blind === null || blind.kind !== kind) return false
    if (blind.left-- > 0) return false
    blind = null
    return true
  }
  const away = async () => ({ kind: 'unavailable', diagnostic: 'offline' }) as never
  const store: ToolLedgerStore = {
    durability: options.durableDeclaration ? 'durable' : 'none',
    scanPending: input => memory.scanPending(input),
    usage: query => memory.usage(query),
    read: async input => {
      if (blinded('read')) return away()
      const read = await memory.read(input)
      if (read.kind !== 'complete' || input.kind !== 'call' || input.call !== deleted) return read
      return { ...read, records: read.records.filter(row => row.kind !== 'call') }
    },
    readRecord: (domain, key) => (blinded('record') ? away() : memory.readRecord(domain, key)),
    due: memory.due,
    definition: memory.definition,
    async commit(input) {
      const fault = nextCommit
      nextCommit = null
      if (fault === 'lost') {
        await memory.commit(input)
        return { kind: 'unknown', diagnostic: 'reply lost' }
      }
      if (fault === 'unwritten') return { kind: 'unknown', diagnostic: 'unconfirmed' }
      if (fault === 'unavailable') return { kind: 'unavailable', diagnostic: 'offline' }
      if (fault === 'rejected') return { kind: 'rejected', reason: 'command_limit' }
      return memory.commit(input)
    },
  }
  const plain = request().availability.definition
  const functionDefinition: typeof plain =
    options.programs === true && plain.kind === 'function'
      ? { ...plain, programmable: true, program: { kind: 'open', unless: [] } }
      : plain
  const targetDefinition =
    options.background === undefined ? functionDefinition : backgroundDefinition()
  const authority = createLocalStartCoordinator<string>({
    store,
    commitAttempts: 8,
    guardsOf: () => [],
    access: {
      qualify: async () => (allowed ? { kind: 'allowed' } : { kind: 'denied', reason: 'revoked' }),
    },
    permitRequirements: {
      check: async () => ({ kind: 'not-required', source: evidence('no-permit') }),
    },
  })
  const input = {
    store,
    commitAttempts: 8,
    authority: {
      qualify: async () =>
        allowed ? { kind: 'allowed' as const } : { kind: 'denied' as const, reason: 'revoked' },
      samePrincipal: async ({ current, original }: { current: string; original: string }) =>
        !subjectKnown
          ? { kind: 'unavailable' as const, diagnostic: 'offline' }
          : current === original
            ? { kind: 'allowed' as const }
            : { kind: 'denied' as const, reason: 'other' },
    },
    principalCodec: {
      encode: (principal: string) => principal,
      decode: (value: unknown) =>
        typeof value === 'string' ? succeed(value) : fail({ reason: 'not a string' }),
    },
    definitions: currentDefinitions<string>(toolsDefinition(), targetDefinition),
    forwarding: {
      authority: () => authority,
      isParent: (fixed: FixedToolRequest) =>
        fixed.availability.definition.adoption.name === 'Tools',
    },
    ...(options.programs === true
      ? {
          programs: {
            authority: () => authority,
            isParent: (fixed: FixedToolRequest) =>
              fixed.availability.definition.adoption.name === 'Tools',
            children: () => undefined,
          },
        }
      : {}),
  }
  const source = createLocalInvocationSource(input)
  const made = parentRequest(options.call)
  const cleaned = { ...made, limits: { ...made.limits, ...options.parentLimits } }
  const issued = await source.issuer.resolve({
    principal: 'alice',
    tenant: tenantA,
    request: cleaned,
  })
  if (issued.kind !== 'bound') throw new Error(JSON.stringify(issued))
  const fixed = issued.request
  const parent: ToolForwardParent<string> = {
    principal: 'alice',
    tenant: tenantA,
    call: issued.call,
    start: startOf(issued.call),
    request: fixed,
  }
  const permit = ok(await authority.prepare(parent))
  const state: CallRecord['state'] = {
    call: parent.call,
    label: { intent: null, tool: 'read_file', command: null, preview: '' },
    revision: ok(decodeToolRevision('1')),
    source: evidence('parent-state'),
    foreground: null,
    effect: { kind: 'not-started' },
    execution: { kind: 'not-started' },
    timing: { kind: 'closed', accumulatedMs: '0' },
    queue: { kind: 'none' },
    controls: [],
    delivery: null,
    supplements: [],
    phase: 'settled',
    wait: { kind: 'none' },
    result: ok(decodeToolResultVersion('parent-result')),
    relation: 'foreground',
    terminal: { kind: 'completed' },
  }
  const call: CallRecord = {
    tenant: tenantA,
    call: parent.call,
    admission: issued.admission,
    request: fixed,
    initiator: { owner: 'fixture', subject: 'alice', revision: '1' },
    state,
    preparations: [],
    environment: null,
    start: parent.start,
    startRejection: null,
    execution: null,
  }
  const saved = await store.commit({
    domain: { kind: 'call', tenant: tenantA, call: parent.call },
    expected: ok(decodeToolRevision('0')),
    revision: ok(decodeToolRevision('1')),
    writes: [{ kind: 'put', record: { kind: 'call', call } }],
  })
  if (saved.kind !== 'committed') throw new Error('parent commit failed')
  const consume = () =>
    authority.consume({ ...parent, permit, executorReceipt: evidence('parent-executor') })
  if (options.consumed !== false) ok(await consume())
  const { background } = options
  const target = toolInvokeRequestOf({
    ...request(),
    ...(background === undefined
      ? {}
      : {
          command: 'run',
          label: { intent: 'test', tool: 'read_file', command: 'run', preview: '' },
          arguments: {
            original: background.effective,
            effective: background.effective,
            complete: true,
          },
        }),
    availability: { ...request().availability, definition: targetDefinition },
  })
  return {
    memory,
    store,
    authority,
    source,
    input,
    parent,
    call,
    target,
    intent: targetIntent,
    reference: ok(
      encodeToolInvocationRef({ tenant: tenantA, call: parent.call, admission: issued.admission }),
    ),
    consume,
    arm: (fault: typeof nextCommit) => {
      nextCommit = fault
    },
    revoke: () => {
      allowed = false
    },
    deleteParent: () => {
      deleted = parent.call
    },
    loseSubject: () => {
      subjectKnown = false
    },
    blind: (kind: 'read' | 'record', nth: number) => {
      blind = { kind, left: nth }
    },
    sighted: () => {
      const unused = blind !== null
      blind = null
      return unused
    },
  }
}

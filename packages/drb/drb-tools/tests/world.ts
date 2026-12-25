import { callFailureText, type CallFailure } from '@omne-harness/tool-contract/provider'
import { readJsonText } from '@omne-harness/json-text'
import { createDrbServices } from '@omne-harness/drb'
import type {
  DrbId,
  DrbServices,
  Instant,
  PortRead,
  Selected,
  TenantId,
} from '@omne-harness/drb-contract'
import {
  createMemoryStore,
  directoryKind,
  fakePorts,
  kindsOf,
  SESSION_SIDE,
} from '@omne-harness/drb/testing'
import {
  answerDrb,
  attachDrbSource,
  createDrbAuthor,
  drbExecutor,
  drbToolModule,
  type DrbCallSource,
} from '@omne-harness/drb-tools'
import { createIndependentToolScope } from '@omne-harness/tool'
import { readToolRegistration } from '@omne-harness/tool-contract/binding'
import { commandArguments, deriveDefinition } from '@omne-harness/tool-contract/provider'

export const TENANT = 'tenant-1' as TenantId
export const SESSION = 'session-1'

export const json = (value: unknown) => {
  const read = readJsonText(JSON.stringify(value), {
    maxBytes: 262_144,
    maxDepth: 16,
    maxItems: 1024,
    maxMembers: 64,
    maxStringLength: 65_536,
    maxNumberLength: 32,
  })
  if (read.kind !== 'ok') throw new Error('json')
  return read.value
}

export const dir = (path: string) => ({ kind: 'workspace', identity: path })
export const member = (name: string, ref: object) => ({
  ref,
  role: { name, purpose: `the ${name}` },
})

/** The real DRB services over the memory store, a kind of directories and every port as a double. */
export function domain(more: Parameters<typeof kindsOf>[0] = {}) {
  const store = createMemoryStore()
  const ports = fakePorts()
  let minted = 0
  let minute = 0
  const services = createDrbServices({
    store,
    kinds: kindsOf({ workspace: directoryKind(new Set(['/hidden'])), ...more }),
    ports: ports.ports,
    clock: {
      now: () => {
        minute += 1
        return `2026-11-30T10:${String(minute % 60).padStart(2, '0')}:00.000Z` as Instant
      },
    },
    mint: () => {
      minted += 1
      return `drb_${String(minted).padStart(8, '0')}` as DrbId
    },
    kindTimeoutMs: 200,
  })
  ports.follow((asker, consumer, to) => services.use.moved(asker, SESSION_SIDE, consumer, to))
  return { store, ports, services }
}
export type Domain = ReturnType<typeof domain>

function scope() {
  const created = createIndependentToolScope({
    signal: new AbortController().signal,
    limits: {
      authorBufferBytes: 65536,
      authorBufferItems: 100,
      authorWaitHistoryBytes: 65536,
      authorWaitHistoryItems: 100,
    },
    process: null,
    waits: null,
  })
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  return created.ok
}

export function author(maximum = 65_536) {
  const created = createDrbAuthor(json({ resultMaxBytes: maximum }))
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  const read = readToolRegistration(created.ok)
  if (read?.kind !== 'commands') throw new Error('commands')
  const registration = read
  const definition = deriveDefinition(
    { asset: { name: 'DRB', adoption: drbToolModule.executor }, requiredCapabilities: [] },
    created.ok.facts,
  )
  /** Cuts the params of the named command out of a whole call and parses them, as the binding does. */
  function decode(command: string, params: unknown) {
    const operation = registration.operations.find(([name]) => name === command)?.[1]
    const text = JSON.stringify({ command, params })
    const cut = commandArguments(definition, command, {
      original: text,
      effective: text,
      complete: true,
    })
    if ('failure' in cut) return cut
    if (operation === undefined || operation.author.kind !== 'ordinary') throw new Error('ordinary')
    return operation.author.parameters.parse(cut.ok)
  }
  return { definition, registration, decode }
}

const tool = author()

/** What the session port of the binding answers: the selection the fake consumers port keeps. */
const selectionOf = (d: Domain, session: string) => async (): Promise<PortRead<Selected>> => {
  const drb = d.ports.selected.get(session) ?? null
  return {
    kind: 'read',
    value: drb === null ? { kind: 'none', emptied: false } : { kind: 'drb', drb },
  }
}

type Parsed = Extract<ReturnType<typeof tool.decode>, { failure: unknown }>['failure']
const asCallFailure = (failure: CallFailure | Parsed): CallFailure =>
  'problems' in failure && failure.problems !== undefined
    ? { kind: 'invalid', problems: failure.problems }
    : (failure as CallFailure)

/** One agent's calls of the tool in one session. `overrides` replace what the binding would give. */
export function caller(d: Domain, overrides: Partial<DrbCallSource> = {}) {
  const source: DrbCallSource = {
    tenant: TENANT,
    principal: 'principal-1',
    caller: async () => ({ kind: 'caller', agent: 'agent-1', session: SESSION }),
    call: 'call-of-agent',
    services: (): DrbServices => d.services,
    selected: selectionOf(d, SESSION),
    ...overrides,
  }
  const execution = attachDrbSource(scope(), source)

  async function run(command: string, params: unknown = {}) {
    const parsed = tool.decode(command, params)
    if ('failure' in parsed) return { failure: parsed.failure }
    return answerDrb(parsed.ok as never, execution.context)
  }
  /** The value of a completed call: its first line and the JSON under it. */
  async function ok(command: string, params: unknown = {}) {
    const answer = await run(command, params)
    if ('failure' in answer) throw new Error(JSON.stringify(answer.failure))
    const [head = '', body = 'null'] = answer.ok.split('\n')
    return { head, value: JSON.parse(body) as any }
  }
  /** The whole sentence the model reads of a call that failed. */
  async function failure(command: string, params: unknown = {}) {
    const answer = await run(command, params)
    if (!('failure' in answer))
      throw new Error(`expected a failure, got ${JSON.stringify(answer.ok)}`)
    return callFailureText(`DRB ${command}`, asCallFailure(answer.failure))
  }
  /** What the executor itself gives the call: the text, or a throw with the reason. */
  async function executed(command: string, params: unknown = {}) {
    const parsed = tool.decode(command, params)
    if ('failure' in parsed) throw new Error(JSON.stringify(parsed.failure))
    return drbExecutor.execute(parsed.ok as never, null, execution.context)
  }
  /** Makes a DRB of the given members, as create does, and answers its id. */
  async function make(title: string, members: readonly object[], more: object = {}) {
    const made = await ok('create', {
      title,
      purpose: `for ${title}`,
      scope: '',
      members,
      request: `make-${title}`,
      ...more,
    })
    return made.value.drb as DrbId
  }
  return { source, execution, run, ok, failure, executed, make }
}

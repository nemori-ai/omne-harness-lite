import { modelTextsOf, textsOf } from './texts.ts'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { unpackText } from '@omne-harness/sql-contract/worker'
import { expect } from 'vitest'
import type { Context, Plugin } from '@deepseek-ai/cordis'
import { ListPoolSchema, type PoolItem } from '@omne-harness/human-intervention'
import { standingPrincipalRef, type ActingForTenantPrincipal } from '@omne-harness/identity'
import { tenantCodec, type TenantId } from '@omne-harness/legal-identity'
import type { SessionId, SessionOperationId } from '@omne-harness/session-contract'
import { sessionKey, type SessionService } from '@omne-harness/session-cordis-contract/cordis'
import { toolRuntimeKey } from '@omne-harness/tool-cordis-contract/cordis'
import type { ToolRuntime } from '@omne-harness/tool-contract'
import type { ToolMessageContentBlock } from '@omne-harness/tool-contract/provider'
import { releasePlugins as cordis } from './release-plugins.ts'
import { entryObjects } from '../../src/entry/index.ts'
import { sessionWorkIssuerOf, toolDecisionsIssuerOf } from '../../src/entry/principals.ts'
import { createToolReleaseEntries, loadProductionRelease } from '../../src/entry/tool-release.ts'
import { officialPluginRows } from '../../src/official-rows.ts'
import {
  createContextCompactionRow,
  type ContextCompactionRowInput,
} from '../../src/rows/context-compaction/index.ts'
import {
  toolHitlHolder,
  type HitlAudience,
  type ToolHitlHolder,
} from '../../src/rows/tool-hitl/holder.ts'
import { runServe, type S0Record } from '../../src/run.ts'
import type { EntryEnv, EntryObjectModule } from '../../src/types.ts'
import {
  startModelGateway,
  type GatewayAnswer,
  type GatewayRoute,
  type GatewayScript,
} from '../fixtures/model-gateway.ts'
import type { Asked } from '../../src/lab/model-gateway/asked.ts'
import type { LiveScript } from '../../src/lab/model-gateway/live-socket.ts'
import {
  ASKING_NOBODY,
  bodyOf,
  freePort,
  newScratch,
  operatorLayer,
  runOmne,
  savedLoginProof,
  savedTenant,
  startingIn,
} from '../r9/support.ts'
import {
  readHistoryFrom,
  readHistoryPage,
  savedClients,
  type HistoryEntry,
  type ProtocolClients,
} from './protocol-clients.ts'
import { pollUntil } from './poll.ts'
import { READINESS_TIMEOUT_MS } from './readiness.ts'

/** The release with the modes its sessions start in: as it ships only where a test says so, asking nobody otherwise. */
export function releaseDistribution({ permission, collaboration }: ReleaseModes = {}): unknown {
  const shipped = JSON.parse(
    readFileSync(new URL('../../config/serve.distribution.json', import.meta.url), 'utf8'),
  ) as Parameters<typeof startingIn>[0]
  return startingIn(shipped, {
    ...(permission !== 'as released' &&
      (permission === undefined ? ASKING_NOBODY : { permission })),
    ...(collaboration !== undefined && { collaboration }),
  })
}

type ReleaseModes = Readonly<{
  permission?: string
  collaboration?: 'co-work' | 'auto-drive'
}>

/** How a session with every official tool at hand is made, on a model the scripted gateway answers as Anthropic. */
export const EVERY_TOOL = [
  '--definition',
  'general-purpose',
  '--model',
  'anthropic/claude-sonnet-5.6',
] as const

export const sse = (events: readonly unknown[]): string =>
  `${events.map(event => `data: ${JSON.stringify(event)}\n\n`).join('')}data: [DONE]\n\n`

export type ScriptedToolCall = Readonly<{ id: string; tool: string; arguments: string }>

export function toolCallsThenText(
  pick: (asked: Asked) => readonly ScriptedToolCall[],
): GatewayScript {
  return toolCallsByRequest(asked => (asked.answered ? [] : pick(asked)))
}

/** The answer with these calls, or with text when there are none. */
export function answerWith({ model }: Asked, calls: readonly ScriptedToolCall[]): GatewayAnswer {
  const serving = { model, provider: model.startsWith('anthropic/') ? 'Anthropic' : 'OpenAI' }
  return {
    status: 200,
    contentType: 'text/event-stream',
    body: sse(
      calls.length === 0
        ? [
            { ...serving, choices: [{ delta: { content: 'done' } }] },
            { choices: [{ delta: {}, finish_reason: 'stop' }] },
          ]
        : [
            {
              ...serving,
              choices: [
                {
                  delta: {
                    tool_calls: calls.map((call, index) => ({
                      index,
                      id: call.id,
                      type: 'function',
                      function: { name: call.tool, arguments: call.arguments },
                    })),
                  },
                },
              ],
            },
            { choices: [{ delta: {}, finish_reason: 'tool_calls' }] },
          ],
    ),
  }
}

/** A model that answers each request with the calls `pick` gives, or with text when it gives none. */
export const toolCallsByRequest =
  (pick: (asked: Asked) => readonly ScriptedToolCall[]): GatewayScript =>
  ({ asked }) =>
    answerWith(asked, pick(asked))

/**
 * A scripted model that, like a real one, has nothing to add when a request ends with its own
 * finished reply: it answers with an empty reply, and the request is counted in `asked`.
 * Every other request goes to `script`.
 */
export function likeARealModel(script: GatewayScript, asked: { ownReply: number }): GatewayScript {
  return request => {
    const last = request.asked.said.at(-1)
    if (last?.from !== 'assistant' || last.calls.length > 0) return script(request)
    asked.ownReply += 1
    return {
      status: 200,
      contentType: 'text/event-stream',
      body: sse([
        {
          model: request.asked.model,
          choices: [{ delta: {}, finish_reason: 'stop' }],
        },
      ]),
    }
  }
}

/** The server may be writing the file: the read waits for it, it does not fail at once. */
const READING = { readOnly: true, timeout: 5000 } as const

function withHistoryKinds(layer: unknown, extra: readonly string[] = []): unknown {
  const { ops } = layer as { ops: Readonly<{ kind: string; id: string; config?: object }>[] }
  return {
    ops: ops.map(op =>
      op.id === 'session-access'
        ? {
            ...op,
            config: {
              ...op.config,
              historyKinds: [
                'message.user',
                'message.assistant',
                'message.tool',
                'message.compaction',
                'run.started',
                'run.terminal',
                'session.frozen',
                'session.adoption-noted',
                'session.handoff-limit-reached',
                'session.compaction-ended',
                ...extra,
              ],
            },
          }
        : op,
    ),
  }
}

function withQueueCapacity(layer: unknown, capacity: number | undefined): unknown {
  if (capacity === undefined) return layer
  const { ops } = layer as { ops: Readonly<{ kind: string; id: string; config?: object }>[] }
  return {
    ops: ops.map(op => {
      if (op.id !== 'tool-records') return op
      const config = op.config as { configuration: object }
      return {
        ...op,
        config: { ...config, configuration: { ...config.configuration, queueCapacity: capacity } },
      }
    }),
  }
}

/** The operator's values for the settings release tools declare, given on the tool-host row. */
function withToolSettings(
  layer: unknown,
  settings: Readonly<Record<string, Readonly<Record<string, unknown>>>> | undefined,
): unknown {
  if (settings === undefined) return layer
  const { ops } = layer as { ops: Readonly<{ kind: string; id: string; config?: object }>[] }
  return {
    ops: ops.map(op =>
      op.id === 'tool-host' ? { ...op, config: { ...op.config, settings } } : op,
    ),
  }
}

/** Gives the programs of Code other limits than the operator defaults, so a test of a limit is short. */
function withProgramLimits(
  layer: unknown,
  limits: Readonly<Record<string, number>> | undefined,
): unknown {
  if (limits === undefined) return layer
  type Construction = Readonly<Record<string, Readonly<Record<string, unknown>>>>
  const { ops } = layer as {
    ops: Readonly<{ kind: string; id: string; config?: { construction?: Construction } }>[]
  }
  const given = (config: { construction?: Construction } | undefined) => ({
    ...config,
    construction: {
      ...config?.construction,
      Code: { ...config?.construction?.['Code'], ...limits },
    },
  })
  return { ops: ops.map(op => (op.id === 'tool-host' ? { ...op, config: given(op.config) } : op)) }
}

export function withToolsAttempt(layer: unknown, attemptMs: number | undefined): unknown {
  if (attemptMs === undefined) return layer
  const { ops } = layer as { ops: Readonly<{ id: string; config?: { tools?: object } }>[] }
  return {
    ops: ops.map(op =>
      op.id === 'tool-bindings'
        ? { ...op, config: { ...op.config, tools: { ...op.config?.tools, attemptMs } } }
        : op,
    ),
  }
}

function withObservation(
  layer: unknown,
  policy: Readonly<Record<string, number>> | undefined,
  locatePages: number | undefined,
): unknown {
  if (policy === undefined && locatePages === undefined) return layer
  const { ops } = layer as { ops: readonly object[] }
  const config = {
    ...(policy === undefined ? {} : { policy }),
    ...(locatePages === undefined ? {} : { locatePages }),
  }
  return { ops: [...ops, { kind: 'replace', id: 'session-observation', config }] }
}

/** Other addresses for some providers of the release than the gateway, by provider name. */
function withModelEndpoints(
  given: unknown,
  { modelEndpoints: endpoints, generationDeadlineMs }: ReleaseTreeOptions,
): unknown {
  const layer = withGenerationDeadline(given, generationDeadlineMs)
  if (endpoints === undefined) return layer
  const { ops } = layer as {
    ops: Readonly<{ kind: string; id: string; config?: Record<string, unknown> }>[]
  }
  return {
    ...(layer as object),
    ops: ops.map(op => {
      if (op.id !== 'model-records') return op
      const sendStage = op.config?.['sendStage'] as Record<string, unknown>
      const given = sendStage['endpoints'] as Readonly<Record<string, string>>
      return {
        ...op,
        config: {
          ...op.config,
          sendStage: { ...sendStage, endpoints: { ...given, ...endpoints } },
        },
      }
    }),
  }
}

/** The sends and the preparation of a request hold one preparation: the deadline is set in both. */
function withGenerationDeadline(layer: unknown, generationDeadlineMs: number | undefined): unknown {
  if (generationDeadlineMs === undefined) return layer
  type Config = Readonly<{ sendStage: { preparation: object } }>
  const { ops } = layer as { ops: Readonly<{ id: string; config: object }>[] }
  const configOf = (id: string, config: object): object => {
    if (id === 'model-request-preparation') return { ...config, generationDeadlineMs }
    if (id !== 'model-records') return config
    const { sendStage } = config as Config
    const preparation = { ...sendStage.preparation, generationDeadlineMs }
    return { ...config, sendStage: { ...sendStage, preparation } }
  }
  return {
    ...(layer as object),
    ops: ops.map(op => ({ ...op, config: configOf(op.id, op.config) })),
  }
}

function withHostDevices(layer: unknown, devices: Readonly<Record<string, unknown>>): unknown {
  const { ops } = layer as { ops: Readonly<{ kind: string; id: string; config?: object }>[] }
  return {
    ops: ops.map(op =>
      op.id === 'execution-host' ? { ...op, config: { ...op.config, ...devices } } : op,
    ),
  }
}

function withAgentWaitInterval(layer: unknown, delays: readonly number[] = [50]): unknown {
  const { ops } = layer as { ops: Readonly<{ kind: string; id: string; config?: object }>[] }
  return {
    ops: ops.map(op =>
      op.id === 'agent-host'
        ? { ...op, config: { ...op.config, reconciliationDelaysMs: delays } }
        : op,
    ),
  }
}

function withCompaction(layer: unknown, options: ReleaseTreeOptions): unknown {
  const { ops } = layer as {
    ops: Readonly<{ kind: string; id: string; config?: Record<string, unknown> }>[]
  }
  return {
    ops: ops.map(op => {
      if (op.id === 'agent-host' && options.compactionProvider !== undefined)
        return {
          ...op,
          config: { ...op.config, compactionProvider: options.compactionProvider.binding },
        }
      if (options.compactionTriggerPercent === undefined) return op
      if (op.id === 'model-profiles')
        return {
          ...op,
          config: { ...op.config, compactionTriggerPercent: options.compactionTriggerPercent },
        }
      if (op.id === 'model-records') {
        const sendStage = op.config?.['sendStage'] as Record<string, unknown>
        return {
          ...op,
          config: {
            ...op.config,
            sendStage: {
              ...sendStage,
              profiles: {
                ...(sendStage['profiles'] as object),
                compactionTriggerPercent: options.compactionTriggerPercent,
              },
            },
          },
        }
      }
      return op
    }),
  }
}

export type Entry = HistoryEntry

// The whole history of a session, page after page: one page holds only its first 256 KB.
export async function history(
  port: number,
  home: string,
  session: string,
): Promise<readonly Entry[]> {
  const clients = savedClients(port, home)
  const tenant = savedTenant(home)
  const entries: Entry[] = []
  let page = await readHistoryPage(clients, tenant, session)
  while (page.outcome === 'succeeded') {
    entries.push(...page.body.entries)
    if (page.body.exhausted || page.body.next === null) return entries
    page = await readHistoryFrom(clients, tenant, session, page.body.next)
  }
  return []
}

export function sqliteFiles(storageRoot: string): string[] {
  const files: string[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      const path = join(dir, entry.name)
      if (entry.isDirectory()) walk(path)
      else if (/\.(sqlite|db)$/.test(entry.name)) files.push(path)
    }
  }
  walk(storageRoot)
  return files
}

/** Agent executions, of one session or of all, whose record is not settled yet: a Run that ended logically may still be closing. */
export function unsettledExecutions(storageRoot: string, session?: string): number {
  let open = 0
  for (const file of sqliteFiles(storageRoot)) {
    const db = new DatabaseSync(file, READING)
    try {
      const held = db
        .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'er_execution'")
        .get()
      if (held === undefined) continue
      const row =
        session === undefined
          ? db.prepare('SELECT COUNT(*) AS n FROM er_execution WHERE settled IS NULL').get()
          : db
              .prepare(
                'SELECT COUNT(*) AS n FROM er_execution WHERE settled IS NULL AND session = ?',
              )
              .get(session)
      open += Number(row?.['n'] ?? 0)
    } finally {
      db.close()
    }
  }
  return open
}

type LedgerRow = Readonly<{ kind: string; name: string; record: Record<string, unknown> }>

/** The heads of the model requests whose calls are still open, in the order of the calls. */
export function storedModelRequests(
  storageRoot: string,
): readonly Readonly<Record<string, unknown>>[] {
  const requests: Readonly<Record<string, unknown>>[] = []
  for (const file of sqliteFiles(storageRoot)) {
    const db = new DatabaseSync(file, READING)
    try {
      const table = "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'md_call'"
      if (db.prepare(table).get() === undefined) continue
      for (const row of db.prepare('SELECT request FROM md_call ORDER BY rowid').all()) {
        const raw = row['request']
        if (raw === null) continue
        requests.push(JSON.parse(typeof raw === 'string' ? raw : unpackText(raw as Uint8Array)))
      }
    } finally {
      db.close()
    }
  }
  return requests
}

/** The diagnostics of every model dispatch, in the order of the dispatches. */
export function storedDispatchDiagnostics(storageRoot: string): readonly unknown[] {
  const diagnostics: unknown[] = []
  for (const file of sqliteFiles(storageRoot)) {
    const db = new DatabaseSync(file, READING)
    try {
      const table = "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'md_dispatch'"
      if (db.prepare(table).get() === undefined) continue
      for (const row of db.prepare('SELECT diagnostics FROM md_dispatch ORDER BY rowid').all()) {
        const raw = row['diagnostics']
        const text = typeof raw === 'string' ? raw : unpackText(raw as Uint8Array)
        diagnostics.push(...(JSON.parse(text) as unknown[]))
      }
    } finally {
      db.close()
    }
  }
  return diagnostics
}

export function executionFailures(storageRoot: string): readonly unknown[] {
  const failures: unknown[] = []
  for (const file of sqliteFiles(storageRoot)) {
    const db = new DatabaseSync(file, READING)
    try {
      if (
        db
          .prepare("SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'er_fact'")
          .get() === undefined
      )
        continue
      for (const row of db
        .prepare('SELECT tenant, execution, body FROM er_fact ORDER BY pub DESC, ord DESC LIMIT 12')
        .all()) {
        const text = unpackText(row['body'] as Uint8Array)
        if (!text.includes('node-failed') && !text.includes('compaction-failed')) continue
        const fact = JSON.parse(text) as { claim?: { failure?: { detail?: { digest: string } } } }
        const detail = fact.claim?.failure?.detail
        if (detail !== undefined) {
          const digest = detail.digest.startsWith('sha256:')
            ? detail.digest
            : `sha256:${detail.digest}`
          const tenant = String(row['tenant'])
          const blob =
            db
              .prepare(
                'SELECT payload FROM er_block WHERE tenant = ? AND execution = ? AND digest = ?',
              )
              .get(tenant, String(row['execution']), digest) ??
            db
              .prepare('SELECT payload FROM sl_blob WHERE tenant = ? AND digest = ?')
              .get(tenant, digest)
          if (blob !== undefined)
            failures.push(JSON.parse(unpackText(blob['payload'] as Uint8Array)))
        }
      }
    } finally {
      db.close()
    }
  }
  return failures
}

function ledgerRows(storageRoot: string): readonly LedgerRow[] {
  const rows: LedgerRow[] = []
  const unpacked = (value: unknown) => JSON.parse(unpackText(value as Uint8Array)) as unknown
  for (const file of sqliteFiles(storageRoot)) {
    const db = new DatabaseSync(file, READING)
    try {
      const table = db
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tl_record'`)
        .get()
      if (table === undefined) continue
      const definitions = new Map<string, unknown>()
      for (const row of db.prepare(`SELECT tenant, digest, body FROM tl_definition`).all())
        definitions.set(`${String(row['tenant'])} ${String(row['digest'])}`, unpacked(row['body']))
      const chunks = db.prepare(
        'SELECT data FROM tl_body_chunk WHERE tenant = ? AND call = ? AND body = ? ORDER BY seq',
      )
      const argumentsText = (row: Record<string, unknown>): string => {
        const kind = String(row['kind'])
        const name = String(row['name'])
        const held = chunks.all(
          String(row['tenant']),
          kind === 'call' ? name : `#${kind}/${name}`,
          `#arguments/${String(row['key'])}`,
        )
        return Buffer.concat(held.map(chunk => chunk['data'] as Uint8Array)).toString('utf8')
      }
      const joined = (row: Record<string, unknown>): unknown => {
        const fixed = unpacked(row['fixed']) as {
          availability: { definition: unknown }
          arguments: { original: unknown; effective: unknown }
        }
        const digest = fixed.availability.definition
        const text = argumentsText(row)
        const sameText = (ref: unknown) =>
          (ref as { digest?: unknown }).digest ===
          (fixed.arguments.effective as { digest?: unknown }).digest
        return {
          ...fixed,
          arguments: {
            ...fixed.arguments,
            original: sameText(fixed.arguments.original) ? text : fixed.arguments.original,
            effective: text,
          },
          availability:
            typeof digest !== 'string'
              ? fixed.availability
              : {
                  ...fixed.availability,
                  definition: definitions.get(`${row['tenant']} ${digest}`),
                },
        }
      }
      for (const row of db
        .prepare(`SELECT tenant, kind, name, key, record, fixed FROM tl_record`)
        .all()) {
        const record = unpacked(row['record']) as Record<string, unknown>
        const call = record['call']
        rows.push({
          kind: String(row['kind']),
          name: String(row['name']),
          record:
            row['fixed'] === null || typeof call !== 'object' || call === null
              ? record
              : { ...record, call: { ...call, request: joined(row) } },
        })
      }
    } finally {
      db.close()
    }
  }
  return rows
}

export function toolRecords(storageRoot: string): Readonly<{ phases: string[]; stages: string[] }> {
  const phases: string[] = []
  const stages: string[] = []
  for (const row of ledgerRows(storageRoot)) {
    const record = row.record as {
      kind: string
      call?: { state?: { phase?: string } }
      entry?: { stage?: string }
    }
    if (record.kind === 'call' && record.call?.state?.phase !== undefined)
      phases.push(record.call.state.phase)
    if (record.kind === 'queue-entry' && record.entry?.stage !== undefined)
      stages.push(record.entry.stage)
  }
  return { phases, stages }
}

export type ToolCallRow = Readonly<{
  call: string
  tool: string
  phase: string
  /** Where the result stands with its consumer: `pending`, `released` once the consumer saved it, or null. */
  delivery: string | null
  entry: Readonly<{
    domain: string
    ordinal: string
    stage: string
    scopeBudget: number | null
  }> | null
}>

/** What the local Tool host recorded: permits, acceptances, rejections and the rest, as stored. */
export function hostRecords(storageRoot: string): readonly Readonly<Record<string, unknown>>[] {
  return ledgerRows(storageRoot).flatMap(row => {
    const record = row.record as {
      kind?: string
      host?: { value?: Record<string, unknown> | null }
    }
    const value = record.host?.value
    return record.kind === 'host' && value != null ? [value] : []
  })
}

/** The acceptance records of Tool starts: each start has one, with what it consumed. */
export function startAcceptances(
  storageRoot: string,
): readonly Readonly<Record<string, unknown>>[] {
  return hostRecords(storageRoot).filter(value => value['kind'] === 'acceptance')
}

export type ToolUsageRow = Readonly<{ call: string; tool: string; outcome: string }>

/** The usage facts of settled calls: one per call, kept after the sweep deletes the call's records. */
export function toolUsage(storageRoot: string): readonly ToolUsageRow[] {
  const rows: ToolUsageRow[] = []
  for (const file of sqliteFiles(storageRoot)) {
    const db = new DatabaseSync(file, READING)
    try {
      const table = db
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'tl_usage'`)
        .get()
      if (table === undefined) continue
      for (const row of db
        .prepare(`SELECT call, fact FROM tl_usage ORDER BY started_at, call`)
        .all()) {
        const fact = JSON.parse(String(row['fact'])) as { tool: string; outcome: { kind: string } }
        rows.push({ call: String(row['call']), tool: fact.tool, outcome: fact.outcome.kind })
      }
    } finally {
      db.close()
    }
  }
  return rows
}

export function toolCalls(storageRoot: string): readonly ToolCallRow[] {
  const calls = new Map<string, { tool: string; phase: string; delivery: string | null }>()
  const entries = new Map<string, NonNullable<ToolCallRow['entry']>>()
  for (const row of ledgerRows(storageRoot)) {
    const record = row.record as {
      kind: string
      call?: {
        call: string
        state: { phase: string; delivery: { kind: string } | null }
        request: { availability: { definition?: { name: string } } }
      }
      entry?: { call: string; ordinal: string; stage: string; scopeBudget: number | null }
    }
    if (record.kind === 'call' && record.call !== undefined)
      calls.set(record.call.call, {
        tool: record.call.request.availability.definition?.name ?? '',
        phase: record.call.state.phase,
        delivery: record.call.state.delivery?.kind ?? null,
      })
    if (record.kind === 'queue-entry' && record.entry !== undefined)
      entries.set(record.entry.call, {
        domain: row.name,
        ordinal: record.entry.ordinal,
        stage: record.entry.stage,
        scopeBudget: record.entry.scopeBudget,
      })
  }
  return [...calls]
    .map(([call, row]) => ({ call, ...row, entry: entries.get(call) ?? null }))
    .sort((left, right) => Number(left.entry?.ordinal ?? 0) - Number(right.entry?.ordinal ?? 0))
}

// The spelling `encodeToolInvocationRef` gives; a wrong one is refused like any unknown reference.
const TOOL_REFERENCE_VERSION = 2

/** The references of the calls of one tool, as a client names them: the call and its admission. */
export function toolCallReferences(storageRoot: string, tool: string): readonly string[] {
  return ledgerRows(storageRoot).flatMap(row => {
    const record = row.record as {
      kind: string
      call?: {
        call: string
        admission: string
        request: { availability: { definition?: { name: string } } }
      }
    }
    const call = record.kind === 'call' ? record.call : undefined
    return call !== undefined && call.request.availability.definition?.name === tool
      ? [JSON.stringify(['tool-invocation', TOOL_REFERENCE_VERSION, call.call, call.admission])]
      : []
  })
}

export type ToolCallFacts = Readonly<{
  arguments: string
  starts: number
  accounts: readonly string[]
  /** The duration of each account the ledger holds for the call, as stored. */
  durations: readonly unknown[]
  /** The receipt of each account: `received`, or `late` once a late version took the next revision. */
  receipts: readonly string[]
  /** The relation of each result version: `original`, or `late` for a real end after the logical one. */
  results: readonly string[]
}>

/** Per call of the Tool ledger: its admitted effective arguments, its start operations, its accounts and its result versions. */
export function toolCallFacts(storageRoot: string): ReadonlyMap<string, ToolCallFacts> {
  const args = new Map<string, string>()
  const starts = new Map<string, number>()
  const accounts = new Map<string, string[]>()
  const durations = new Map<string, unknown[]>()
  const receipts = new Map<string, string[]>()
  const results = new Map<string, string[]>()
  for (const row of ledgerRows(storageRoot)) {
    const record = row.record as {
      kind: string
      call?: { call: string; request: { arguments: { effective: string } } }
      operation?: { call: string; operation: string }
      account?: {
        call: string
        event: string
        value?: { duration?: unknown; receipt?: string }
      }
      result?: { call: string; relation: string }
    }
    if (record.kind === 'call' && record.call !== undefined)
      args.set(record.call.call, record.call.request.arguments.effective)
    if (record.kind === 'operation' && record.operation?.operation.endsWith('/start') === true)
      starts.set(record.operation.call, (starts.get(record.operation.call) ?? 0) + 1)
    if (record.kind === 'account' && record.account !== undefined) {
      accounts.set(record.account.call, [
        ...(accounts.get(record.account.call) ?? []),
        record.account.event,
      ])
      durations.set(record.account.call, [
        ...(durations.get(record.account.call) ?? []),
        record.account.value?.duration,
      ])
      receipts.set(record.account.call, [
        ...(receipts.get(record.account.call) ?? []),
        String(record.account.value?.receipt),
      ])
    }
    if (record.kind === 'result' && record.result !== undefined)
      results.set(record.result.call, [
        ...(results.get(record.result.call) ?? []),
        record.result.relation,
      ])
  }
  return new Map(
    [...args].map(([call, value]) => [
      call,
      {
        arguments: value,
        starts: starts.get(call) ?? 0,
        accounts: accounts.get(call) ?? [],
        durations: durations.get(call) ?? [],
        receipts: receipts.get(call) ?? [],
        results: results.get(call) ?? [],
      },
    ]),
  )
}

export type ToolCallLedger = Readonly<{
  call: string
  tool: string
  phase: string
  terminal: string | null
  execution: string
  waits: readonly Readonly<{ phase: string; cause: string | null }>[]
  tasks: readonly string[]
  released: boolean
}>

/** Every record of the Tool ledger as text: for a result a test must find, whatever session history shows. */
export function toolLedgerText(storageRoot: string): string {
  return ledgerRows(storageRoot)
    .map(row => JSON.stringify(row.record))
    .join('\n')
}

export function toolLedger(storageRoot: string): readonly ToolCallLedger[] {
  const rows = ledgerRows(storageRoot)
  const queued = new Set(
    rows.flatMap(row =>
      row.record['kind'] === 'queue-entry'
        ? [String((row.record['entry'] as { call: string }).call)]
        : [],
    ),
  )
  return rows.flatMap(({ kind, name, record }) => {
    if (record['kind'] !== 'call') return []
    const call = record['call'] as {
      call: string
      state: {
        phase: string
        terminal?: { kind: string }
        execution: { kind: string }
        queue: { kind: string }
      }
      request: { availability: { definition?: { name: string } } }
    }
    const domain = rows.filter(row => row.kind === kind && row.name === name)
    return [
      {
        call: call.call,
        tool: call.request.availability.definition?.name ?? '',
        phase: call.state.phase,
        terminal: call.state.terminal?.kind ?? null,
        execution: call.state.execution.kind,
        waits: domain.flatMap(row => {
          if (row.record['kind'] !== 'wait') return []
          const wait = (row.record['wait'] as { record: { phase: string; cause?: string } }).record
          return [{ phase: wait.phase, cause: wait.cause ?? null }]
        }),
        tasks: domain.flatMap(row => {
          if (row.record['kind'] !== 'task') return []
          const task = row.record['task'] as { kind: string; action?: string }
          return [task.action === undefined ? task.kind : `${task.kind}/${task.action}`]
        }),
        released: call.state.queue.kind === 'released' && !queued.has(call.call),
      },
    ]
  })
}

export type ReleaseToolRuntime = ToolRuntime<unknown, ToolMessageContentBlock>

export type ReleaseTree = Readonly<{
  port: number
  home: string
  clients: ProtocolClients
  storageRoot: string
  env: EntryEnv
  scope: Context
  hitl: ToolHitlHolder
  toolRuntime(): ReleaseToolRuntime
  records: readonly S0Record[]
  /** What the server wrote to its standard error so far. */
  serverOutput(): readonly string[]
  /** The authorization header of each request the model gateway received, in order. */
  modelAuthorizations(): readonly (string | null)[]
  cli(args: readonly string[], credential?: string): ReturnType<typeof runOmne>
  relogin(): Promise<string>
  /** Makes a session and sends it one message; without a definition it is one of EVERY_TOOL. */
  startSession(text: string, definition?: string): Promise<string>
  registrar(): Readonly<{ tenant: TenantId; principal: ActingForTenantPrincipal }>
  cards(
    filter?: Readonly<{ sessionRef?: string; states?: readonly string[] }>,
  ): Promise<readonly PoolItem[]>
  archive(session: string): ReturnType<SessionService['work']['control']>
  work(session: string): ReturnType<SessionService['work']['readWork']>
}>

export type ReleaseTreeOptions = Readonly<{
  script: GatewayScript
  /** Where the gateway passes a request on as it came, answered as the target answers; the script answers the rest. */
  route?: GatewayRoute
  /** How the gateway answers a live session a client opens on it; without it the gateway takes none. */
  live?: LiveScript
  permission?: string
  collaboration?: 'co-work' | 'auto-drive'
  /** The model every session of `startSession` is made with; absent: the one its definition or EVERY_TOOL names. */
  model?: string
  audience?: (registrar: string) => HitlAudience
  queueCapacity?: number
  observationPolicy?: Readonly<Record<string, number>>
  observationLocatePages?: number
  compactionProvider?: ContextCompactionRowInput
  compactionTriggerPercent?: string
  /** History kinds read through session/v3 besides the five every tree reads. */
  extraHistoryKinds?: readonly string[]
  /** Runs while no service is up, before the service of each run starts on the same state. */
  beforeRun?: (run: number, storageRoot: string) => Promise<void>
  /** The operator's values for the settings release tools declare, by tool name and item id. */
  toolSettings?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  /** The limits of one program of Code, over the operator defaults. */
  programLimits?: Readonly<Record<string, number>>
  /** How long a call of Tools waits for what it calls before it answers that it is pending; absent: what the stand gives, far less than the release. */
  toolsAttemptMs?: number
  /** The rows left out of every run, or of each run by its index. */
  withoutRows?: readonly string[] | ((run: number) => readonly string[])
  /** The official tools this release does not bring. */
  withoutTools?: readonly string[]
  /** Rows a test adds to the release, each with the row plugin that serves it. */
  addedRows?: readonly AddedRow[]
  /** Row plugins that take the place of the release's, by the name of each, for the run of this number. */
  plugins?: (run: number) => Readonly<Record<string, Plugin.Object>>
  /** Configuration a test adds to rows of the release, by row id. */
  rowConfig?: Readonly<Record<string, Readonly<Record<string, unknown>>>>
  /** Row configuration that names the state directory of this run, merged over `rowConfig`. */
  rowConfigAt?: (stateRoot: string) => Readonly<Record<string, Readonly<Record<string, unknown>>>>
  /** The browser host program the host row starts; absent: the host row offers no browser. */
  hostBrowser?: string
  /** What the operator writes for the devices of the host row, by the name of each. */
  hostDevices?: Readonly<Record<string, unknown>>
  /** The screen backend the host row is given; absent: the one of the machine the test runs on. */
  hostScreen?: NonNullable<Parameters<typeof runServe>[0]['hostScreen']>
  /** The fallback checks of a waiting Agent; absent: every 50 ms, so no test waits on the clock. */
  reconciliationDelaysMs?: readonly number[]
  /** How long a generation may take whose record states no deadline of its own; absent: as the release has it. */
  generationDeadlineMs?: number
  /** The one time of every run; absent: the system time. */
  time?: NonNullable<Parameters<typeof runServe>[0]['time']>
  /** How long a row that left may wait for what it depends on; absent: the default of the entry. */
  dependencyDeadlineMs?: number
  /** The public keys of the publisher whose version directories this tree takes. */
  publisherKeys?: readonly string[]
  /** How many Model results a tenant may hold unacknowledged at once; absent: 1. */
  unacknowledgedResults?: number
  /** Addresses of providers the gateway does not stand in for, by provider name. */
  modelEndpoints?: Readonly<Record<string, string>>
  /** External rows the operator inserts after the last release row, in the order given. */
  externalRows?: readonly Readonly<{ id: string; directory: string; config: unknown }>[]
}>

export type AddedRow = Readonly<{
  id: string
  plugin: string
  config: unknown
  definition: Plugin.Object
}>

const rowsLeftOut = (left: ReleaseTreeOptions['withoutRows'], run: number): readonly string[] =>
  typeof left === 'function' ? left(run) : (left ?? [])

function withoutRows<T>(layered: T, key: 'rows' | 'ops', left: readonly string[] = []): T {
  const list = (layered as Record<string, readonly { id: string }[]>)[key] ?? []
  return { ...layered, [key]: list.filter(entry => !left.includes(entry.id)) }
}

/** An official Plugin is a row the distribution does not list: the operator takes it out. */
function withoutOfficialPlugins(layer: unknown, left: readonly string[]): unknown {
  const { ops } = layer as { ops: readonly object[] }
  const disabled = officialPluginRows
    .filter(row => left.includes(row.id))
    .map(({ id }) => ({ kind: 'disable', id }))
  return { ...(layer as object), ops: [...ops, ...disabled] }
}

/** The entry objects of a release that does not bring these tools. */
function releaseWithoutTools(left: readonly string[]): readonly EntryObjectModule[] {
  const { registrant, authority } = createToolReleaseEntries(async () => {
    const release = await loadProductionRelease()
    if (release.kind !== 'trusted') return release
    const entries = release.manifest.entries.filter(entry => !left.includes(entry.asset.name))
    expect(release.manifest.entries.length - entries.length).toBe(left.length)
    return { ...release, manifest: { ...release.manifest, entries } }
  })
  return [registrant, authority]
}

function withExternalRows(
  layer: unknown,
  distribution: unknown,
  external: ReleaseTreeOptions['externalRows'] = [],
): unknown {
  const { ops } = layer as { ops: readonly object[] }
  const last = (distribution as { rows: readonly { id: string }[] }).rows.at(-1)?.id
  const inserts = external.map((row, index) => ({
    kind: 'insert',
    after: external[index - 1]?.id ?? last,
    row,
  }))
  return { ...(layer as object), ops: [...ops, ...inserts] }
}

function withAddedRows(distribution: unknown, added: readonly AddedRow[] = []): unknown {
  const { rows } = distribution as { rows: readonly object[] }
  return {
    ...(distribution as object),
    rows: [...rows, ...added.map(({ id, plugin, config }) => ({ id, plugin, config }))],
  }
}

/** The operator layer of the stand sets some rows as well: what a test asks of one goes over that. */
function withReplacedConfig(layer: unknown, added: NonNullable<ReleaseTreeOptions['rowConfig']>) {
  type Op = Readonly<{ kind: string; id?: string; config?: object }>
  const { ops } = layer as { ops: readonly Op[] }
  return {
    ...(layer as object),
    ops: ops.map(op =>
      op.kind === 'replace' && added[op.id!] !== undefined
        ? { ...op, config: { ...op.config, ...added[op.id!] } }
        : op,
    ),
  }
}

function withRowConfig(distribution: unknown, added: ReleaseTreeOptions['rowConfig']): unknown {
  if (added === undefined) return distribution
  type Row = Readonly<{ id: string; config: object }>
  const { rows: own, officialPlugins } = distribution as Readonly<{
    rows: readonly Row[]
    officialPlugins?: boolean
  }>
  const official = officialPlugins === true ? (officialPluginRows as readonly Row[]) : []
  const asksOfficial = official.some(({ id }) => added[id] !== undefined)
  const rows = asksOfficial ? [...own, ...official] : own
  const unknown = Object.keys(added).filter(id => !rows.some(row => row.id === id))
  if (unknown.length > 0) throw new Error(`no row of the release is named ${unknown.join(', ')}`)
  return {
    ...(distribution as object),
    ...(asksOfficial ? { officialPlugins: false } : {}),
    rows: rows.map(row =>
      added[row.id] === undefined ? row : { ...row, config: { ...row.config, ...added[row.id] } },
    ),
  }
}

export async function onReleaseTree(
  options: ReleaseTreeOptions,
  body: (tree: ReleaseTree) => Promise<void>,
): Promise<number | undefined> {
  const [exitCode] = await onReleaseTreeRuns(options, [body])
  return exitCode
}

export async function onReleaseTreeRuns(
  options: ReleaseTreeOptions,
  bodies: readonly ((tree: ReleaseTree) => Promise<void>)[],
): Promise<readonly (number | undefined)[]> {
  const dir = newScratch('release-tree-')
  let port = await freePort()
  const home = join(dir.base, 'home')
  const gateway = await startModelGateway(options.script, options.route, options.live)
  gateway.trustInProcess()
  const exitCodes: (number | undefined)[] = []
  const serve = async (run: number, body: (tree: ReleaseTree) => Promise<void>) => {
    await options.beforeRun?.(run, dir.storageRoot)
    for (let attempt = 1; ; attempt += 1) {
      const state = {
        dir,
        port,
        home,
        modelRoute: gateway.url,
        modelAuthorizations: () => gateway.authorizations(),
      }
      const left = rowsLeftOut(options.withoutRows, run)
      const swapped = options.plugins?.(run) ?? {}
      const outcome = await serveOnce(
        { ...options, withoutRows: left, plugins: () => swapped },
        state,
        run === 0,
        body,
      )
      if (outcome !== PORT_TAKEN) return outcome
      if (attempt === PORT_ATTEMPTS)
        throw new Error(`port ${String(port)} was taken on ${String(PORT_ATTEMPTS)} starts`)
      if (run === 0) port = await freePort()
    }
  }
  try {
    for (const [run, body] of bodies.entries()) exitCodes.push(await serve(run, body))
  } finally {
    await gateway.close()
    dir.remove()
  }
  return exitCodes
}

const STDERR_TAIL_LINES = 20

const stderrTail = (lines: readonly string[]) =>
  lines.length === 0
    ? ''
    : `\nserver stderr, last ${Math.min(lines.length, STDERR_TAIL_LINES)} of ${lines.length} lines:\n${lines.slice(-STDERR_TAIL_LINES).join('\n')}`
const SHUTDOWN_DEADLINE_MS = 100_000

// Any socket may take the probed port before the server binds it. Such a start accepted nothing, so it
// is started again: the first run on a new port, a later run on the port its saved clients know.
const PORT_ATTEMPTS = 5
const PORT_TAKEN = Symbol('port taken')

function lostThePort(started: S0Record | undefined): boolean {
  const failure = started?.['startFailure'] as { detail?: unknown } | undefined
  return started?.['outcome'] === 'start-failed' && String(failure?.detail).includes('EADDRINUSE')
}

type ReleaseState = Readonly<{
  dir: ReturnType<typeof newScratch>
  port: number
  home: string
  modelRoute: string
  modelAuthorizations(): readonly (string | null)[]
}>

async function serveOnce(
  options: ReleaseTreeOptions,
  state: ReleaseState,
  register: boolean,
  body: (tree: ReleaseTree) => Promise<void>,
): Promise<number | undefined | typeof PORT_TAKEN> {
  const { dir, port, home } = state
  const controller = new AbortController()
  const records: S0Record[] = []
  const serverErrors: string[] = []
  const startup = Promise.withResolvers<S0Record | undefined>()
  let env: EntryEnv | undefined
  let hitl: ToolHitlHolder | undefined
  let toolRuntime: (() => ReleaseToolRuntime) | undefined
  let toolScope: Context | undefined
  let exitCode: number | undefined
  const replaced =
    options.withoutTools === undefined ? [] : releaseWithoutTools(options.withoutTools)
  const released = entryObjects.map(
    object => replaced.find(other => other.name === object.name) ?? object,
  )
  const objects: readonly EntryObjectModule[] = released.map(object =>
    object.name === 'toolClock'
      ? {
          ...object,
          async install(scope, given) {
            await object.install(scope, given)
            env = given
            toolScope = scope
            hitl = toolHitlHolder(scope)
            toolRuntime = () => {
              const runtime = scope.get(toolRuntimeKey) as ReleaseToolRuntime | undefined
              if (runtime === undefined) throw new Error('no Tool runtime')
              return runtime
            }
          },
        }
      : object,
  )
  const rowConfig = { ...options.rowConfig, ...options.rowConfigAt?.(dir.stateRoot) }
  const distribution = withAddedRows(
    withoutRows(
      withRowConfig(releaseDistribution(options), rowConfig),
      'rows',
      rowsLeftOut(options.withoutRows, 0),
    ),
    options.addedRows,
  )
  const finished = runServe({
    ...(options.hostScreen === undefined ? {} : { hostScreen: options.hostScreen }),
    ...(options.time === undefined ? {} : { time: options.time }),
    ...(options.dependencyDeadlineMs === undefined
      ? {}
      : { dependencyDeadlineMs: options.dependencyDeadlineMs }),
    ...(options.publisherKeys === undefined ? {} : { publisherKeys: options.publisherKeys }),
    distribution,
    operator: withReplacedConfig(
      withExternalRows(
        withoutOfficialPlugins(
          withoutRows(
            withToolsAttempt(
              withProgramLimits(
                withToolSettings(
                  withObservation(
                    withAgentWaitInterval(
                      withQueueCapacity(
                        withHistoryKinds(
                          withCompaction(
                            withModelEndpoints(
                              withHostDevices(
                                operatorLayer({
                                  storageRoot: dir.storageRoot,
                                  port,
                                  modelRoute: state.modelRoute,
                                  ...(options.unacknowledgedResults === undefined
                                    ? {}
                                    : { unacknowledgedResults: options.unacknowledgedResults }),
                                }),
                                {
                                  ...(options.hostBrowser === undefined
                                    ? {}
                                    : { browser: { executable: options.hostBrowser } }),
                                  ...options.hostDevices,
                                },
                              ),
                              options,
                            ),
                            options,
                          ),
                          options.extraHistoryKinds,
                        ),
                        options.queueCapacity,
                      ),
                      options.reconciliationDelaysMs,
                    ),
                    options.observationPolicy,
                    options.observationLocatePages,
                  ),
                  options.toolSettings,
                ),
                options.programLimits,
              ),
              options.toolsAttemptMs,
            ),
            'ops',
            rowsLeftOut(options.withoutRows, 0),
          ),
          rowsLeftOut(options.withoutRows, 0),
        ),
        distribution,
        options.externalRows,
      ),
      rowConfig,
    ),
    plugins: {
      ...cordis,
      ...Object.fromEntries((options.addedRows ?? []).map(row => [row.plugin, row.definition])),
      ...options.plugins?.(0),
      ...(options.compactionProvider === undefined
        ? {}
        : {
            contextCompactionRow: createContextCompactionRow(options.compactionProvider),
          }),
    },
    entryObjects: objects,
    stateRoot: dir.stateRoot,
    stop: controller.signal,
    readinessTimeoutMs: READINESS_TIMEOUT_MS,
    shutdownDeadlineMs: SHUTDOWN_DEADLINE_MS,
    write: record => {
      records.push(record)
      if (record.kind === 'startup-result') startup.resolve(record)
    },
    stderr: line => serverErrors.push(line),
  })
  void finished.then(
    () => startup.resolve(undefined),
    () => startup.resolve(undefined),
  )
  try {
    const started = await startup.promise
    if (lostThePort(started)) {
      await finished.catch(() => undefined)
      return PORT_TAKEN
    }
    if (started?.['accepting'] !== true)
      throw new Error(
        `the server did not start accepting: ${JSON.stringify(started ?? null)}${stderrTail(serverErrors)}${warnings(records)}`,
      )
    if (
      env === undefined ||
      hitl === undefined ||
      toolRuntime === undefined ||
      toolScope === undefined
    )
      throw new Error('toolClock was not installed')
    const scope = toolScope
    const issue = toolDecisionsIssuerOf(env)
    const cli = (args: readonly string[], credential?: string) =>
      runOmne({
        args: [...args],
        home,
        server: `http://127.0.0.1:${String(port)}`,
        cwd: dir.base,
        ...(credential === undefined ? {} : { credential }),
      })
    const credential = 'erin-pw-release-tree-71f3'
    if (register) {
      expect((await cli(['register', '--login-identifier', 'erin'], credential)).status).toBe(0)
      expect((await cli(['login', '--login-identifier', 'erin'], credential)).status).toBe(0)
    }
    const registrar = () => {
      const parsed = tenantCodec.parse(savedTenant(home))
      if (!parsed.ok) throw new Error('the saved tenant does not parse')
      const principal = issue(parsed.value)
      if (principal === undefined) throw new Error('no registering principal')
      return { tenant: parsed.value, principal }
    }
    if (options.audience !== undefined)
      hitl.audience = options.audience(standingPrincipalRef(registrar().principal))
    const relogin = async () => {
      const again = await cli(['login', '--login-identifier', 'erin'], credential)
      expect(again.status, again.stderr).toBe(0)
      return savedLoginProof(home)
    }
    const startSession = async (text: string, definition?: string) => {
      const named = definition === undefined ? EVERY_TOOL : ['--definition', definition]
      const model = options.model === undefined ? [] : ['--model', options.model]
      const at = model.length > 0 ? named.slice(0, 2) : named
      const created = await cli(['create-session', ...at, ...model])
      expect(created.status, created.stderr + created.stdout).toBe(0)
      const session = String(bodyOf(created)['session'])
      const sent = await cli(['send-input', '--session', session, '--text', text])
      expect(sent.status, sent.stderr).toBe(0)
      return session
    }
    const holder = hitl
    const cards: ReleaseTree['cards'] = async (filter = {}) => {
      const at = await holder.host?.tenant(savedTenant(home))
      if (at?.kind !== 'ready') return []
      const page = await at.tenant.application.listPool(
        registrar().principal,
        ListPoolSchema.parse({
          protocol: 'hitl/1',
          tenantRef: savedTenant(home),
          locationRef: 'local',
          filter: { states: ['pending'], ...filter },
          limit: 20,
        }),
      )
      return page.kind === 'page' ? page.items : []
    }
    const issueWork = sessionWorkIssuerOf(env)
    const workAccess = (session: string, caller: 'intake' | 'coordinator') => {
      const { tenant } = registrar()
      const principal = issueWork({ tenant, session })
      if ('failure' in principal) throw new Error('no session work principal')
      const service = scope.intercept(sessionKey, { caller }).get(sessionKey) as
        | SessionService
        | undefined
      if (service === undefined) throw new Error('no Session service')
      return { service, access: { principal: principal.ok, tenant, session: session as SessionId } }
    }
    const archive: ReleaseTree['archive'] = async session => {
      const { service, access } = workAccess(session, 'intake')
      return service.work.control({
        ...access,
        operation: `sop_release-tree-archive-${session}` as SessionOperationId,
        intent: { kind: 'archive' },
      })
    }
    const work: ReleaseTree['work'] = async session => {
      const { service, access } = workAccess(session, 'coordinator')
      return service.work.readWork(access)
    }
    await body({
      port,
      home,
      clients: savedClients(port, home),
      storageRoot: dir.storageRoot,
      env,
      scope,
      hitl,
      toolRuntime,
      records,
      serverOutput: () => serverErrors,
      modelAuthorizations: state.modelAuthorizations,
      cli,
      relogin,
      startSession,
      registrar,
      cards,
      archive,
      work,
    })
  } catch (error) {
    if (serverErrors.length > 0)
      process.stderr.write(`release tree, server stderr:\n${serverErrors.join('\n')}\n`)
    throw error
  } finally {
    controller.abort('test: stop')
    exitCode = (await finished.catch(() => undefined))?.exitCode
    if (exitCode !== undefined && exitCode !== 0)
      process.stderr.write(
        `release tree, server exit ${String(exitCode)}: ${unsettled(records)}${warnings(records)}\n`,
      )
  }
  return exitCode
}

function warnings(records: readonly S0Record[]): string {
  const lines = records
    .filter(
      record => record['signal'] === 'log' && ['warn', 'error'].includes(String(record['level'])),
    )
    .map(
      record =>
        `${String(record['time'])} ${String(record['component'])}: ${String((record['fields'] as { text?: unknown } | undefined)?.text)}`,
    )
  return lines.length === 0
    ? ''
    : `\nserver warnings, last ${Math.min(lines.length, STDERR_TAIL_LINES)} of ${lines.length}:\n${lines.slice(-STDERR_TAIL_LINES).join('\n')}`
}

// What a shutdown left unsettled, row by row: a server that exits non-zero names its own cause.
function unsettled(records: readonly S0Record[]): string {
  const result = records.findLast(record => record['kind'] === 'shutdown-result')
  if (result === undefined) return 'no shutdown result was written'
  const outcomes = result['outcomes'] as readonly Readonly<{ result: { kind: string } }>[]
  return JSON.stringify({
    ...result,
    outcomes: outcomes.filter(outcome => outcome.result.kind !== 'settled'),
  })
}

export { pollUntil, textsOf }

export const toolResults = (entries: readonly Entry[]): string[] =>
  entries
    .filter(entry => entry.kind === 'message.tool')
    .map(entry => modelTextsOf(entry.payload).join('\n'))

export async function answerCard(tree: ReleaseTree, session: string, text: string): Promise<void> {
  const [item] = await pollUntil(
    'the card of the session',
    () => tree.cards({ sessionRef: session }),
    cards => cards.length === 1,
  )
  if (item === undefined) throw new Error('the session has no card')
  const answered = await tree.cli([
    'submit-reply',
    '--request',
    item.card.ref.request.requestId,
    '--card',
    item.card.ref.cardId,
    '--revision',
    item.card.revision,
    '--text',
    text,
    '--reply-id',
    `reply-${session}`,
  ])
  expect(answered.status, answered.stderr).toBe(0)
}

export function historyOf(tree: ReleaseTree, session: string): Promise<readonly Entry[]> {
  return history(tree.port, tree.home, session)
}

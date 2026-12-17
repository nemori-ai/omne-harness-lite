import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { createInterface } from 'node:readline'
import { fileURLToPath } from 'node:url'
import { readJsonText, writeJsonText } from '../../../../../packages/common/json-text/dist/index.js'
import {
  judgeCompaction,
  judgeMessage,
  type CompactionBase,
  type CompactionContext,
  type CompactionMessage,
  type Message,
  type PairingWitness,
  type RecordEntryRef,
} from '../../../../../packages/common/message/dist/index.js'
import { DEFAULT_COMPACTION_CONFIGURATION } from '../../../../../packages/context/context-compaction/dist/default-configuration.js'
import { planDefaultCompaction } from '../../../../../packages/context/context-compaction/dist/default-plan.js'
import {
  judgeBudget,
  triggerOf,
} from '../../../../../packages/context/request-context-contract/dist/budget.js'
import { project } from '../../../../../packages/context/request-context-contract/dist/projection.js'
import type {
  CompactionPolicy,
  HistoryRow,
} from '../../../../../packages/context/request-context-contract/dist/index.js'
import type { TenantId } from '../../../../../packages/identity/legal-identity/dist/index.js'
import type {
  EntryId,
  HistoryEntry,
  SessionAccessCheck,
  SessionId,
  SessionRevision,
} from '../../../../../packages/session/session-contract/dist/index.js'
import {
  createHistorySearch,
  followSession,
  type SearchCursorSeal,
  type SearchLimits,
  type SearchPolicy,
} from '../../../../../packages/session/session-search/dist/index.js'
import {
  createMemoryIndex,
  tree as payloadTree,
  type MemoryIndex,
} from '../../../../../packages/session/session-search/dist/testing.js'
import {
  attachSessions,
  createSessionsAuthor,
  sessionsToolModule,
  type BoundSessions,
  type SessionSummary,
} from '../../../../../packages/session/session-tools/dist/index.js'
import { readToolRegistration } from '../../../../../packages/tool/tool-contract/dist/binding.js'
import {
  describeCommandArgumentsRejection,
  describeCommandCallRejection,
  decodeCommandCallText,
} from '../../../../../packages/tool/tool-contract/dist/command-call.js'
import { toolDeclarationOf } from '../../../../../packages/tool/tool-contract/dist/index.js'
import {
  commandArguments,
  deriveDefinition,
} from '../../../../../packages/tool/tool-contract/dist/provider.js'
import {
  createIndependentToolScope,
  executeTool,
} from '../../../../../packages/tool/tool/dist/index.js'

const HERE = dirname(fileURLToPath(import.meta.url))
const REPO = resolve(HERE, '../../../../..')
const PROFILES_JSON = resolve(
  REPO,
  'packages/model/model-host-local/tests/fixtures/official-profiles.json',
)
const DEFAULT_PREP_TS = resolve(
  REPO,
  'packages/context/context-compaction/src/default-preparation.ts',
)

const JSON_LIMITS = {
  maxBytes: 262_144,
  maxDepth: 16,
  maxItems: 1024,
  maxMembers: 128,
  maxStringLength: 131_072,
  maxNumberLength: 64,
}
const VISIBILITY = { toHuman: true, toModel: true } as const
const DERIVATION = { owner: 'bench', record: 'scale-bridge', revision: '2', digest: 'd2' } as const
const TENANT = {
  organization: 'org_c0mpact10nscale00000000000',
  account: 'acc_c0mpact10nscale00000000000',
} as unknown as TenantId

const SEARCH_LIMITS: SearchLimits = {
  candidateBatch: 256,
  verifyBatch: 128,
  timeBudgetMs: 30_000,
  maxCandidates: 200_000,
  scanBytes: 500_000_000,
  tailPageBytes: 262_144,
  maxFrozen: 64,
}
const SEARCH_POLICY: SearchPolicy = {
  query: {
    maxGramsPerLiteral: 16,
    maxAlternatives: 32,
    maxLiterals: 8,
    maxLiteralLength: 256,
    maxPatternLength: 512,
    maxProgramSize: 4096,
    maxScopeSessions: 64,
  },
  search: SEARCH_LIMITS,
  maxPageSize: 50,
  maxConcurrent: 8,
  maxQueued: 16,
}

export type ResolvedModelProfile = Readonly<{
  model: string
  windowTokens: number
  inputLimitTokens: number | null
  outputLimitTokens: number | null
  triggerPercent: string
  headroomTokens: number
  softTriggerTokens: number
  effectiveTriggerTokens: number
  researchGuardTokens: number
}>

export type SandboxEntryInput = Readonly<{
  position: string
  session?: string
  atIso?: string | null
  role: 'user' | 'assistant' | 'tool' | 'system_reminder'
  text: string
  calls?: readonly Readonly<{ id: string; name: string; arguments: string }>[]
  resultCallId?: string | null
  tokens: number
}>

type StoredRow = {
  position: RecordEntryRef
  session: SessionId
  seq: number
  atIso: string | null
  role: 'user' | 'assistant' | 'tool' | 'system_reminder' | 'compaction'
  text: string
  calls: readonly Readonly<{ id: string; name: string; arguments: string }>[]
  resultCallId: string | null
  tokens: number
  message: Message
  historyEntry: HistoryEntry
}

function readDefaultInstructionText(): string {
  const src = readFileSync(DEFAULT_PREP_TS, 'utf8')
  const chunk = src.split('const instructionText =', 2)[1]?.split('\n\n', 2)[0] ?? ''
  const parts = [...chunk.matchAll(/'([^']*)'/gu)].map(m => m[1])
  const text = parts.join('')
  if (text.length === 0)
    throw new Error('Unable to extract instructionText from default-preparation.ts')
  return text
}

function loadProfilesMap(
  triggerPercentOverride = '95',
  headroomTokens = 0,
): Record<string, ResolvedModelProfile> {
  const raw = JSON.parse(readFileSync(PROFILES_JSON, 'utf8')) as unknown
  const list = Array.isArray(raw)
    ? raw
    : ((raw as { profiles?: unknown[] }).profiles ?? Object.values(raw as Record<string, unknown>))
  const out: Record<string, ResolvedModelProfile> = {}
  const policy: CompactionPolicy = {
    triggerPercent: triggerPercentOverride,
    headroomTokens: headroomTokens > 0 ? String(headroomTokens) : null,
    reloadPercent: '40',
  }
  for (const item of list) {
    const rec = item as Record<string, any>
    const def = rec['definition'] ?? rec
    if (def?.['kind'] !== 'llm' || !def?.['context']?.['window']?.['provided']) continue
    const s0 = (def['suppliers'] ?? [])[0] ?? {}
    const slug = String(s0['model'] ?? '')
    if (!slug) continue
    const windowTokens = Number(def['context']['window']['provided'])
    const inputRaw = def['context']['input']?.['provided']
    const outputRaw = def['context']['output']?.['provided']
    const inputLimitTokens = inputRaw ? Number(inputRaw) : null
    const outputLimitTokens = outputRaw ? Number(outputRaw) : null
    const soft = Number(triggerOf(def['context'], policy))
    const effective = inputLimitTokens !== null && inputLimitTokens < soft ? inputLimitTokens : soft
    const guard = Math.floor(windowTokens * 0.15)
    out[slug] = {
      model: slug,
      windowTokens,
      inputLimitTokens,
      outputLimitTokens,
      triggerPercent: triggerPercentOverride,
      headroomTokens,
      softTriggerTokens: soft,
      effectiveTriggerTokens: effective,
      researchGuardTokens: guard,
    }
  }
  if (out['google/gemini-4-neon'] && !out['google/gemini-3.1-pro-preview']) {
    out['google/gemini-3.1-pro-preview'] = {
      ...out['google/gemini-4-neon'],
      model: 'google/gemini-3.1-pro-preview',
    }
  }
  return out
}

function buildSessionsToolRuntime(resultMaxBytes = 131_072) {
  const cfg = readJsonText(JSON.stringify({ resultMaxBytes }), JSON_LIMITS)
  if (cfg.kind !== 'ok') throw new Error('Invalid Sessions construction JSON')
  const created = createSessionsAuthor(cfg.value)
  if ('failure' in created) throw new Error(JSON.stringify(created.failure))
  const registration = readToolRegistration(created.ok)
  if (registration?.kind !== 'commands')
    throw new Error('Expected commands registration for Sessions')
  const definition = deriveDefinition(
    {
      asset: { name: 'Sessions', adoption: sessionsToolModule.executor },
      requiredCapabilities: [],
    },
    created.ok.facts,
  )
  const decl = toolDeclarationOf(definition)
  return {
    definition,
    operations: registration.operations,
    declaration: {
      name: decl.name,
      description: decl.description,
      parameters: JSON.parse(writeJsonText(decl.argumentsSchema)) as Record<string, unknown>,
    },
  }
}

function paddedMsgId(tag: string): string {
  const clean = tag.replace(/[^A-Za-z0-9]/gu, '').slice(-20)
  return `msg_${clean.padStart(22, '0')}`
}

function makeMessage(
  idTag: string,
  role: 'user' | 'assistant' | 'tool' | 'system_reminder',
  text: string,
  calls: readonly Readonly<{ id: string; name: string; arguments: string }>[] = [],
  resultCallId: string | null = null,
): Message {
  const blocks: Record<string, unknown>[] = []
  if (role === 'tool') {
    blocks.push({
      kind: 'tool_result',
      id: 'r0',
      visibility: VISIBILITY,
      callId: resultCallId ?? 'call_unknown',
    })
    if (text.length > 0) {
      blocks.push({ kind: 'text', id: 't0', visibility: VISIBILITY, text })
    }
  } else if (role === 'assistant' && calls.length > 0) {
    if (text.length > 0) {
      blocks.push({ kind: 'text', id: 't0', visibility: VISIBILITY, text })
    }
    calls.forEach((c, idx) => {
      blocks.push({
        kind: 'tool_call',
        id: `c${String(idx)}`,
        visibility: VISIBILITY,
        callId: c.id,
        name: c.name || 'tool',
        arguments: { kind: 'null' },
      })
    })
  } else {
    blocks.push({
      kind: 'text',
      id: 't0',
      visibility: VISIBILITY,
      text: text.length > 0 ? text : '(empty)',
    })
  }
  const judged = judgeMessage({ id: paddedMsgId(idTag), role, blocks })
  if ('rejected' in judged) {
    throw new Error(`judgeMessage rejected ${idTag} (${role}): ${judged.rejected}`)
  }
  return judged.ok
}

function searchableTextOf(
  role: StoredRow['role'],
  text: string,
  calls: readonly Readonly<{ id: string; name: string; arguments: string }>[],
  resultCallId: string | null,
): string {
  const parts: string[] = []
  if (text) parts.push(text)
  for (const c of calls) {
    parts.push(`[tool_call id=${c.id} name=${c.name}] ${c.arguments}`)
  }
  if (role === 'tool' && resultCallId) {
    parts.unshift(`[tool_result call_id=${resultCallId}]`)
  }
  return parts.join('\n') || '(empty)'
}

function makeHistoryEntry(
  position: string,
  revision: string,
  role: StoredRow['role'],
  searchableText: string,
  calls: readonly Readonly<{ id: string; name: string; arguments: string }>[],
  resultCallId: string | null,
): HistoryEntry {
  const kind = `message.${role}`
  return {
    id: position as EntryId,
    revision: revision as SessionRevision,
    kind,
    schema: { name: 'bench', revision: '2' },
    payload: payloadTree({
      message: {
        id: paddedMsgId(position),
        role,
        blocks: [{ kind: 'text', id: 'b0', visibility: VISIBILITY, text: searchableText }],
        ...(calls.length > 0 ? { tool_calls: calls } : {}),
        ...(resultCallId ? { tool_call_id: resultCallId } : {}),
      },
    }),
    origin: { owner: 'bench', via: null, source: { owner: 'bench', record: 'r', revision: '2' } },
  } as unknown as HistoryEntry
}

class SandboxInstance {
  readonly sandboxId: string
  readonly activeSessionId: SessionId
  activeSessionIdCurrent: SessionId
  visibleMaxEntryNum: number | null = null
  readonly sessionTitle: string | null
  readonly profile: ResolvedModelProfile
  readonly rows: StoredRow[] = []
  readonly byPos = new Map<string, StoredRow>()
  readonly pairings: PairingWitness[] = []
  readonly memoryIndex: MemoryIndex
  readonly sessionTitles = new Map<string, string | null>()
  readonly sessionFirstAt = new Map<string, string>()
  readonly sessionLastAt = new Map<string, string>()
  readonly sessionRelations = new Map<
    string,
    { relation: 'main' | 'child' | 'handoff'; origin: SessionId | null }
  >()
  private currentSessionStartRow = 0
  private epochCounter = 1
  private handoffCounter = 0
  private searchService: ReturnType<typeof createHistorySearch<string>>

  constructor(
    sandboxId: string,
    activeSessionId: string,
    sessionTitle: string | null,
    profile: ResolvedModelProfile,
  ) {
    this.sandboxId = sandboxId
    this.activeSessionId = activeSessionId as SessionId
    this.activeSessionIdCurrent = activeSessionId as SessionId
    this.sessionTitle = sessionTitle
    this.profile = profile
    this.memoryIndex = createMemoryIndex()
    const access: SessionAccessCheck<string> = {
      async check() {
        return {
          kind: 'allowed',
          evidence: { owner: 'bench', record: 'allow', revision: '1', digest: 'ok' } as never,
        }
      },
    }
    const seal: SearchCursorSeal = {
      seal: async (_tenant, cursor) =>
        Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url'),
      async open(_tenant, sealed) {
        try {
          return JSON.parse(Buffer.from(sealed, 'base64url').toString('utf8'))
        } catch {
          return 'invalid'
        }
      },
    }
    this.searchService = createHistorySearch<string>({
      access,
      index: this.memoryIndex,
      log: this.buildExactPositionReader(new Map()),
      seal,
      policy: SEARCH_POLICY,
      now: () => Date.now(),
    })
  }

  async loadEntries(
    entries: readonly SandboxEntryInput[],
    pairs: readonly [string, string][],
    skipSearchIndex = false,
  ): Promise<void> {
    const callLookup = new Map<string, string>()
    for (const [callPos, resPos] of pairs) callLookup.set(resPos, callPos)

    for (const raw of entries) {
      const sess = (raw.session ?? (this.activeSessionId as string)) as SessionId
      const calls = raw.calls ?? []
      const resId = raw.resultCallId ?? null
      const msg = makeMessage(raw.position, raw.role, raw.text, calls, resId)
      const sText = searchableTextOf(raw.role, raw.text, calls, resId)
      const seq = this.rows.length + 1
      const atIso = raw.atIso ?? new Date(Date.UTC(2026, 11, 1, 0, 0, seq)).toISOString()
      const hEntry = makeHistoryEntry(raw.position, String(seq), raw.role, sText, calls, resId)
      const stored: StoredRow = {
        position: raw.position as RecordEntryRef,
        session: sess,
        seq,
        atIso,
        role: raw.role,
        text: raw.text,
        calls,
        resultCallId: resId,
        tokens: raw.tokens,
        message: msg,
        historyEntry: hEntry,
      }
      this.rows.push(stored)
      this.byPos.set(raw.position, stored)
      if (!this.sessionTitles.has(sess)) {
        this.sessionTitles.set(
          sess,
          sess === this.activeSessionId ? this.sessionTitle : `Session ${sess}`,
        )
      }
      if (!this.sessionRelations.has(sess)) {
        this.sessionRelations.set(sess, { relation: 'main', origin: null })
      }
      if (!this.sessionFirstAt.has(sess)) this.sessionFirstAt.set(sess, atIso)
      this.sessionLastAt.set(sess, atIso)
      if (raw.role === 'tool') {
        const callPos = callLookup.get(raw.position) ?? null
        this.pairings.push({
          result: raw.position as RecordEntryRef,
          call: callPos as RecordEntryRef | null,
        })
      }
    }
    this.indexDirty = true
    if (!skipSearchIndex) {
      await this.ensureSearchIndex()
    }
  }

  private indexDirty = true

  private async ensureSearchIndex(): Promise<void> {
    if (!this.indexDirty) return
    this.indexDirty = false
    await this.rebuildSearchIndex()
  }

  private isRowVisible(r: StoredRow): boolean {
    if (this.visibleMaxEntryNum === null) return true
    const p = r.position as string
    if (p.startsWith('e')) {
      const n = Number(p.slice(1))
      if (!Number.isNaN(n) && n > this.visibleMaxEntryNum) return false
    }
    return true
  }

  private async rebuildSearchIndex(): Promise<void> {
    const bySession = new Map<SessionId, StoredRow[]>()
    for (const r of this.rows) {
      if (r.role === 'compaction' || (r.position as string).startsWith('b')) continue
      if (!this.isRowVisible(r)) continue
      const list = bySession.get(r.session) ?? []
      list.push(r)
      bySession.set(r.session, list)
    }
    const customReader = this.buildExactPositionReader(bySession)
    const freshIndex = createMemoryIndex()
    const gen = freshIndex.ready()
    for (const sess of bySession.keys()) {
      for (;;) {
        const step = await followSession(
          { log: customReader, index: freshIndex },
          {
            tenant: TENANT,
            generation: gen,
            session: sess,
            cover: freshIndex.coverOf(gen, sess),
            maxBytes: 50_000_000,
          },
        )
        if ('failure' in step || step.ok.exhausted) break
      }
    }
    const access: SessionAccessCheck<string> = {
      async check() {
        return {
          kind: 'allowed',
          evidence: { owner: 'bench', record: 'allow', revision: '1', digest: 'ok' } as never,
        }
      },
    }
    const seal: SearchCursorSeal = {
      seal: async (_tenant, cursor) =>
        Buffer.from(JSON.stringify(cursor), 'utf8').toString('base64url'),
      async open(_tenant, sealed) {
        try {
          return JSON.parse(Buffer.from(sealed, 'base64url').toString('utf8'))
        } catch {
          return 'invalid'
        }
      },
    }
    this.searchService = createHistorySearch<string>({
      access,
      index: freshIndex,
      log: customReader,
      seal,
      policy: SEARCH_POLICY,
      now: () => Date.now(),
    })
  }

  private buildExactPositionReader(bySession: Map<SessionId, StoredRow[]>) {
    return {
      async stamp() {
        const parts = [...bySession.entries()].map(([s, list]) => `${s}:${String(list.length)}`)
        return { ok: parts.join('|') as never }
      },
      async sessions() {
        return {
          ok: [...bySession.entries()].map(([session, list]) => ({
            session,
            tail: String(list.length) as SessionRevision,
            archived: false,
          })),
        }
      },
      async judge(input: {
        session: SessionId
        after: SessionRevision
        maxBytes: number
        spec: any
      }) {
        const { createJudge } =
          await import('../../../../../packages/session/session-search/dist/index.js')
        const judge = createJudge(input.spec)
        const list = bySession.get(input.session) ?? []
        const start = Number(input.after)
        const slice = list.slice(start)
        return {
          ok: {
            entries: slice.map((r, idx) => ({
              position: r.position as unknown as EntryId,
              revision: String(start + idx + 1) as SessionRevision,
              at: Date.parse(r.atIso ?? '') || start + idx + 1,
              match: judge ? judge(r.historyEntry) : null,
            })),
            through: String(list.length) as SessionRevision,
            exhausted: true,
            bytes: slice.reduce((a, b) => a + b.text.length, 0),
          },
        }
      },
      async extract(input: { session: SessionId; after: SessionRevision; maxBytes: number }) {
        const { documentsOf } =
          await import('../../../../../packages/session/session-search/dist/index.js')
        const list = bySession.get(input.session) ?? []
        const start = Number(input.after)
        const slice = list.slice(start)
        return {
          ok: {
            entries: slice.map((r, idx) => ({
              position: r.position as unknown as EntryId,
              revision: String(start + idx + 1) as SessionRevision,
              at: Date.parse(r.atIso ?? '') || start + idx + 1,
              documents: documentsOf(r.historyEntry),
            })),
            through: String(list.length) as SessionRevision,
            exhausted: true,
            bytes: slice.reduce((a, b) => a + b.text.length, 0),
          },
        }
      },
      async judgeAt(input: {
        points: readonly { session: SessionId; position: EntryId }[]
        spec: any
      }) {
        const { createJudge } =
          await import('../../../../../packages/session/session-search/dist/index.js')
        const judge = createJudge(input.spec)
        return {
          ok: input.points.map(pt => {
            const r = (bySession.get(pt.session) ?? []).find(
              item => (item.position as string) === (pt.position as string),
            )
            if (!r) return null
            return {
              position: r.position as unknown as EntryId,
              revision: String(r.seq) as SessionRevision,
              at: Date.parse(r.atIso ?? '') || r.seq,
              match: judge ? judge(r.historyEntry) : null,
            }
          }),
        }
      },
    }
  }

  private historyRowsUpTo(upToIndex: number): HistoryRow[] {
    return this.rows.slice(this.currentSessionStartRow, upToIndex + 1).map((r, idx) => ({
      seq: String(idx + 1) as never,
      entry: r.position,
      prefixDigest: `d_${String(idx)}`,
      message: r.message,
    }))
  }

  projectedActiveView(upToIndex = this.rows.length - 1) {
    if (upToIndex < 0 || this.rows.length === 0) {
      return {
        activePositions: [] as string[],
        activeTokens: 0,
        latestCompaction: null as string | null,
      }
    }
    const hRows = this.historyRowsUpTo(upToIndex)
    const proj = project(hRows, `epoch_${String(this.epochCounter)}` as never)
    const activePositions = proj.messages.map(m => m.entry as string)
    const activeTokens = activePositions.reduce(
      (sum, pos) => sum + (this.byPos.get(pos)?.tokens ?? 0),
      0,
    )
    return {
      activePositions,
      activeTokens,
      latestCompaction: proj.compaction ? (proj.compaction.entry as string) : null,
    }
  }

  checkBudgetAt(fixedFrameTokens: number, upToIndex = this.rows.length - 1) {
    const view = this.projectedActiveView(upToIndex)
    const wholeTokens = fixedFrameTokens + view.activeTokens
    const supplier = { owner: 'bench', name: 'supplier', revision: '1', digest: 's1' }
    const limitOf = (limit: number) => ({
      provided: String(limit),
      upstream: { kind: 'finite' as const, amount: String(limit) },
    })
    const checks = [
      {
        metric: 'input-tokens' as const,
        subject: 'request' as const,
        supplier,
        limit: String(this.profile.inputLimitTokens ?? this.profile.windowTokens),
        measurement: { kind: 'exact' as const, amount: String(wholeTokens) },
        constraint: limitOf(this.profile.inputLimitTokens ?? this.profile.windowTokens),
      },
    ]
    const fixedChecks = [
      {
        ...checks[0]!,
        measurement: { kind: 'exact' as const, amount: String(fixedFrameTokens) },
      },
    ]
    const verdict = judgeBudget({
      whole: { checks },
      fixedPart: { checks: fixedChecks },
      context: {
        window: limitOf(this.profile.windowTokens),
        input: this.profile.inputLimitTokens ? limitOf(this.profile.inputLimitTokens) : null,
        output: limitOf(this.profile.outputLimitTokens ?? 32_768),
        compactionTriggerPercent: this.profile.triggerPercent,
      },
      limits: [],
      policy: {
        triggerPercent: this.profile.triggerPercent,
        headroomTokens:
          this.profile.headroomTokens > 0 ? String(this.profile.headroomTokens) : null,
        reloadPercent: '40',
      },
    })
    return {
      verdict: verdict.kind,
      needsCompaction: verdict.kind === 'needs-compaction',
      wholeTokens,
      activeTokens: view.activeTokens,
      activePositions: view.activePositions,
      latestCompaction: view.latestCompaction,
    }
  }

  private currentWindowRows(upToIndex: number): StoredRow[] {
    const slice = this.rows.slice(this.currentSessionStartRow, upToIndex + 1)
    let previous: StoredRow | undefined
    for (let i = slice.length - 1; i >= 0; i--) {
      if (slice[i]!.role === 'compaction') {
        previous = slice[i]
        break
      }
    }
    if (!previous || previous.message.role !== 'compaction') return slice
    const prior = previous.message
    const boundary = slice.findIndex(r => r.position === prior.covers.to)
    const kept = new Set<string>(prior.retained as readonly string[])
    return slice.filter((r, idx) => idx > boundary || kept.has(r.position as string))
  }

  private latestPriorCompaction(windowRows: readonly StoredRow[]): StoredRow | undefined {
    for (let i = windowRows.length - 1; i >= 0; i--) {
      if (windowRows[i]!.role === 'compaction') return windowRows[i]
    }
    return undefined
  }

  async planEpoch(options: {
    upToIndex?: number
    fixedFrameTokens: number
    instructionTokens?: number
    retainPercent?: number
    customRetained?: readonly string[]
    customCoverTo?: string
  }) {
    const upToIndex = options.upToIndex ?? this.rows.length - 1
    const windowRows = this.currentWindowRows(upToIndex)
    if (windowRows.length === 0) {
      return { kind: 'cannot-fit' as const, reason: 'empty-window', retained: [] as string[] }
    }
    const origin = this.rows[this.currentSessionStartRow]!.position
    const priorComp = this.latestPriorCompaction(windowRows)
    const windowPosSet = new Set(windowRows.map(r => r.position as string))
    const activePairings: PairingWitness[] = this.pairings.filter(p =>
      windowPosSet.has(p.result as string),
    )
    const base: CompactionBase = priorComp
      ? { kind: 'previous', record: priorComp.position, pairings: activePairings }
      : { kind: 'initial', pairings: activePairings }

    let coverTo: RecordEntryRef
    let retained: readonly RecordEntryRef[]
    let trimmedCount = 0

    if (options.customRetained !== undefined) {
      coverTo = (options.customCoverTo ?? (windowRows.at(-1)!.position as string)) as RecordEntryRef
      retained = options.customRetained as readonly RecordEntryRef[]
    } else {
      const cfg = {
        ...DEFAULT_COMPACTION_CONFIGURATION,
        ...(options.retainPercent !== undefined ? { retainPercent: options.retainPercent } : {}),
      }
      const input = {
        outputMessageId: paddedMsgId('draftsummary'),
        history: {
          origin,
          upper: windowRows.at(-1)!.position,
          epoch: String(this.epochCounter),
          base,
          entries: windowRows.map((r, idx) => ({
            ref: r.position,
            sequence: String(idx + 1),
            message: r.message,
            represented: [r.message],
          })),
          logOrder: windowRows.map(r => r.position),
          barriers: [],
          protected: [],
        },
        target: {
          profile: {
            profile: {
              definition: {
                context: { window: { provided: String(this.profile.windowTokens) } },
              },
            },
          },
        },
      }
      const measure = async (refs: readonly RecordEntryRef[]) => ({
        ok: String(refs.reduce((s, ref) => s + (this.byPos.get(ref as string)?.tokens ?? 0), 0)),
      })
      const planned = await planDefaultCompaction(input as never, measure as never, cfg)
      if ('failure' in planned) {
        return { kind: 'failure' as const, reason: JSON.stringify(planned.failure), retained: [] }
      }
      if (planned.ok.kind !== 'planned') {
        return {
          kind: planned.ok.kind,
          reason: planned.ok.reason,
          diagnostic: planned.ok.diagnostic,
          retained: [] as string[],
        }
      }
      coverTo = planned.ok.coverTo
      retained = planned.ok.retained
      trimmedCount = planned.ok.trimmed.length
    }

    const endIdx = windowRows.findIndex(r => r.position === coverTo)
    if (endIdx < 0) {
      return { kind: 'rejected' as const, reason: 'coverTo-not-in-window', retained: [] }
    }
    const context: CompactionContext = {
      origin,
      base,
      covered: windowRows.slice(0, endIdx + 1).map(r => ({ ref: r.position, message: r.message })),
      after: windowRows.slice(endIdx + 1).map(r => ({ ref: r.position, message: r.message })),
      open: [],
    }
    const probeSummary = {
      id: paddedMsgId(`compprobe${String(this.epochCounter)}`),
      role: 'compaction',
      blocks: [{ kind: 'text', id: 's0', visibility: VISIBILITY, text: 'probe summary' }],
      covers: { from: origin, to: coverTo },
      retained,
      derivation: DERIVATION,
    }
    const judged = judgeCompaction(probeSummary, context)
    if ('rejected' in judged) {
      return {
        kind: 'rejected' as const,
        reason: `${judged.rejected}${judged.ref ? `:${String(judged.ref)}` : ''}`,
        retained: [] as string[],
      }
    }

    const activeTokens = windowRows.reduce((s, r) => s + r.tokens, 0)
    const retainedTokens = retained.reduce(
      (s, ref) => s + (this.byPos.get(ref as string)?.tokens ?? 0),
      0,
    )
    const maxOutReserve = 16_000
    const hardCeiling = Math.min(
      this.profile.inputLimitTokens ?? this.profile.windowTokens,
      Math.max(0, this.profile.windowTokens - maxOutReserve),
    )
    const originalSummaryFits =
      options.fixedFrameTokens + activeTokens + (options.instructionTokens ?? 120) <=
      Math.floor(hardCeiling * 0.88)
    const summarizedPositions = windowRows
      .slice(0, endIdx + 1)
      .map(r => r.position as string)
      .filter(pos => !retained.includes(pos as RecordEntryRef))

    return {
      kind: 'planned' as const,
      baseKind: base.kind,
      origin: origin as string,
      coverTo: coverTo as string,
      retained: retained as readonly string[],
      summarizedPositions,
      activeTokens,
      retainedTokens,
      originalSummaryFits,
      trimmedCount,
      roomForSummaryUnderGuard: Math.max(0, this.profile.researchGuardTokens - retainedTokens),
      roomForSummaryInWindow: Math.max(
        0,
        this.profile.effectiveTriggerTokens - options.fixedFrameTokens - retainedTokens,
      ),
    }
  }

  async commitCompaction(options: {
    upToIndex?: number
    coverTo: string
    retained: readonly string[]
    summaryText: string
    summaryTokens: number
  }) {
    const upToIndex = options.upToIndex ?? this.rows.length - 1
    const windowRows = this.currentWindowRows(upToIndex)
    const origin = this.rows[this.currentSessionStartRow]!.position
    const priorComp = this.latestPriorCompaction(windowRows)
    const windowPosSet = new Set(windowRows.map(r => r.position as string))
    const activePairings: PairingWitness[] = this.pairings.filter(p =>
      windowPosSet.has(p.result as string),
    )
    const base: CompactionBase = priorComp
      ? { kind: 'previous', record: priorComp.position, pairings: activePairings }
      : { kind: 'initial', pairings: activePairings }
    const endIdx = windowRows.findIndex(r => (r.position as string) === options.coverTo)
    if (endIdx < 0) return { ok: false as const, rejected: 'coverTo-not-found' }

    const compPos = `c${String(this.epochCounter)}` as RecordEntryRef
    const candidate = {
      id: paddedMsgId(compPos),
      role: 'compaction',
      blocks: [{ kind: 'text', id: 's0', visibility: VISIBILITY, text: options.summaryText }],
      covers: { from: origin, to: options.coverTo as RecordEntryRef },
      retained: options.retained as readonly RecordEntryRef[],
      derivation: DERIVATION,
    }
    const context: CompactionContext = {
      origin,
      base,
      covered: windowRows.slice(0, endIdx + 1).map(r => ({ ref: r.position, message: r.message })),
      after: windowRows.slice(endIdx + 1).map(r => ({ ref: r.position, message: r.message })),
      open: [],
    }
    const judged = judgeCompaction(candidate, context)
    if ('rejected' in judged) {
      return {
        ok: false as const,
        rejected: `${judged.rejected}${judged.ref ? `:${String(judged.ref)}` : ''}`,
      }
    }

    const globalCoverIdx = this.rows.findIndex(r => (r.position as string) === options.coverTo)
    const atIso = this.rows[globalCoverIdx]?.atIso ?? new Date().toISOString()
    const hEntry = makeHistoryEntry(
      compPos,
      String(this.rows.length + 1),
      'compaction',
      options.summaryText,
      [],
      null,
    )
    const compRow: StoredRow = {
      position: compPos,
      session: this.activeSessionIdCurrent,
      seq: this.rows.length + 1,
      atIso,
      role: 'compaction',
      text: options.summaryText,
      calls: [],
      resultCallId: null,
      tokens: options.summaryTokens,
      message: judged.ok,
      historyEntry: hEntry,
    }
    this.rows.splice(globalCoverIdx + 1, 0, compRow)
    this.byPos.set(compPos, compRow)
    this.epochCounter += 1
    this.indexDirty = true

    const newUpTo = upToIndex + 1
    const view = this.projectedActiveView(newUpTo)
    return {
      ok: true as const,
      compactionPosition: compPos as string,
      epoch: this.epochCounter,
      newUpToIndex: newUpTo,
      activePositions: view.activePositions,
      activeTokens: view.activeTokens,
      underResearchGuard: view.activeTokens < this.profile.researchGuardTokens,
    }
  }

  async commitSessionHandoff(options: {
    upToIndex?: number
    newSessionId?: string
    batonText: string
    batonTokens: number
  }) {
    const upToIndex = options.upToIndex ?? this.rows.length - 1
    const prevSession = this.activeSessionIdCurrent
    this.handoffCounter += 1
    const nextSession = (options.newSessionId ??
      `${String(this.activeSessionId)}_h${String(this.handoffCounter)}`) as SessionId
    const batonPos = `b${String(this.handoffCounter)}` as RecordEntryRef
    const atIso = this.rows[upToIndex]?.atIso ?? new Date().toISOString()
    const msg = makeMessage(batonPos, 'user', options.batonText)
    const hEntry = makeHistoryEntry(
      batonPos,
      String(this.rows.length + 1),
      'user',
      options.batonText,
      [],
      null,
    )
    const batonRow: StoredRow = {
      position: batonPos,
      session: nextSession,
      seq: this.rows.length + 1,
      atIso,
      role: 'user',
      text: options.batonText,
      calls: [],
      resultCallId: null,
      tokens: options.batonTokens,
      message: msg,
      historyEntry: hEntry,
    }
    this.rows.splice(upToIndex + 1, 0, batonRow)
    this.byPos.set(batonPos, batonRow)
    this.currentSessionStartRow = upToIndex + 1
    this.activeSessionIdCurrent = nextSession
    this.sessionTitles.set(
      nextSession,
      `${this.sessionTitle ?? String(this.activeSessionId)} (handoff #${String(this.handoffCounter)})`,
    )
    this.sessionRelations.set(nextSession, { relation: 'handoff', origin: prevSession })
    this.sessionFirstAt.set(nextSession, atIso)
    this.sessionLastAt.set(nextSession, atIso)
    for (let i = upToIndex + 2; i < this.rows.length; i++) {
      const r = this.rows[i]!
      if (r.session === prevSession) {
        r.session = nextSession
        if (r.atIso) this.sessionLastAt.set(nextSession, r.atIso)
      }
    }
    this.indexDirty = true
    const newUpTo = upToIndex + 1
    const view = this.projectedActiveView(newUpTo)
    return {
      ok: true as const,
      batonPosition: batonPos as string,
      handoffGeneration: this.handoffCounter,
      previousSessionId: prevSession as string,
      activeSessionId: nextSession as string,
      newUpToIndex: newUpTo,
      activePositions: view.activePositions,
      activeTokens: view.activeTokens,
      underResearchGuard: view.activeTokens < this.profile.researchGuardTokens,
    }
  }

  async executeSessionsCalls(
    calls: readonly { callId: string; rawArgumentsJson: string }[],
    resultMaxBytes = 131_072,
  ) {
    await this.ensureSearchIndex()
    const runtime = buildSessionsToolRuntime(resultMaxBytes)
    const results: {
      callId: string
      outputText: string
      accessedPositions: string[]
      command: string | null
      isError: boolean
    }[] = []

    for (const c of calls) {
      const accessed = new Set<string>()
      const bound = this.makeBoundSessions(accessed)
      const decoded = decodeCommandCallText(runtime.definition, c.rawArgumentsJson)
      if ('failure' in decoded) {
        results.push({
          callId: c.callId,
          outputText: describeCommandCallRejection(runtime.definition, decoded.failure),
          accessedPositions: [],
          command: null,
          isError: true,
        })
        continue
      }
      const cmdName = decoded.ok.command
      const opTuple = runtime.operations.find(([name]) => name === cmdName)
      if (!opTuple || opTuple[1].author.kind !== 'ordinary') {
        results.push({
          callId: c.callId,
          outputText: `unavailable reason=command ${cmdName} is not ordinary`,
          accessedPositions: [],
          command: cmdName,
          isError: true,
        })
        continue
      }
      const cut = commandArguments(runtime.definition, cmdName, {
        original: c.rawArgumentsJson,
        effective: c.rawArgumentsJson,
        complete: true,
      })
      if ('failure' in cut) {
        results.push({
          callId: c.callId,
          outputText: cut.failure.reason,
          accessedPositions: [],
          command: cmdName,
          isError: true,
        })
        continue
      }
      const parsed = opTuple[1].author.parameters.parse(cut.ok)
      if ('failure' in parsed) {
        results.push({
          callId: c.callId,
          outputText: describeCommandArgumentsRejection(
            runtime.definition,
            cmdName,
            parsed.failure.reason,
          ),
          accessedPositions: [],
          command: cmdName,
          isError: true,
        })
        continue
      }
      const scopeAns = createIndependentToolScope({
        limits: {
          authorBufferBytes: resultMaxBytes * 2,
          authorBufferItems: 200,
          authorWaitHistoryBytes: 65_536,
          authorWaitHistoryItems: 100,
        },
        signal: new AbortController().signal,
        process: null,
        waits: null,
      })
      if ('failure' in scopeAns) throw new Error('Failed to create tool scope')
      const attached = attachSessions(scopeAns.ok, bound)
      const exec = await executeTool(parsed.ok, opTuple[1].author.executor, null, attached)
      await attached.finish('completed')
      if ('failure' in exec) {
        results.push({
          callId: c.callId,
          outputText: `unavailable reason=${JSON.stringify(exec.failure)}`,
          accessedPositions: [...accessed],
          command: cmdName,
          isError: true,
        })
        continue
      }
      const outText = String(exec.ok)
      const isErr = !outText.startsWith('done Sessions ')
      results.push({
        callId: c.callId,
        outputText: outText,
        accessedPositions: [...accessed],
        command: cmdName,
        isError: isErr,
      })
    }
    return results
  }

  private makeBoundSessions(accessed: Set<string>): BoundSessions {
    const summaries = (): SessionSummary[] => {
      const list: SessionSummary[] = []
      for (const [sess, title] of this.sessionTitles.entries()) {
        const rel = this.sessionRelations.get(sess) ?? { relation: 'main' as const, origin: null }
        list.push({
          session: sess,
          title,
          state: 'open',
          createdAt: this.sessionFirstAt.get(sess) ?? null,
          lastActivityAt: this.sessionLastAt.get(sess) ?? null,
          archivedAt: null,
          archivedBy: null,
          relation: rel.relation,
          parent: null,
          origin: rel.origin,
          depth: 0,
          attendance: 'attended',
          definition: 'coding',
        })
      }
      return list.reverse()
    }

    return {
      async list(input) {
        if (input.archived) return { ok: { items: [], next: null, complete: true } }
        let all = summaries()
        if (input.title) {
          const needle = input.title.toLowerCase()
          all = all.filter(s => (s.title ?? '').toLowerCase().includes(needle))
        }
        const start = input.cursor ? Number(input.cursor) : 0
        if (Number.isNaN(start) || start < 0) {
          return { failure: { kind: 'invalid', field: 'cursor', reason: 'invalid cursor' } }
        }
        const slice = all.slice(start, start + input.limit)
        const next = start + input.limit < all.length ? String(start + input.limit) : null
        return { ok: { items: slice, next, complete: next === null } }
      },
      async show(session) {
        const found = summaries().find(s => s.session === session)
        return found ? { ok: found } : { failure: { kind: 'not-found' } }
      },
      read: async ({ session, cursor, direction, pageBytes, after }) => {
        const sessRows = this.rows.filter(
          r =>
            (r.session as string) === session &&
            r.role !== 'compaction' &&
            !(r.position as string).startsWith('b') &&
            this.isRowVisible(r),
        )
        if (sessRows.length === 0 && !this.sessionTitles.has(session)) {
          return { failure: { kind: 'not-found' } }
        }
        let ordered = direction === 'backward' ? [...sessRows].reverse() : sessRows
        let startIdx = 0
        if (cursor !== null) {
          const [dirTag, idxStr] = cursor.split(':', 2)
          const parsed = Number(idxStr)
          if (dirTag !== direction || Number.isNaN(parsed) || parsed < 0) {
            return { failure: { kind: 'invalid', field: 'cursor', reason: 'invalid cursor' } }
          }
          startIdx = parsed
        } else if (after !== undefined) {
          const posIdx = ordered.findIndex(r => (r.position as string) === after)
          if (posIdx < 0) {
            return {
              failure: {
                kind: 'invalid',
                field: 'after',
                reason: `position ${after} is not in session ${session}`,
              },
            }
          }
          startIdx = posIdx + 1
        }
        const entries: { position: string; kind: string; payload: unknown }[] = []
        let usedBytes = 0
        let idx = startIdx
        while (idx < ordered.length) {
          const r = ordered[idx]!
          const payload = {
            role: r.role,
            text: r.text,
            ...(r.calls.length > 0 ? { tool_calls: r.calls } : {}),
            ...(r.resultCallId ? { tool_call_id: r.resultCallId } : {}),
          }
          const entryBytes = Buffer.byteLength(JSON.stringify(payload), 'utf8') + 64
          if (entries.length > 0 && usedBytes + entryBytes > pageBytes) break
          const finalPayload =
            entries.length === 0 && entryBytes > pageBytes
              ? {
                  ...payload,
                  text: `${r.text.slice(0, Math.max(512, pageBytes - 512))}\n...[entry truncated at pageBytes=${String(pageBytes)}; total_chars=${String(r.text.length)}]`,
                }
              : payload
          entries.push({
            position: r.position as string,
            kind: `message.${r.role}`,
            payload: finalPayload,
          })
          accessed.add(r.position as string)
          usedBytes += Buffer.byteLength(JSON.stringify(finalPayload), 'utf8') + 64
          idx += 1
          if (entries.length === 1 && entryBytes > pageBytes) break
        }
        const exhausted = idx >= ordered.length
        const next = exhausted ? null : `${direction}:${String(idx)}`
        return { ok: { entries, next, exhausted } }
      },
      search: async input => {
        const fromMs = input.from === null ? null : Date.parse(input.from)
        const toMs = input.to === null ? null : Date.parse(input.to)
        const ans = await this.searchService.search({
          principal: 'agent',
          tenant: TENANT,
          query: {
            scope:
              input.sessions === null
                ? { kind: 'tenant' }
                : { kind: 'sessions', sessions: input.sessions as readonly SessionId[] },
            archived: input.archived,
            from: fromMs !== null && !Number.isNaN(fromMs) ? fromMs : null,
            to: toMs !== null && !Number.isNaN(toMs) ? toMs : null,
            kinds: input.kinds as never,
            modelReadable: 'only',
            content: input.content,
          },
          cursor: input.cursor,
          pageSize: input.limit,
        })
        if ('failure' in ans) {
          const f = ans.failure
          if (f.kind === 'invalid') return { failure: f }
          if (f.kind === 'limited') return { failure: { kind: 'limited' } }
          return { failure: { kind: 'unavailable', diagnostic: f.kind } }
        }
        for (const h of ans.ok.hits) accessed.add(h.position as string)
        return {
          ok: {
            hits: ans.ok.hits.map(h => ({
              session: h.session as string,
              position: h.position as string,
              kind: h.kind,
              at: h.at === null ? null : new Date(h.at).toISOString(),
              snippet: h.snippet,
            })),
            next: ans.ok.next,
            complete: ans.ok.complete,
            incomplete: ans.ok.incomplete?.reason ?? null,
          },
        }
      },
    }
  }
}

const sandboxes = new Map<string, SandboxInstance>()
let cachedProfiles: Record<string, ResolvedModelProfile> | null = null

async function dispatch(req: Record<string, any>): Promise<Record<string, unknown>> {
  const cmd = String(req['cmd'] ?? '')
  if (cmd === 'init') {
    const trig = String(req['triggerPercent'] ?? '95')
    const headroom = Number(req['headroomTokens'] ?? 0)
    cachedProfiles = loadProfilesMap(trig, headroom)
    const runtime = buildSessionsToolRuntime(Number(req['resultMaxBytes'] ?? 131_072))
    return {
      ok: true,
      profiles: cachedProfiles,
      sessionsTool: runtime.declaration,
      defaultInstructionText: readDefaultInstructionText(),
      defaultConfiguration: DEFAULT_COMPACTION_CONFIGURATION,
    }
  }
  if (cmd === 'open-sandbox') {
    const profiles = cachedProfiles ?? (cachedProfiles = loadProfilesMap('95', 0))
    const model = String(req['model'])
    const profile = profiles[model]
    if (!profile) return { ok: false, error: `Unknown model profile: ${model}` }
    const sandboxId = String(req['sandboxId'])
    const sessionId = String(req['sessionId'] ?? 'ses_active')
    const title = req['title'] ? String(req['title']) : null
    const sb = new SandboxInstance(sandboxId, sessionId, title, profile)
    await sb.loadEntries(req['entries'] ?? [], req['pairs'] ?? [], Boolean(req['skipSearchIndex']))
    sandboxes.set(sandboxId, sb)
    return {
      ok: true,
      sandboxId,
      entryCount: sb.rows.length,
      profile,
    }
  }
  if (cmd === 'check-budget') {
    const sb = sandboxes.get(String(req['sandboxId']))
    if (!sb) return { ok: false, error: 'sandbox-not-found' }
    return {
      ok: true,
      ...sb.checkBudgetAt(
        Number(req['fixedFrameTokens'] ?? 0),
        req['upToIndex'] !== undefined ? Number(req['upToIndex']) : undefined,
      ),
    }
  }
  if (cmd === 'plan-epoch') {
    const sb = sandboxes.get(String(req['sandboxId']))
    if (!sb) return { ok: false, error: 'sandbox-not-found' }
    const planned = await sb.planEpoch({
      upToIndex: req['upToIndex'] !== undefined ? Number(req['upToIndex']) : undefined,
      fixedFrameTokens: Number(req['fixedFrameTokens'] ?? 0),
      instructionTokens:
        req['instructionTokens'] !== undefined ? Number(req['instructionTokens']) : undefined,
      retainPercent: req['retainPercent'] !== undefined ? Number(req['retainPercent']) : undefined,
      customRetained: req['customRetained'],
      customCoverTo: req['customCoverTo'],
    })
    return { ok: true, plan: planned }
  }
  if (cmd === 'commit-compaction') {
    const sb = sandboxes.get(String(req['sandboxId']))
    if (!sb) return { ok: false, error: 'sandbox-not-found' }
    return await sb.commitCompaction({
      upToIndex: req['upToIndex'] !== undefined ? Number(req['upToIndex']) : undefined,
      coverTo: String(req['coverTo']),
      retained: req['retained'] ?? [],
      summaryText: String(req['summaryText'] ?? ''),
      summaryTokens: Number(req['summaryTokens'] ?? 0),
    })
  }
  if (cmd === 'commit-session-handoff') {
    const sb = sandboxes.get(String(req['sandboxId']))
    if (!sb) return { ok: false, error: 'sandbox-not-found' }
    return await sb.commitSessionHandoff({
      upToIndex: req['upToIndex'] !== undefined ? Number(req['upToIndex']) : undefined,
      newSessionId: req['newSessionId'] ? String(req['newSessionId']) : undefined,
      batonText: String(req['batonText'] ?? ''),
      batonTokens: Number(req['batonTokens'] ?? 0),
    })
  }
  if (cmd === 'set-visible-max-entry') {
    const sb = sandboxes.get(String(req['sandboxId']))
    if (!sb) return { ok: false, error: 'sandbox-not-found' }
    const val = req['maxEntryNum']
    sb.visibleMaxEntryNum = val === null || val === undefined ? null : Number(val)
    ;(sb as unknown as { indexDirty: boolean }).indexDirty = true
    return { ok: true, visibleMaxEntryNum: sb.visibleMaxEntryNum }
  }
  if (cmd === 'call-sessions') {
    const sb = sandboxes.get(String(req['sandboxId']))
    if (!sb) return { ok: false, error: 'sandbox-not-found' }
    const results = await sb.executeSessionsCalls(
      req['calls'] ?? [],
      Number(req['resultMaxBytes'] ?? 131_072),
    )
    return { ok: true, results }
  }
  if (cmd === 'close-sandbox') {
    const existed = sandboxes.delete(String(req['sandboxId']))
    return { ok: true, closed: existed }
  }
  return { ok: false, error: `Unknown command: ${cmd}` }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const sendLine = (obj: unknown) =>
    process.stdout.write(
      `${JSON.stringify(obj)
        .replace(/\u2028/gu, '\\u2028')
        .replace(/\u2029/gu, '\\u2029')}\n`,
    )
  for await (const line of createInterface({ input: process.stdin })) {
    if (line.trim() === '') continue
    try {
      const req = JSON.parse(line) as Record<string, any>
      const reqId = req['reqId'] ?? null
      const ans = await dispatch(req)
      sendLine({ reqId, ...ans })
    } catch (err) {
      const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err)
      sendLine({ ok: false, error: message })
    }
  }
}

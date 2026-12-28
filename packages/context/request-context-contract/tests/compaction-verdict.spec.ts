import { describe, expect, it } from 'vitest'
import {
  compactionVerdictOf,
  dueBeforeRewrite,
  rewriteOf,
  type CompactionQuestion,
  type RewriteLine,
} from '../src/compaction-verdict.ts'
import type * as M from '@omne-harness/model-contract'
import { adoptedOf, adoption, assemble, fixture } from './fixtures.ts'
import { assemblyOutcome } from '../src/assembly-outcome.ts'

const asked = (over: Partial<CompactionQuestion> = {}): CompactionQuestion => ({
  entered: false,
  overBudget: false,
  requested: false,
  beforeRewrite: false,
  ...over,
})
const compact = (source: string) => ({ kind: 'compact', source })
const NONE = { kind: 'none' }

// One preparation judges once whether to compact. The first row that holds decides.
describe('whether a preparation compacts, and for which source', () => {
  it('row 1: after it went through a compaction it judges none again; still over the budget, it cannot fit', () => {
    expect(compactionVerdictOf(asked({ entered: true }))).toEqual(NONE)
    expect(compactionVerdictOf(asked({ entered: true, overBudget: true }))).toEqual({
      kind: 'cannot-fit',
    })
    expect(
      compactionVerdictOf(asked({ entered: true, requested: true, beforeRewrite: true })),
    ).toEqual(NONE)
  })

  it('rows 2 to 5: the budget goes before a request held, that before a rewrite, and nothing is none', () => {
    const all = { overBudget: true, requested: true, beforeRewrite: true }
    expect(compactionVerdictOf(asked(all))).toEqual(compact('budget'))
    expect(compactionVerdictOf(asked({ ...all, overBudget: false }))).toEqual(compact('requested'))
    expect(compactionVerdictOf(asked({ beforeRewrite: true }))).toEqual(compact('before-rewrite'))
    expect(compactionVerdictOf(asked())).toEqual(NONE)
  })
})

const MINUTE = 60_000
const LINE: RewriteLine = { unusedMinutes: 55, sharePercent: 20 }
const WHOLE = ['tool-set-changed', 'system-prompt-changed', 'model-changed']
const KEPT = ['unchanged', 'compaction', 'extension-altered', 'content-withdrawn', 'media-heard']
const entryOf = (alive: boolean | null, quietMs: number | null) => ({ alive, quietMs })

type Case = Readonly<{
  reason: string
  entry: M.ContinuedEntryFacts | undefined
  tokens: number
  line: RewriteLine
}>
const WINDOW = 1000
const dueOf = ({ reason, entry, tokens, line }: Case): boolean => {
  const rewrite = rewriteOf(reason, entry)
  const size = { tokens: BigInt(tokens), window: BigInt(WINDOW) }
  return rewrite !== null && dueBeforeRewrite(rewrite, size, line)
}

describe('whether a request is to be written anew whole, and is large enough to be compacted first', () => {
  const large = { tokens: 200, line: LINE }

  it('is, where the beginning changes whole, whatever is known of the entry', () => {
    for (const reason of WHOLE)
      for (const entry of [
        undefined,
        entryOf(true, 0),
        entryOf(false, null),
        entryOf(null, null),
        entryOf(true, 90 * MINUTE),
      ]) {
        expect(rewriteOf(reason, entry)).toEqual({ kind: 'changed' })
        expect(dueOf({ reason, entry, ...large }), reason).toBe(true)
      }
  })

  it('is, where the entry was left unused as long as the line says and is not known to live', () => {
    const quiet = [54 * MINUTE + 59_999, 55 * MINUTE, 600 * MINUTE]
    for (const reason of KEPT) {
      const due = (alive: boolean | null) =>
        quiet.map(quietMs => dueOf({ reason, entry: entryOf(alive, quietMs), ...large }))
      expect(due(false)).toEqual([false, true, true])
      expect(due(null)).toEqual([false, true, true])
      expect(due(true)).toEqual([false, false, false])
    }
  })

  it('is not, where nothing tells how long the entry was left, or no call is continued', () => {
    for (const alive of [true, false, null])
      expect(dueOf({ reason: 'unchanged', entry: entryOf(alive, null), ...large })).toBe(false)
    expect(dueOf({ reason: 'unchanged', entry: undefined, ...large })).toBe(false)
  })

  it('is never for disuse where the line is nought minutes, and still is where the beginning changes', () => {
    const line = { ...LINE, unusedMinutes: 0 }
    const entry = entryOf(false, 600 * MINUTE)
    expect(dueOf({ reason: 'unchanged', entry, tokens: 1000, line })).toBe(false)
    expect(dueOf({ reason: 'model-changed', entry, tokens: 1000, line })).toBe(true)
  })

  it('takes a request at the share and none under it, without rounding', () => {
    const at = (tokens: bigint, window: bigint) =>
      dueBeforeRewrite({ kind: 'changed' }, { tokens, window }, LINE)
    expect([at(199n, 1000n), at(200n, 1000n)]).toEqual([false, true])
    expect([at(209_715n, 1_048_576n), at(209_716n, 1_048_576n)]).toEqual([false, true])
  })

  it('leaves the tenant unasked for an entry left less than a minute ago', () => {
    expect(rewriteOf('unchanged', entryOf(false, MINUTE - 1))).toBeNull()
    expect(rewriteOf('unchanged', entryOf(false, MINUTE))).toEqual({
      kind: 'unused',
      quietMs: MINUTE,
    })
  })
})

describe('properties of the rewrite rule over every combination of a grid', () => {
  const cases: Case[] = []
  for (const reason of [...WHOLE, ...KEPT])
    for (const alive of [true, false, null])
      for (const quietMs of [null, 0, 1, 5, 54, 55, 60, 1440].map(m => m && m * MINUTE))
        for (const tokens of [0, 149, 150, 199, 200, 201, 1000])
          for (const unusedMinutes of [0, 1, 5, 55, 60, 1440])
            for (const sharePercent of [15, 20, 21, 100])
              cases.push({
                reason,
                entry: { alive, quietMs },
                tokens,
                line: { unusedMinutes, sharePercent },
              })

  it('never gives up an entry known to live while the beginning stays', () => {
    const wrong = cases.filter(
      each => each.entry?.alive === true && KEPT.includes(each.reason) && dueOf(each),
    )
    expect(wrong).toEqual([])
  })

  it('never compacts under the share', () => {
    const under = cases.filter(each => each.tokens * 100 < each.line.sharePercent * WINDOW)
    expect(under.filter(dueOf)).toEqual([])
    expect(cases.filter(dueOf).length).toBeGreaterThan(1000)
  })

  it('a longer time or a higher share only ever takes requests away', () => {
    const grew = cases.filter(each => {
      const { unusedMinutes, sharePercent } = each.line
      if (dueOf(each)) return false
      const longer = { unusedMinutes: unusedMinutes + 7, sharePercent }
      const higher = { unusedMinutes, sharePercent: Math.min(100, sharePercent + 7) }
      return (
        (unusedMinutes > 0 && dueOf({ ...each, line: longer })) || dueOf({ ...each, line: higher })
      )
    })
    expect(grew).toEqual([])
  })
})

describe('an assembly that is to compact says what for', () => {
  // The meter of the fixture reports 900 of 1000 for the whole request and 1 for its fixed part.
  const over = () => {
    const f = fixture()
    let calls = 0
    const measure = async () => ({ ok: f.budget((calls += 1) % 2 ? '900' : '1') })
    return { ...f, ports: { ...f.ports, meter: { ...f.ports.meter, measure } } }
  }

  it('the budget, where the request is over the trigger line', async () => {
    const f = over()
    expect(await assemble(f.input, f.ports, f.policies)).toMatchObject({
      kind: 'needs-compaction',
      calledFor: 'budget',
    })
    const asked = { ...f.input, compactionRequested: true as const }
    expect(await assemble(asked, over().ports, f.policies)).toMatchObject({
      kind: 'needs-compaction',
      calledFor: 'budget',
    })
  })

  it('the wish of a person and never the budget, where nothing is to be asked', async () => {
    const f = over()
    const asked = { ...f.input, compactionRequested: true as const, asksNothing: true as const }
    const result = await assemble(asked, f.ports, f.policies)
    expect(result).toMatchObject({ kind: 'needs-compaction', calledFor: 'requested' })
    if (result.kind !== 'needs-compaction') throw new Error(result.kind)
    expect(result.candidate.verdict.kind).toBe('needs-compaction')
    // What did not come of it ends nothing: a request too large to send is not sent.
    const previous = { candidate: f.input.identity.candidate, enteredCompaction: true }
    const entered = { ...asked, previous }
    expect((await assemble(entered, over().ports, f.policies)).kind).toBe(
      'candidate-before-extension',
    )
  })

  it('that it cannot fit, where it went through a compaction and is still over the line', async () => {
    const f = over()
    const result = await assemble(f.input, f.ports, f.policies)
    if (result.kind !== 'needs-compaction') throw new Error(result.kind)
    const { verdict, ...candidate } = result.candidate
    const flat = { compactionEntered: true, previous: null, transition: null }
    const entered = { ...flat, identity: { candidate: 'candidate-1' }, beforeModelCall: null }
    expect(assemblyOutcome(entered as never, candidate, verdict, result.goals, false)).toEqual({
      kind: 'cannot-fit',
      reason: 'after-compaction',
      coverage: candidate.coverage,
      verdict,
      diagnostic: 'Request still exceeds a limit after compaction',
    })
  })

  it('the request of the session, where one is held and the request fits', async () => {
    const f = fixture()
    const asked = { ...f.input, compactionRequested: true as const }
    const result = await assemble(asked, f.ports, f.policies)
    expect(result).toMatchObject({ kind: 'needs-compaction', calledFor: 'requested' })
    if (result.kind !== 'needs-compaction') throw new Error(result.kind)
    expect(result.candidate.verdict.kind).toBe('fits')
    expect(result.goals).toEqual([{ metric: 'input-tokens', relation: 'at-most', limit: '800' }])
  })

  it('nothing again where the caller says this preparation follows a compaction, or resumes over its transition', async () => {
    const f = fixture()
    const held = { ...f.input, compactionRequested: true as const }
    const result = await assemble(held, f.ports, f.policies)
    if (result.kind !== 'needs-compaction') throw new Error(result.kind)
    const { verdict, ...candidate } = result.candidate
    const flat = { compactionRequested: true, previous: null, transition: null }
    const base = { ...flat, identity: { candidate: 'candidate-1' }, beforeModelCall: null }
    const judged = (over: object) =>
      assemblyOutcome({ ...base, ...over } as never, candidate, verdict, result.goals, false).kind
    expect(judged({})).toBe('needs-compaction')
    expect(judged({ compactionEntered: true })).toBe('candidate-before-extension')
    expect(judged({ transition: {} })).toBe('candidate-before-extension')
  })

  it('nothing where a request is held and the history has nothing to compact', async () => {
    const f = fixture()
    const asked = { ...f.input, compactionRequested: true as const }
    const result = await assemble(asked, f.ports, f.policies)
    if (result.kind !== 'needs-compaction') throw new Error(result.kind)
    const { verdict, ...candidate } = result.candidate
    // The outcome reads only that a request is held, off the input as the assembly flattened it.
    const identity = { candidate: 'candidate-1' }
    const held = { compactionRequested: true, previous: null, transition: null }
    const flat = { ...held, identity, beforeModelCall: null } as never
    const bare = { ...candidate, preparation: { ...candidate.preparation, rows: [] } }
    const judged = (of: typeof candidate) => assemblyOutcome(flat, of, verdict, result.goals, false)
    expect(judged(candidate).kind).toBe('needs-compaction')
    expect(judged(bare).kind).toBe('candidate-before-extension')
  })

  it('nothing again once this preparation went through a compaction: the request held counts as consumed', async () => {
    const f = fixture()
    const entered = {
      ...f.input,
      compactionRequested: true as const,
      previous: { candidate: f.input.identity.candidate, enteredCompaction: true },
    }
    expect((await assemble(entered, f.ports, f.policies)).kind).toBe('candidate-before-extension')
    expect((await assemble(f.input, fixture().ports, f.policies)).kind).toBe(
      'candidate-before-extension',
    )
  })
})

describe('an assembly whose upstream would write it anew whole', () => {
  const section = (revision: string, template: string) => ({
    kind: 'section' as const,
    name: 'role',
    scope: null,
    source: adoption,
    revision,
    order: '1',
    uses: [],
    template,
  })
  const contributed = (revision: string, template: string) => ({
    contributions: [section(revision, template)],
    digest: `role@${revision}`,
    generation: null,
  })
  const counting = (tokens: string, limits: 'known' | 'unknown', history: string) => {
    const f = fixture()
    let calls = 0
    // The whole request is measured first, its fixed part second, its history alone where a rewrite is certain.
    const measure = async () => {
      const budget = f.budget([tokens, '1', history][calls++ % 3] ?? tokens)
      if (limits === 'known') return { ok: budget }
      const checks = budget.checks.map(check => ({
        ...check,
        constraint: { ...check.constraint, upstream: { kind: 'unknown' as const } },
      }))
      return { ok: { ...budget, checks } }
    }
    return { ...f.ports, meter: { ...f.ports.meter, measure } }
  }
  type Situation = Readonly<{
    changed?: 'prompt' | 'model'
    entry?: M.ContinuedEntryFacts | null
    tokens?: string
    history?: string
    limits?: 'unknown'
    line?: RewriteLine | 'none' | 'fails'
    sent?: false
    window?: string
    requested?: true
    entered?: true
  }>
  // The window of the fixture is 1000: 200 of it is at the line.
  async function next(at: Situation) {
    const f = fixture()
    const before = { ...f.input, promptContributions: contributed('1', 'You review code.') }
    const first = await assemble(before, f.ports, f.policies)
    if (first.kind !== 'candidate-before-extension') throw new Error(first.kind)
    const plain = adoptedOf(first.candidate)
    const { call, committed } = plain
    const continuation = { ...first.candidate.continuation, call, fixed: committed }
    const made = { ...plain, continuation }
    const { sent, ...told } = made.coverage.model
    if (sent === undefined) throw new Error('the record tells nothing of its model')
    const model =
      at.sent === false ? told : { ...told, sent: { ...sent, window: at.window ?? sent.window } }
    const to = before.selection.recipient
    const tenants: unknown[] = []
    const rewrite = {
      async lineOf(tenant: unknown) {
        tenants.push(tenant)
        if (at.line === 'fails') throw new Error('the settings are down')
        return at.line === undefined || at.line === 'none' ? LINE : at.line
      },
    }
    const after = {
      ...before,
      adopted: { ...made, coverage: { ...made.coverage, model } },
      ...(at.changed === 'prompt'
        ? { promptContributions: contributed('2', 'You review code with care.') }
        : {}),
      ...(at.changed === 'model'
        ? { selection: { ...before.selection, recipient: { ...to, model: 'another-model' } } }
        : {}),
      ...(at.requested === true ? { compactionRequested: true as const } : {}),
      ...(at.entered === true
        ? { previous: { candidate: before.identity.candidate, enteredCompaction: true } }
        : {}),
    }
    const ports = {
      ...counting(at.tokens ?? '230', at.limits ?? 'known', at.history ?? '200'),
      continued: () => at.entry ?? null,
    }
    const policies = at.line === 'none' ? f.policies : { ...f.policies, rewrite }
    const result = await assemble(after, ports, policies)
    const own = String(f.input.selection.profile.definition.context.window.provided)
    return { result, tenants, own, call: String(call.call), tenant: before.identity.access.tenant }
  }
  const FIRST = { kind: 'needs-compaction', calledFor: 'before-rewrite' }
  const kinds = async (all: readonly Situation[]) =>
    Promise.all(all.map(async each => (await next(each)).result.kind))
  const GOES = 'candidate-before-extension'
  const LEFT = entryOf(false, 60 * MINUTE)

  it('compacts first where the entry it would read was left unused and expired, asking the tenant once', async () => {
    const { result, tenants, tenant } = await next({ entry: LEFT })
    expect(result).toMatchObject(FIRST)
    if (result.kind !== 'needs-compaction') throw new Error(result.kind)
    expect(result.candidate.coverage.prefixBreak).toBe('unchanged')
    expect(tenants).toEqual([tenant])
  })

  it('compacts first where the prompt or the model changed, whatever is known of the entry', async () => {
    for (const changed of ['prompt', 'model'] as const)
      for (const entry of [null, LEFT, entryOf(true, 0)])
        expect((await next({ changed, entry })).result).toMatchObject(FIRST)
  })

  it('compacts first where the limits of the upstream are not known too', async () => {
    expect((await next({ entry: LEFT, limits: 'unknown' })).result).toMatchObject(FIRST)
  })

  it('goes on under the share, with the entry alive, too soon, unknown, or told off by the tenant', async () => {
    const off = { unusedMinutes: 0, sharePercent: 20 }
    const not: Situation[] = [
      { entry: LEFT, tokens: '199' },
      { changed: 'prompt', tokens: '199' },
      { entry: LEFT, tokens: '600', history: '199' },
      { changed: 'prompt', tokens: '600', history: '199' },
      { entry: entryOf(true, 60 * MINUTE) },
      { entry: entryOf(false, 54 * MINUTE) },
      { entry: entryOf(false, null) },
      { entry: null },
      { entry: LEFT, line: off },
      { changed: 'prompt', line: { unusedMinutes: 55, sharePercent: 21 } },
      { entry: LEFT, line: 'none' },
      { changed: 'model', line: 'none' },
    ]
    expect(await kinds(not)).toEqual(not.map(() => GOES))
  })

  it('goes on where the settings of the tenant throw', async () => {
    expect(await kinds([{ entry: LEFT, line: 'fails' }])).toEqual([GOES])
  })

  it('leaves the tenant unasked where nothing is written anew, or something before it decides', async () => {
    const quiet: Situation[] = [
      { entry: entryOf(true, 1) },
      { entry: entryOf(false, 1) },
      { entry: LEFT, entered: true },
      { entry: LEFT, tokens: '900' },
    ]
    for (const each of quiet) expect((await next(each)).tenants, JSON.stringify(each)).toEqual([])
  })

  it('hands on the model the call before went to, where the model is what changed and its window is no wider', async () => {
    const { result, call, own } = await next({ changed: 'model' })
    if (result.kind !== 'needs-compaction') throw new Error(result.kind)
    expect(result.candidate.coverage.prefixBreak).toBe('model-changed')
    expect(result.previousModel).toEqual({
      call,
      profile: result.candidate.coverage.model.profile,
      route: 'route',
      parameters: [],
      window: own,
    })
  })

  it('compacts for the model itself where the one before had a wider window or its record tells none', async () => {
    const wider = await next({ changed: 'model', window: '1001' })
    expect(wider.result).toMatchObject(FIRST)
    expect(wider.result).not.toHaveProperty('previousModel')
    const older = await next({ changed: 'model', sent: false })
    expect(older.result).toMatchObject(FIRST)
    expect(older.result).not.toHaveProperty('previousModel')
    const stays = await next({ changed: 'prompt' })
    expect(stays.result).not.toHaveProperty('previousModel')
  })

  it('says a request held is what it compacts for, before the rewrite', async () => {
    const { result } = await next({ entry: LEFT, requested: true })
    expect(result).toMatchObject({ kind: 'needs-compaction', calledFor: 'requested' })
  })

  // The summary request continues the call before: it is given the two layers of that call, where they read.
  async function compactedWith(layers: 'read' | 'unreadable' | 'none', second = '2') {
    const f = fixture()
    const before = { ...f.input, promptContributions: contributed('1', 'You review code.') }
    const first = await assemble(before, f.ports, f.policies)
    if (first.kind !== 'candidate-before-extension') throw new Error(first.kind)
    const kept = first.candidate.fixed?.layers
    if (kept === undefined) throw new Error('the first candidate fixed no layers')
    const read = { kind: 'read' as const, layers: kept, digest: 'd'.repeat(64) }
    const told = layers === 'read' ? read : { kind: 'unreadable' as const, diagnostic: 'lost' }
    const after = {
      ...before,
      adopted: adoptedOf(first.candidate, layers === 'none' ? {} : { layers: told }),
      promptContributions: contributed(
        second,
        second === '1' ? 'You review code.' : 'You review code with care.',
      ),
      compactionRequested: true as const,
    }
    const result = await assemble(after, fixture().ports, f.policies)
    if (result.kind !== 'needs-compaction') throw new Error(result.kind)
    return { result, kept }
  }

  it('hands the summary request the two layers of the call it continues, where the beginning changes whole and they read', async () => {
    const { result, kept } = await compactedWith('read')
    expect(result.candidate.coverage.prefixBreak).toBe('system-prompt-changed')
    expect(result.continued).toEqual(kept)
    expect(result.continued?.prompt).not.toEqual(result.candidate.fixed?.layers.prompt)
  })

  it('hands it none where those layers do not read, were not kept, or the beginning stays', async () => {
    expect((await compactedWith('unreadable')).result).not.toHaveProperty('continued')
    expect((await compactedWith('none')).result).not.toHaveProperty('continued')
    const same = await compactedWith('read', '1')
    expect(same.result.candidate.coverage.prefixBreak).toBe('unchanged')
    expect(same.result).not.toHaveProperty('continued')
  })
})

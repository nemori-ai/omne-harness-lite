import { describe, expect, it } from 'vitest'
import {
  compactionVerdictOf,
  prefixChangeOf,
  type CompactionQuestion,
  type PrefixChange,
} from '../src/compaction-verdict.ts'
import type * as M from '@omne-harness/model-contract'
import { adoptedOf, adoption, assemble, fixture, type Snapshot } from './fixtures.ts'
import { assemblyOutcome } from '../src/assembly-outcome.ts'

const DUE: PrefixChange = { alive: true, sharePercent: 40 }
const asked = (over: Partial<CompactionQuestion> = {}): CompactionQuestion => ({
  entered: false,
  overBudget: false,
  requested: false,
  prefixChange: null,
  reloadPercent: 40,
  ...over,
})
const compact = (source: string) => ({ kind: 'compact', source })
const NONE = { kind: 'none' }

// Table C-2 of the design: one preparation judges once whether to compact. The first row that holds decides.
describe('whether a preparation compacts, and for which source', () => {
  it('row 1: after it went through a compaction it judges none again; still over the budget, it cannot fit', () => {
    expect(compactionVerdictOf(asked({ entered: true }))).toEqual(NONE)
    expect(compactionVerdictOf(asked({ entered: true, overBudget: true }))).toEqual({
      kind: 'cannot-fit',
    })
    // A request and a prefix that must change count as consumed by that compaction.
    expect(
      compactionVerdictOf(asked({ entered: true, requested: true, prefixChange: DUE })),
    ).toEqual(NONE)
  })

  it('row 2: over the trigger line or a hard limit it compacts for the budget, whatever else holds', () => {
    expect(compactionVerdictOf(asked({ overBudget: true }))).toEqual(compact('budget'))
    expect(
      compactionVerdictOf(asked({ overBudget: true, requested: true, prefixChange: DUE })),
    ).toEqual(compact('budget'))
  })

  it('row 3: a request nothing has consumed compacts as requested, before a prefix that must change is looked at', () => {
    expect(compactionVerdictOf(asked({ requested: true }))).toEqual(compact('requested'))
    expect(compactionVerdictOf(asked({ requested: true, prefixChange: DUE }))).toEqual(
      compact('requested'),
    )
  })

  it('row 4: a prefix that must change compacts first while the entry lives and the share is at the line or above', () => {
    expect(compactionVerdictOf(asked({ prefixChange: DUE }))).toEqual(
      compact('before-prefix-change'),
    )
    expect(
      compactionVerdictOf(asked({ prefixChange: { alive: true, sharePercent: 85.5 } })),
    ).toEqual(compact('before-prefix-change'))
    expect(compactionVerdictOf(asked({ prefixChange: DUE, reloadPercent: 25 }))).toEqual(
      compact('before-prefix-change'),
    )
  })

  it('row 4 does not hold under the line, once the entry expired, where one of the three cannot be told, or with no line configured', () => {
    const not: Partial<CompactionQuestion>[] = [
      { prefixChange: { alive: true, sharePercent: 39.9 } },
      { prefixChange: { alive: false, sharePercent: 90 } },
      { prefixChange: { alive: null, sharePercent: 90 } },
      { prefixChange: { alive: true, sharePercent: null } },
      { prefixChange: DUE, reloadPercent: null },
      { prefixChange: DUE, reloadPercent: 41 },
    ]
    for (const each of not)
      expect(compactionVerdictOf(asked(each)), JSON.stringify(each)).toEqual(NONE)
  })

  it('row 5: nothing of the above, no compaction', () => {
    expect(compactionVerdictOf(asked())).toEqual(NONE)
    expect(compactionVerdictOf(asked({ reloadPercent: null }))).toEqual(NONE)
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

  it('that it cannot fit, where it went through a compaction and is still over the line', async () => {
    const f = over()
    const result = await assemble(f.input, f.ports, f.policies)
    if (result.kind !== 'needs-compaction') throw new Error(result.kind)
    const { verdict, ...candidate } = result.candidate
    const flat = { compactionEntered: true, previous: null, transition: null }
    const entered = { ...flat, identity: { candidate: 'candidate-1' }, beforeModelCall: null }
    expect(assemblyOutcome(entered as never, candidate, verdict, result.goals, null)).toEqual({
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

  it('nothing where the share is not known, also where the line is nought', () => {
    const unknown = { alive: true, sharePercent: null }
    for (const reloadPercent of [0, 40])
      expect(compactionVerdictOf(asked({ prefixChange: unknown, reloadPercent }))).toEqual({
        kind: 'none',
      })
    const nought = { alive: true, sharePercent: 0 }
    expect(compactionVerdictOf(asked({ prefixChange: nought, reloadPercent: 0 }))).toEqual({
      kind: 'compact',
      source: 'before-prefix-change',
    })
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
      assemblyOutcome({ ...base, ...over } as never, candidate, verdict, result.goals, null).kind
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
    const judged = (of: typeof candidate) => assemblyOutcome(flat, of, verdict, result.goals, null)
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

describe('what the verdict is asked of a prefix that must change', () => {
  const LIVE = { alive: true, inputTokens: '500', window: '1000' }

  it('is asked only where the beginning changes whole: the tools, the system prompt or the model', () => {
    for (const reason of ['tool-set-changed', 'system-prompt-changed', 'model-changed'])
      expect(prefixChangeOf(reason, LIVE)).toEqual({ alive: true, sharePercent: 50 })
    for (const reason of [
      'unchanged',
      'compaction',
      'extension-altered',
      'content-withdrawn',
      'media-heard',
    ])
      expect(prefixChangeOf(reason, LIVE)).toBeNull()
  })

  it('takes the share as the input of the continued call over its window, and tells none where either is not a count', () => {
    const share = (inputTokens: string | null, window: string | null) =>
      prefixChangeOf('model-changed', { alive: true, inputTokens, window })?.sharePercent
    expect(share('399', '1000')).toBe(39.9)
    expect(share('0', '1000')).toBe(0)
    expect(share('1000', '1000')).toBe(100)
    for (const [used, window] of [
      [null, '1000'],
      ['500', null],
      ['500', '0'],
      ['five', '1000'],
      ['500x', '1000'],
      ['x500', '1000'],
      ['500', '1e3'],
      ['500', '1000x'],
      ['', '1000'],
    ] as const)
      expect(share(used, window), `${String(used)} of ${String(window)}`).toBeNull()
  })

  it('cannot tell whether the entry lives where nothing is known of it', () => {
    expect(prefixChangeOf('model-changed', undefined)).toEqual({ alive: null, sharePercent: null })
    expect(
      prefixChangeOf('model-changed', { alive: null, inputTokens: '500', window: '1000' }),
    ).toEqual({ alive: null, sharePercent: 50 })
  })
})

describe('an assembly whose system prompt changed since the call it continues', () => {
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
  const withLine = (percent: string | null) => {
    const f = fixture()
    const config = { ...f.policies.compaction.config, reloadPercent: percent }
    return { ...f, policies: { ...f.policies, compaction: { ...f.policies.compaction, config } } }
  }
  // The call before was prepared under the first wording; this request is prepared under the second.
  async function changed(entry: Snapshot['continuedEntry'], percent: string | null = '40') {
    const f = withLine(percent)
    const before = { ...f.input, promptContributions: contributed('1', 'You review code.') }
    const first = await assemble(before, f.ports, f.policies)
    if (first.kind !== 'candidate-before-extension') throw new Error(first.kind)
    const after = {
      ...before,
      adopted: adoptedOf(first.candidate),
      promptContributions: contributed('2', 'You review code with care.'),
      ...(entry === undefined ? {} : { continuedEntry: entry }),
    }
    return assemble(after, withLine(percent).ports, f.policies)
  }

  // The same change, with the entry as Model tells it of the call the request continues.
  type Told = M.ContinuedEntryFacts | null | Readonly<{ failure: M.ModelFailure }>
  type Switched = Readonly<{ model?: string; sent?: false; window?: string; requested?: true }>
  async function toldByModel(continued: (call: string) => Told, over: Switched = {}) {
    const f = withLine('40')
    const before = { ...f.input, promptContributions: contributed('1', 'You review code.') }
    const first = await assemble(before, f.ports, f.policies)
    if (first.kind !== 'candidate-before-extension') throw new Error(first.kind)
    const made = adoptedOf(first.candidate)
    const { sent, ...told } = made.coverage.model
    if (sent === undefined) throw new Error('the record tells nothing of its model')
    const kept =
      over.sent === false
        ? told
        : { ...told, sent: { ...sent, window: over.window ?? sent.window } }
    const adopted = { ...made, coverage: { ...made.coverage, model: kept } }
    const to = before.selection.recipient
    const after = {
      ...before,
      adopted,
      promptContributions: contributed('2', 'You review code with care.'),
      ...(over.model === undefined
        ? {}
        : { selection: { ...before.selection, recipient: { ...to, model: over.model } } }),
      ...(over.requested === true ? { compactionRequested: true as const } : {}),
    }
    const asked: string[] = []
    const ports = {
      ...withLine('40').ports,
      continued: (call: string) => {
        asked.push(call)
        return continued(call)
      },
    }
    const result = await assemble(after, ports, f.policies)
    const own = String(f.input.selection.profile.definition.context.window.provided)
    return { result, asked, call: String(adopted?.call.call), own }
  }

  it('asks Model for the entry of the call it continues, once, and compacts by what Model tells', async () => {
    const told = await toldByModel(() => ({ alive: true, inputTokens: '400', window: '1000' }))
    expect(told.result).toMatchObject({
      kind: 'needs-compaction',
      calledFor: 'before-prefix-change',
    })
    expect(told.asked).toEqual([told.call])
    const under = await toldByModel(() => ({ alive: true, inputTokens: '399', window: '1000' }))
    expect(under.result.kind).toBe('candidate-before-extension')
    const expired = await toldByModel(() => ({ alive: false, inputTokens: '900', window: '1000' }))
    expect(expired.result.kind).toBe('candidate-before-extension')
  })

  // The share is taken over a window: that of the model the call went to, as its record tells it where the model changed.
  const whole = (own: string) => () => ({ alive: true, inputTokens: own, window: null })

  it('takes the window of the model the request is for where Model tells none: the call it continues went to the same model', async () => {
    const probe = await toldByModel(() => null)
    const whole = await toldByModel(() => ({ alive: true, inputTokens: probe.own, window: null }))
    expect(whole.result).toMatchObject({
      kind: 'needs-compaction',
      calledFor: 'before-prefix-change',
    })
    const little = await toldByModel(() => ({ alive: true, inputTokens: '1', window: null }))
    expect(little.result.kind).toBe('candidate-before-extension')
    // The model stayed: the window is this model's own, whether or not the record of the call tells one.
    const full = () => ({ alive: true, inputTokens: probe.own, window: null })
    const older = await toldByModel(full, { sent: false })
    expect(older.result).toMatchObject({ calledFor: 'before-prefix-change' })
  })

  it('takes the window the record of the call tells where the model is what changed, and hands on the model it went to', async () => {
    const probe = await toldByModel(() => null)
    const switched = await toldByModel(whole(probe.own), { model: 'another-model' })
    if (switched.result.kind !== 'needs-compaction') throw new Error(switched.result.kind)
    expect(switched.result.candidate.coverage.prefixBreak).toBe('model-changed')
    expect(switched.result.calledFor).toBe('before-prefix-change')
    expect(switched.asked).toEqual([switched.call])
    expect(switched.result.previousModel).toEqual({
      call: switched.call,
      profile: switched.result.candidate.coverage.model.profile,
      route: 'route',
      parameters: [],
      window: probe.own,
    })
    const under = await toldByModel(() => ({ alive: true, inputTokens: '1', window: null }), {
      model: 'another-model',
    })
    expect(under.result.kind).toBe('candidate-before-extension')
  })

  it('tells no share where the record of the call tells no window: one written before it told them', async () => {
    const probe = await toldByModel(() => null)
    const older = await toldByModel(whole(probe.own), { model: 'another-model', sent: false })
    if (!('candidate' in older.result)) throw new Error(older.result.kind)
    expect(older.result.candidate.coverage.prefixBreak).toBe('model-changed')
    expect(older.result.kind).toBe('candidate-before-extension')
  })

  it('does not go back to a model whose window is above that of the model the request is for', async () => {
    const probe = await toldByModel(() => null)
    const wider = String(Number(probe.own) + 1)
    const smaller = await toldByModel(whole(wider), { model: 'another-model', window: wider })
    expect(smaller.result.kind).toBe('candidate-before-extension')
    const equal = await toldByModel(whole(probe.own), { model: 'another-model', window: probe.own })
    expect(equal.result).toMatchObject({ calledFor: 'before-prefix-change' })
  })

  it('hands on no model where the model stays, and none where it changed and its record tells none', async () => {
    const stays = await toldByModel(() => ({ alive: true, inputTokens: '400', window: '1000' }))
    expect(stays.result.kind).toBe('needs-compaction')
    expect(stays.result).not.toHaveProperty('previousModel')
    const asked = { model: 'another-model', sent: false, requested: true } as const
    const older = await toldByModel(() => null, asked)
    expect(older.result).toMatchObject({ kind: 'needs-compaction', calledFor: 'requested' })
    expect(older.result).not.toHaveProperty('previousModel')
    const known = await toldByModel(() => null, { model: 'another-model', requested: true })
    expect(known.result).toMatchObject({
      calledFor: 'requested',
      previousModel: { route: 'route' },
    })
  })

  it('does not compact where Model answers a failure for that call', async () => {
    const failure = { kind: 'unavailable', dependency: 'records', diagnostic: 'down' } as const
    const failed = await toldByModel(() => ({ failure }))
    expect(failed.result.kind).toBe('candidate-before-extension')
    expect(failed.asked).toEqual([failed.call])
  })

  it('does not compact where Model knows nothing of that call or cannot be asked, and does not ask where the beginning stays', async () => {
    const unknown = await toldByModel(() => null)
    expect(unknown.result.kind).toBe('candidate-before-extension')
    const down = await toldByModel(() => {
      throw new Error('model is down')
    })
    expect(down.result.kind).toBe('candidate-before-extension')
    const f = withLine('40')
    const first = await assemble(f.input, f.ports, f.policies)
    if (first.kind !== 'candidate-before-extension') throw new Error(first.kind)
    const asked: string[] = []
    const ports = { ...withLine('40').ports, continued: (call: string) => (asked.push(call), null) }
    const same = { ...f.input, adopted: adoptedOf(first.candidate) }
    expect((await assemble(same, ports, f.policies)).kind).toBe('candidate-before-extension')
    expect(asked).toEqual([])
  })

  // The summary request continues the call before: it is given the two layers of that call, where they read.
  async function compactedWith(layers: 'read' | 'unreadable' | 'none', second = '2') {
    const f = withLine('40')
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
    const result = await assemble(after, withLine('40').ports, f.policies)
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

  it('compacts first while the entry lives and the share is at the line', async () => {
    const result = await changed({ alive: true, inputTokens: '400', window: '1000' })
    expect(result).toMatchObject({ kind: 'needs-compaction', calledFor: 'before-prefix-change' })
    if (result.kind !== 'needs-compaction') throw new Error(result.kind)
    expect(result.candidate.coverage.prefixBreak).toBe('system-prompt-changed')
  })

  it('does not, under the line, once the entry expired, where a fact cannot be told, or with no line configured', async () => {
    const not = [
      await changed({ alive: true, inputTokens: '399', window: '1000' }),
      await changed({ alive: false, inputTokens: '900', window: '1000' }),
      await changed({ alive: null, inputTokens: '900', window: '1000' }),
      await changed({ alive: true, inputTokens: null, window: '1000' }),
      await changed(undefined),
      await changed({ alive: true, inputTokens: '900', window: '1000' }, null),
    ]
    expect(not.map(result => result.kind)).toEqual(not.map(() => 'candidate-before-extension'))
  })
})
